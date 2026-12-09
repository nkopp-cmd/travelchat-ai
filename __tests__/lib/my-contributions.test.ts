// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

vi.mock("server-only", () => ({}));
import { myContributions, MY_CONTRIBUTIONS_LIMIT } from "@/lib/spots/my-contributions";

function seed() {
  const db = new D1Sqlite();
  db.sqlite.exec(`CREATE TABLE spots(id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE spot_reviews(id TEXT PRIMARY KEY, spot_id TEXT, clerk_user_id TEXT, rating INTEGER, comment TEXT,
      created_at TEXT, hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE spot_messages(id TEXT PRIMARY KEY, spot_id TEXT, user_id TEXT, body TEXT, created_at TEXT,
      hidden INTEGER NOT NULL DEFAULT 0);
    INSERT INTO spots VALUES ('s1','{"en":"Cafe One"}'),('s2','Plain Bar');
    INSERT INTO spot_reviews VALUES ('r1','s1','alice',5,'Great coffee and calm seats','2026-12-01T10:00:00Z',0),
      ('r2','s2','alice',2,'Loud music all night long','2026-12-03T10:00:00Z',1),
      ('r3','s1','bob',4,'Not mine at all, by bob','2026-12-05T10:00:00Z',0);
    INSERT INTO spot_messages VALUES ('m1','s2','alice','Anyone here now?','2026-12-02T10:00:00Z',0),
      ('m2','s2','bob','Bob message','2026-12-04T10:00:00Z',0);`);
  return db;
}

describe("myContributions", () => {
  it("lists only the user's own reviews and messages, newest first, hidden ones marked", async () => {
    const rows = await myContributions(seed() as never, "alice");
    expect(rows.map((r) => r.id)).toEqual(["r2", "m1", "r1"]);
    expect(rows[0]).toMatchObject({ kind: "review", spotName: "Plain Bar", rating: 2, hidden: true });
    expect(rows[1]).toMatchObject({ kind: "message", spotId: "s2", text: "Anyone here now?", rating: null, hidden: false });
    expect(rows[2]).toMatchObject({ spotName: "Cafe One" });
  });

  it("caps the list", async () => {
    const db = seed();
    const insert = db.sqlite.prepare("INSERT INTO spot_messages VALUES (?, 's1', 'carol', 'hi', ?, 0)");
    for (let i = 0; i < MY_CONTRIBUTIONS_LIMIT + 5; i++) insert.run(`c${i}`, `2026-11-01T00:00:${String(i % 60).padStart(2, "0")}Z`);
    expect(await myContributions(db as never, "carol")).toHaveLength(MY_CONTRIBUTIONS_LIMIT);
  });
});
