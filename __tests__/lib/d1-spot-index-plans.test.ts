// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

// Index rule (shared/plans/perf-speed-of-light.md "Database index check"): no "SCAN spots" without an index on the
// hot spot queries. The plan is read from the SQL the code really sends, on the real migrations.
const db = new D1Sqlite();
const sent: { sql: string; params: unknown[] }[] = [];
vi.mock("@/lib/app-data/backend", () => ({
  appDataDb: () => ({
    prepare: (sql: string) => ({
      bind: (...params: unknown[]) => {
        sent.push({ sql, params });
        return db.prepare(sql).bind(...params);
      },
    }),
  }),
}));
import { d1CityCounts, d1CityRelatedCandidates, d1FilteredSpotKeys, d1PublicSpotKeys, d1RelatedSpotSources, d1SpotsInBox,
  isAllowedSpotName } from "@/lib/spots/d1-queries";
import { PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS } from "@/lib/spots/public-quality";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const plan = (sql: string, params: unknown[]) =>
  (db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map((row) => row.detail);

beforeAll(() => {
  const dir = path.resolve(__dirname, "../../migrations/app-preview");
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".sql")).sort()) {
    db.sqlite.exec(readFileSync(path.join(dir, name), "utf8"));
  }
  const spot = db.sqlite.prepare(`INSERT INTO spots (id, name, description, category, localley_score, photos, visible, address, local_percentage)
    VALUES (?, ?, '{}', 'Market', ?, '["p.jpg"]', 1, ?, ?)`);
  const source = db.sqlite.prepare("INSERT INTO legacy_spot_source (spotId, payload) VALUES (?, ?)");
  const rows: [number, number, string, number | null][] = [
    [1, 6, "Seoul", 40], [2, 6, "Seoul", null], [3, 6, "Seoul", 90], [4, 5, "Seoul", null], [5, 5, "Busan", 99],
    [6, 4, "Seoul", 10], [7, 2, "Seoul", 50],
  ];
  for (const [n, score, city, local] of rows) {
    spot.run(id(n), JSON.stringify({ en: `Spot ${n}` }), score, JSON.stringify({ en: `Street ${n}, ${city}` }), local);
    source.run(id(n), JSON.stringify({ id: id(n), photos: ["p.jpg"] }));
  }
});

describe("D1 spot query plans", () => {
  it("the list of one city reads through spots_city, not the whole table", async () => {
    const rows = await d1FilteredSpotKeys({ city: "seoul", category: null, score: null, sortBy: "score", search: null, page: 1, limit: 24 });
    // The rows here have no city column value: the address match still finds them.
    expect(rows.map((row) => row.id)).toEqual([id(1), id(2), id(3), id(4), id(6), id(7)]);
    const { sql, params } = sent.at(-1)!;
    const detail = plan(sql, params);
    expect(detail.filter((line) => /USING INDEX spots_city \(city=\?\)/.test(line))).toHaveLength(2);
    expect(detail.some((line) => /^SCAN s\b/.test(line))).toBe(false);
  });

  it("related spots walk spots_related_order and stop at LIMIT (no full scan, no sort)", async () => {
    const result = await d1RelatedSpotSources("Seoul", id(1), 3, 24);
    // Postgres order: score DESC, local_percentage DESC NULLS FIRST, id; score 2 is below the minimum, Busan is out.
    expect(result.map((row) => row.id)).toEqual([id(2), id(3), id(4), id(6)]);
    const { sql, params } = sent.at(-1)!;
    const detail = plan(sql, params);
    expect(detail.some((line) => /USING INDEX spots_related_order/.test(line))).toBe(true);
    expect(detail.some((line) => /^SCAN s\b/.test(line))).toBe(false);
    expect(detail.some((line) => /TEMP B-TREE/.test(line))).toBe(false);
  });

  // The name test parses the name JSON, so it stands behind the cheap tests, and it parses each name once.
  it("tests the cheap columns before the names and reads the name JSON once per row", async () => {
    await d1CityRelatedCandidates("Seoul", 3, 24);
    const related = sent.at(-1)!.sql;
    await d1SpotsInBox({ minLat: 37, maxLat: 38, minLng: 126, maxLng: 127 }, 24);
    const box = sent.at(-1)!.sql;
    await d1CityCounts();
    const counts = sent.at(-1)!.sql;
    for (const [sql, tests] of [[related, ["s.localley_score >= ?", "s.address LIKE ?"]], [box, ["s.latitude BETWEEN", "s.longitude BETWEEN"]],
      [counts, ["s.photos <> '[]'"]]] as const) {
      const at = [...tests, "json_valid(s.name)", "NOT ("].map((test) => sql.indexOf(test, sql.lastIndexOf("WHERE s.")));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((x, y) => x - y));
      expect(sql.split("json_valid(s.name)")).toHaveLength(2);
    }
  });

  it("the list reads leave the name patterns to the Worker and do not seek row by row through spots_related_order", async () => {
    await d1FilteredSpotKeys({ city: "seoul", category: null, score: null, sortBy: "score", search: null, page: 1, limit: 24 });
    const list = sent.at(-1)!;
    expect(list.params).toEqual(["Seoul", "%Seoul%"]);
    expect(plan(list.sql, list.params).some((line) => /spots_related_order/.test(line))).toBe(false);
    await d1PublicSpotKeys();
    expect(sent.at(-1)!.params).toHaveLength(0);
  });
});

describe("excluded spot names", () => {
  // One truth for both forms: what SQLite's own LIKE says about each name.
  it("the Worker pattern and the SQL test give the same answer as one LIKE per pattern", async () => {
    const swap = (text: string) => [...text].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
    const names = PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS.flatMap((pattern) => {
      const text = pattern.replace(/%/g, "");
      return [text, swap(text), `Old ${text} Cafe`, `${text} Cafe`, `Old ${text}`, `${text}\nHouse`, text.slice(1), text.slice(0, -1), ` ${text}`, `${text} `];
    }).concat(["", " ", "Local", "Locals", "Tea \u{1F375}", "\u5317\u4EAC", "Re\u017Fidential", "\u212Awoh-ting Li's Residence", "100% Local"]);
    let n = 1;
    const like = db.sqlite.prepare(`SELECT ${PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS.map(() => "?1 LIKE ?").join(" OR ")} AS hit`
      .replace(/LIKE \?/g, () => `LIKE ?${++n}`));
    const allowed = names.filter((name) => like.get(name, ...PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS).hit === 0);
    expect(allowed.length).toBeGreaterThan(50);
    expect(names.length - allowed.length).toBeGreaterThan(100);
    expect(names.filter(isAllowedSpotName)).toEqual(allowed);
    expect([null, undefined, 5].some(isAllowedSpotName)).toBe(false);

    const insert = db.sqlite.prepare(`INSERT INTO spots (id, name, description, category, localley_score, photos, visible, address, latitude, longitude)
      VALUES (?, ?, '{}', 'Name', 3, '[]', 1, 'x', 1, 1)`);
    names.forEach((name, i) => insert.run(id(1000 + i), JSON.stringify({ en: name })));
    insert.run(id(9000), JSON.stringify({ ko: "\uC774\uB984" }));
    insert.run(id(9001), JSON.stringify({ en: null }));
    const want = [...allowed].sort();
    const inBox = await d1SpotsInBox({ minLat: 0, maxLat: 2, minLng: 0, maxLng: 2 }, 10_000);
    expect(inBox.map((row) => (row.name as { en: string }).en).sort()).toEqual(want);
    const listed = await d1FilteredSpotKeys({ city: null, category: "Name", score: null, sortBy: "score", search: null, page: 1, limit: 24 });
    expect(listed.map((row) => (row.name as { en: string }).en).sort()).toEqual(want);
  });
});
