// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";
import { fileReport, photoVisible } from "@/lib/ugc/reports";
import { hasLink, parseReport, parseUgcKey, smallKey, textProblem, ugcPhotoKey, REPORTS_PER_DAY } from "@/lib/ugc/rules";

const dir = path.resolve(__dirname, "../../migrations/app-preview");
const M0038 = readFileSync(path.join(dir, "0038_supabase_exit_more_tables.sql"), "utf8");
const SPOT_REVIEWS = M0038.slice(M0038.indexOf("CREATE TABLE spot_reviews ("), M0038.indexOf("CREATE INDEX idx_spot_reviews_user"));
const M0052 = readFileSync(path.join(dir, "0052_spot_live_community.sql"), "utf8");
const SPOT = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const REV = "33333333-3333-4333-8333-333333333333";
const FILE = "44444444-4444-4444-8444-444444444444";
const DAY = 86_400_000;

describe("text filter", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  it("blocks contact requests and promotions, also with full-width or hidden characters", () => {
    expect(textProblem("Great view, DM me for tours", now - 30 * DAY, now)).toMatch(/contact/);
    expect(textProblem("ｗｈａｔｓａｐｐ me now", now - 30 * DAY, now)).toMatch(/contact/);
    expect(textProblem("only​fans link", now - 30 * DAY, now)).toMatch(/contact/);
    expect(textProblem("The noodles are cheap and good", now, now)).toBeNull();
  });
  it("allows links only for accounts of 7+ days", () => {
    for (const text of ["see https://x.co/a", "www.example.org", "book at cheapdeals.shop"]) {
      expect(hasLink(text)).toBe(true);
      expect(textProblem(text, now - 2 * DAY, now)).toMatch(/7 days/);
      expect(textProblem(text, now - 8 * DAY, now)).toBeNull();
    }
    expect(textProblem("www.example.org", null, now)).toMatch(/7 days/);
    expect(hasLink("Open 9.30 to 18.00, 3.5 km from Gate 2")).toBe(false);
  });
});

describe("photo keys", () => {
  it("round-trips large and small keys and rejects other shapes", () => {
    const key = ugcPhotoKey("rooms", MSG, FILE);
    expect(key).toBe(`rooms/${MSG}/${FILE}.webp`);
    expect(parseUgcKey(key)).toEqual({ scope: "rooms", ownerId: MSG, largeKey: key });
    expect(parseUgcKey(smallKey(key))).toEqual({ scope: "rooms", ownerId: MSG, largeKey: key });
    for (const bad of [`tips/${MSG}/${FILE}.webp`, `rooms/${MSG}/../${FILE}.webp`, `rooms/${MSG}/${FILE}.jpg`, `reviews/x/${FILE}.webp`]) {
      expect(parseUgcKey(bad)).toBeNull();
    }
  });
});

describe("parseReport", () => {
  it("accepts known targets, reasons and photo positions only", () => {
    expect(parseReport({ targetType: "message", targetId: MSG.toUpperCase(), reason: "spam" })).toMatchObject({ id: MSG, parentId: MSG, position: null });
    expect(parseReport({ targetType: "review_image", targetId: `${REV}:5`, reason: "nudity" })).toMatchObject({ parentId: REV, position: 5 });
    expect(parseReport({ targetType: "message_image", targetId: `${MSG}:4`, reason: "spam" })).toBeNull();
    expect(parseReport({ targetType: "message", targetId: `${MSG}:1`, reason: "spam" })).toBeNull();
    expect(parseReport({ targetType: "tip", targetId: MSG, reason: "spam" })).toBeNull();
    expect(parseReport({ targetType: "message", targetId: MSG, reason: "boring" })).toBeNull();
    expect(parseReport(null)).toBeNull();
  });
});

describe("reports and photo visibility (D1)", () => {
  let db: D1Sqlite;
  const one = (sql: string) => db.sqlite.prepare(sql).get() as Record<string, unknown>;
  beforeEach(() => {
    db = new D1Sqlite();
    db.sqlite.exec("CREATE TABLE spots (id TEXT PRIMARY KEY);");
    db.sqlite.exec(SPOT_REVIEWS);
    db.sqlite.exec(M0052);
    db.sqlite.exec(`INSERT INTO spots (id) VALUES ('${SPOT}');
      INSERT INTO spot_messages (id, spot_id, user_id, author_name, body) VALUES ('${MSG}', '${SPOT}', 'author', 'A', 'Short queue now');
      INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES ('${MSG}', 0, 'rooms/${MSG}/${FILE}.webp', 800, 600);
      INSERT INTO spot_reviews (id, spot_id, clerk_user_id, rating, comment) VALUES ('${REV}', '${SPOT}', 'author', 5, 'Great noodles, friendly staff');`);
  });
  afterEach(() => db.sqlite.close());

  const report = (type: string, id: string) => parseReport({ targetType: type, targetId: id, reason: "spam" })!;

  it("hides a message after two reports from different users, not after one or a repeat", async () => {
    expect(await fileReport(db, report("message", MSG), "r1")).toEqual({ status: "ok", hidden: false });
    expect(await fileReport(db, report("message", MSG), "r1")).toEqual({ status: "ok", hidden: false });
    expect(one(`SELECT hidden FROM spot_messages WHERE id = '${MSG}'`).hidden).toBe(0);
    expect(await fileReport(db, report("message", MSG), "r2")).toEqual({ status: "ok", hidden: true });
    expect(one(`SELECT hidden FROM spot_messages WHERE id = '${MSG}'`).hidden).toBe(1);
    expect(await photoVisible(db, "rooms", `rooms/${MSG}/${FILE}.webp`)).toBe(false);
  });

  it("hides one photo and one review the same way", async () => {
    expect(await photoVisible(db, "rooms", `rooms/${MSG}/${FILE}.webp`)).toBe(true);
    await fileReport(db, report("message_image", `${MSG}:0`), "r1");
    await fileReport(db, report("message_image", `${MSG}:0`), "r2");
    expect(await photoVisible(db, "rooms", `rooms/${MSG}/${FILE}.webp`)).toBe(false);
    expect(one(`SELECT hidden FROM spot_messages WHERE id = '${MSG}'`).hidden).toBe(0);
    await fileReport(db, report("review", REV), "r1");
    await fileReport(db, report("review", REV), "r2");
    expect(one(`SELECT hidden FROM spot_reviews WHERE id = '${REV}'`).hidden).toBe(1);
  });

  it("refuses own content, missing targets and more than the daily limit", async () => {
    expect(await fileReport(db, report("message", MSG), "author")).toEqual({ status: "own" });
    expect(await fileReport(db, report("message_image", `${MSG}:1`), "r1")).toEqual({ status: "missing" });
    expect(await fileReport(db, report("review", MSG), "r1")).toEqual({ status: "missing" });
    for (let i = 0; i < REPORTS_PER_DAY; i++) {
      db.sqlite.prepare("INSERT INTO ugc_reports (target_type, target_id, reporter_id, reason) VALUES ('review', ?, 'busy', 'spam')").run(`x${i}`);
    }
    expect(await fileReport(db, report("message", MSG), "busy")).toEqual({ status: "limited" });
  });

  it("never serves an unknown key", async () => {
    expect(await photoVisible(db, "reviews", `reviews/${REV}/${FILE}.webp`)).toBe(false);
  });
});
