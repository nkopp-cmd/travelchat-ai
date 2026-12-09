// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: vi.fn() }));

import { areTrendRunsReadyForBuild, normalizeSocialTrendItem } from "@/lib/weekly-social-trends";
// @ts-expect-error plain ESM script without types
import * as free from "../../scripts/social-trends-free.mjs";

const cities = free.parseScoutCities(readFileSync("lib/cities.ts", "utf8"));
const city = (slug: string) => cities.find((c: { slug: string }) => c.slug === slug);
const week = "2026-12-07";
const ts = Date.parse("2026-12-08T10:00:00Z") / 1000;
const entry = { id: "7716946653957082389", timestamp: ts, description: "Christmas at COEX #seoul #korea", view_count: 2673,
  like_count: 121, comment_count: 1, repost_count: 4, save_count: 16 };

function schemaDb() {
  const d1 = new D1Sqlite();
  const dir = path.resolve(__dirname, "../../migrations/app-preview");
  for (const file of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) d1.sqlite.exec(readFileSync(path.join(dir, file), "utf8"));
  return d1;
}

describe("social-trends-free: cities and matching", () => {
  it("reads every enabled city of lib/cities.ts with its neighbourhoods", () => {
    expect(cities.filter((c: { isEnabled: boolean }) => c.isEnabled).length).toBeGreaterThanOrEqual(30);
    expect(city("seoul").neighborhoods).toContain("Gangnam");
    expect(free.searchName(city("bali-ubud"))).toBe("Ubud");
  });

  it("names a city by word, hashtag or local script; short names must stand alone", () => {
    expect(free.namesCity("#seoultravel #korea", city("seoul"))).toBe(true);
    expect(free.namesCity("서울 카페 투어", city("seoul"))).toBe(true);
    expect(free.namesCity("東京の夜", city("tokyo"))).toBe(true);
    expect(free.namesCity("Nara deer park", city("nara"))).toBe(true);
    expect(free.namesCity("a day in Banaras", city("nara"))).toBe(false);
    expect(free.namesCity("Saigon street food", city("ho-chi-minh"))).toBe(true);
    expect(free.namesCity("Tokyo ramen", city("kyoto"))).toBe(false);
  });

  it("drops vague location tags and keeps venue names", () => {
    expect(free.placeHintOf({ name: "Seoul, South Korea" }, cities)).toBeNull();
    expect(free.placeHintOf({ name: "Gangnam District" }, cities)).toBeNull();
    expect(free.placeHintOf({ name: "K-POP Square" }, cities)).toBe("K-POP Square");
    expect(free.placeHintOf({ name: "ab" }, cities)).toBeNull();
  });
});

describe("social-trends-free: rows", () => {
  it("keeps only this week's videos with enough views that name the city (caption or location tag)", () => {
    const row = free.tiktokRow(entry, "@koreavibes001", city("seoul"), week, { poi: { name: "K-POP Square", address: "Gangnam, Seoul" }, cities });
    expect(row).toMatchObject({ citySlug: "seoul", platform: "tiktok", externalId: entry.id, placeHint: "K-POP Square",
      canonicalUrl: `https://www.tiktok.com/@koreavibes001/video/${entry.id}`, viewCount: 2673, shareCount: 4, saveCount: 16 });
    expect(free.tiktokRow({ ...entry, timestamp: ts - 7 * 86400 }, "@a", city("seoul"), week)).toBeNull();
    expect(free.tiktokRow({ ...entry, view_count: 20 }, "@a", city("seoul"), week)).toBeNull();
    expect(free.tiktokRow({ ...entry, description: "cafe vlog" }, "@a", city("seoul"), week)).toBeNull();
    expect(free.tiktokRow({ ...entry, description: "cafe vlog" }, "@a", city("seoul"), week,
      { poi: { name: "Onion Anguk", address: "Bukchon-ro, Jongno-gu, Seoul, South Korea" }, cities })).not.toBeNull();
  });

  it("passes the Worker's own normalizer (same URL, city and week rules)", () => {
    const row = free.tiktokRow(entry, "@koreavibes001", city("seoul"), week);
    const worker = normalizeSocialTrendItem({ platform: "tiktok", weekStart: week,
      item: { id: row.externalId, url: row.canonicalUrl, text: row.contentText, createTimeISO: row.publishedAt, playCount: row.viewCount } });
    expect(worker).toMatchObject({ citySlug: "seoul", canonicalUrl: row.canonicalUrl, externalId: row.externalId });
  });

  it("maps a YouTube Data API video", () => {
    const row = free.youtubeRow({ id: "abcDEF12345", snippet: { title: "Hanoi old quarter", description: "", publishedAt: "2026-12-09T01:00:00Z" },
      statistics: { viewCount: "1200", likeCount: "40", commentCount: "3" } }, city("hanoi"), week);
    expect(row).toMatchObject({ platform: "youtube", citySlug: "hanoi", viewCount: 1200, canonicalUrl: "https://www.youtube.com/watch?v=abcDEF12345" });
    expect(free.youtubeRow({ id: "abcDEF12345", snippet: { publishedAt: "2026-11-01T00:00:00Z" } }, city("hanoi"), week)).toBeNull();
  });

  it("ranks creators and drops one that never names the city", () => {
    const pool: Record<string, { hits: number; misses: number; lastHit?: string }> = { "@a": { hits: 0, misses: 0 }, "@b": { hits: 3, misses: 0, lastHit: "2026-12-01" } };
    expect(free.pickCreators(pool, 1)).toEqual(["@b"]);
    free.scoreCreator(pool, "@a", false, "2026-12-09");
    free.scoreCreator(pool, "@a", false, "2026-12-10");
    expect(pool["@a"]).toBeUndefined();
    free.scoreCreator(pool, "@b", false, "2026-12-10");
    free.scoreCreator(pool, "@b", false, "2026-12-11");
    expect(pool["@b"]).toBeDefined();
  });

  it("reads creators from a Naver video search page", () => {
    const html = '<a href="https://www.tiktok.com/@k_table/video/7716943511404186886">x</a><a href="https://www.tiktok.com/@x.y/video/1">bad</a>';
    expect(free.naverTikTokLinks(html)).toEqual([{ handle: "@k_table", id: "7716943511404186886" }]);
  });
});

describe("social-trends-free: D1 writes against the real schema", () => {
  const rows = Array.from({ length: 13 }, (_, i) => free.tiktokRow({ ...entry, id: String(7716946653957082389n + BigInt(i)), view_count: 1000 + i },
    "@koreavibes001", city("seoul"), week, { poi: { name: `Cafe Number ${i}` }, cities }));

  it("chunks content upserts under 100 bind variables and upserts on repeat", () => {
    const d1 = schemaDb();
    const statements = free.contentStatements(rows, new Date("2026-12-09T04:00:00Z"));
    expect(statements).toHaveLength(3);
    for (const s of statements) { expect(s.params.length).toBeLessThanOrEqual(100); d1.sqlite.prepare(s.sql).run(...s.params); }
    for (const s of free.contentStatements(rows.map((r: { viewCount: number }) => ({ ...r, viewCount: r.viewCount + 1 })))) d1.sqlite.prepare(s.sql).run(...s.params);
    const got = d1.sqlite.prepare("SELECT count(*) n, min(view_count) v FROM weekly_social_content").get() as { n: number; v: number };
    expect(got).toEqual({ n: 13, v: 1001 });
  });

  it("keeps max 3 pending leads per city, strongest first", () => {
    const d1 = schemaDb();
    const leads = free.leadRows(rows);
    expect(leads).toHaveLength(13);
    for (const l of leads) d1.sqlite.prepare(free.LEAD_SQL).run(l.weekStart, l.citySlug, l.platform, l.externalId, l.placeHint, l.normalizedHint,
      l.canonicalUrl, free.engagement(l), "2026-12-09T04:00:00Z");
    d1.sqlite.prepare(free.PRUNE_LEADS_SQL).run("seoul");
    const left = d1.sqlite.prepare("SELECT place_hint FROM weekly_social_spot_leads ORDER BY engagement_score DESC").all() as { place_hint: string }[];
    expect(left.map((r) => r.place_hint)).toEqual(["Cafe Number 12", "Cafe Number 11", "Cafe Number 10"]);
  });

  it("writes run rows the Worker's build gate accepts and never overwrites an Apify row", () => {
    const d1 = schemaDb();
    const now = new Date("2026-12-09T04:00:00Z");
    const exec = (s: { sql: string; params: unknown[] }) => d1.sqlite.prepare(s.sql).run(...(s.params as never[]));
    exec(free.runStatement(week, "tiktok", { state: "failed", error: "x" }, now));
    exec(free.runStatement(week, "tiktok", { state: "succeeded" }, now));
    exec(free.runStatement(week, "youtube", { state: "skipped", error: "skipped: no key" }, now));
    exec(free.runStatement(week, "instagram", { state: "skipped", error: "skipped" }, now));
    exec(free.runStatement(week, "instagram", { state: "skipped", error: "skipped" }, now));
    const runs = d1.sqlite.prepare("SELECT platform, state, attempt_count, processed_at FROM weekly_social_trend_runs ORDER BY platform").all() as
      { platform: string; state: string; attempt_count: number; processed_at: string | null }[];
    expect(runs.map((r) => [r.platform, r.state, r.attempt_count])).toEqual([["instagram", "failed", 3], ["tiktok", "succeeded", 1], ["youtube", "failed", 3]]);
    expect(areTrendRunsReadyForBuild(runs as never)).toBe(true);

    d1.sqlite.prepare(`INSERT INTO weekly_social_trend_runs (week_start, platform, actor_id, actor_run_id, state, processed_at)
      VALUES ('2026-11-30', 'tiktok', 'clockworks~tiktok-scraper', 'apify-1', 'succeeded', '2026-12-01T05:00:00Z')`).run();
    exec(free.runStatement("2026-11-30", "tiktok", { state: "failed", error: "x" }, now));
    expect(d1.sqlite.prepare("SELECT actor_id, state FROM weekly_social_trend_runs WHERE week_start = '2026-11-30'").get())
      .toEqual({ actor_id: "clockworks~tiktok-scraper", state: "succeeded" });
  });
});
