// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";

// Migration 0052 must be additive: the live spot_reviews rows keep every value, new tables start empty.
const dir = path.resolve(__dirname, "../../migrations/app-preview");
const M0038 = readFileSync(path.join(dir, "0038_supabase_exit_more_tables.sql"), "utf8");
const SPOT_REVIEWS = M0038.slice(M0038.indexOf("CREATE TABLE spot_reviews ("), M0038.indexOf("CREATE INDEX idx_spot_reviews_user"));
const M0052 = readFileSync(path.join(dir, "0052_spot_live_community.sql"), "utf8");
const SPOT = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

let db: D1Sqlite;
const run = (sql: string, ...p: (string | number | null)[]) => db.sqlite.prepare(sql).run(...p);
const one = (sql: string, ...p: (string | number | null)[]) => db.sqlite.prepare(sql).get(...p) as Record<string, unknown>;

beforeEach(() => {
  db = new D1Sqlite();
  db.sqlite.exec("PRAGMA foreign_keys = ON; CREATE TABLE spots (id TEXT PRIMARY KEY);");
  db.sqlite.exec(SPOT_REVIEWS);
  run("INSERT INTO spots (id) VALUES (?)", SPOT);
  run("INSERT INTO spot_reviews (id, spot_id, clerk_user_id, rating, comment) VALUES (?, ?, 'user_old', 4, 'Old review')", id(1), SPOT);
  db.sqlite.exec(M0052);
});
afterEach(() => db.sqlite.close());

describe("0052 spot live community schema", () => {
  it("keeps existing review rows and marks them visible", () => {
    expect(one("SELECT rating, comment, hidden, ai_reviewed_at FROM spot_reviews WHERE id = ?", id(1)))
      .toEqual({ rating: 4, comment: "Old review", hidden: 0, ai_reviewed_at: null });
  });

  it("creates the new tables empty", () => {
    for (const t of ["spot_messages", "spot_message_images", "spot_review_images", "spot_checkins", "ugc_reports"]) {
      expect(one(`SELECT count(*) AS n FROM ${t}`).n).toBe(0);
    }
  });

  it("limits message length and photo slots", () => {
    run("INSERT INTO spot_messages (id, spot_id, user_id, author_name, body) VALUES (?, ?, 'u1', 'Ana', ?)", id(2), SPOT, "x".repeat(1000));
    expect(() => run("INSERT INTO spot_messages (id, spot_id, user_id, author_name, body) VALUES (?, ?, 'u1', 'Ana', ?)", id(3), SPOT, "x".repeat(1001))).toThrow();
    run("INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES (?, 3, 'rooms/a.webp', 800, 600)", id(2));
    expect(() => run("INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES (?, 4, 'rooms/b.webp', 800, 600)", id(2))).toThrow();
    expect(() => run("INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES (?, 0, 'tips/b.webp', 800, 600)", id(2))).toThrow();
  });

  it("deletes photos with their message or review", () => {
    run("INSERT INTO spot_messages (id, spot_id, user_id, author_name, body) VALUES (?, ?, 'u1', 'Ana', 'hi')", id(4), SPOT);
    run("INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES (?, 0, 'rooms/c.webp', 10, 10)", id(4));
    run("INSERT INTO spot_review_images (review_id, position, r2_key, w, h) VALUES (?, 5, 'reviews/d.webp', 10, 10)", id(1));
    run("DELETE FROM spot_messages WHERE id = ?", id(4));
    run("DELETE FROM spot_reviews WHERE id = ?", id(1));
    expect(one("SELECT count(*) AS n FROM spot_message_images").n).toBe(0);
    expect(one("SELECT count(*) AS n FROM spot_review_images").n).toBe(0);
  });

  it("keeps one check-in per user and spot, without a position", () => {
    run("INSERT INTO spot_checkins (spot_id, user_id, expires_at) VALUES (?, 'u1', 100)", SPOT);
    run("INSERT INTO spot_checkins (spot_id, user_id, expires_at) VALUES (?, 'u1', 200) ON CONFLICT (spot_id, user_id) DO UPDATE SET expires_at = excluded.expires_at", SPOT);
    expect(one("SELECT count(*) AS n, max(expires_at) AS e FROM spot_checkins")).toEqual({ n: 1, e: 200 });
    const cols = (db.sqlite.prepare("PRAGMA table_info(spot_checkins)").all() as { name: string }[]).map((c) => c.name);
    expect(cols.some((c) => /lat|lng|lon|position|accuracy/i.test(c))).toBe(false);
  });

  it("allows one report per reporter and item", () => {
    run("INSERT INTO ugc_reports (target_type, target_id, reporter_id, reason) VALUES ('review', ?, 'u2', 'spam')", id(1));
    expect(() => run("INSERT INTO ugc_reports (target_type, target_id, reporter_id, reason) VALUES ('review', ?, 'u2', 'abuse')", id(1))).toThrow();
    expect(() => run("INSERT INTO ugc_reports (target_type, target_id, reporter_id, reason) VALUES ('profile', ?, 'u3', 'spam')", id(1))).toThrow();
  });
});
