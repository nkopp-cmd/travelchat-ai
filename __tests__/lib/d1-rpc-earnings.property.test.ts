// @vitest-environment node
// Push PE1: D1 calculate_monthly_earnings money invariants, over random guides, points, minimums and months.
// - per month the fresh share (gross - rollover) sums to pool x approved points / all points, never above the pool;
// - gross >= rollover >= 0; status is below_minimum exactly when gross < minimum; a rerun changes no row;
// - over months nothing is lost or paid twice: per guide, the gross of every 'calculated' row plus the gross of a
//   trailing below_minimum row equals the sum of that guide's fresh shares.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

const mocks = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/app-data/backend", async (original) => ({
  ...(await original<typeof import("@/lib/app-data/backend")>()), appDataDb: () => mocks.db,
}));
import { d1Rpc } from "@/lib/app-data/d1-rpc";

const MIGRATIONS = path.resolve(__dirname, "../../migrations/app-preview");
const SQL = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(path.join(MIGRATIONS, f), "utf8"));
const MONTHS = ["2026-08-01", "2026-09-01", "2026-10-01"];
const EPS = 1e-6;

afterEach(() => { vi.unstubAllEnvs(); });

const guideArb = fc.record({
  approved: fc.boolean(),
  onboarded: fc.boolean(),
  minimum: fc.option(fc.integer({ min: 0, max: 40 }), { nil: null }),
  points: fc.array(fc.integer({ min: 0, max: 50 }), { minLength: MONTHS.length, maxLength: MONTHS.length }),
});
const caseArb = fc.record({
  guides: fc.array(guideArb, { minLength: 1, maxLength: 4 }),
  outsider: fc.array(fc.integer({ min: 0, max: 50 }), { minLength: MONTHS.length, maxLength: MONTHS.length }),
  revenue: fc.array(fc.integer({ min: 0, max: 50_000 }).map((c) => c / 100), { minLength: MONTHS.length, maxLength: MONTHS.length }),
  share: fc.integer({ min: 1, max: 50 }),
});

type Row = { g: string; month: string; gross: number; net: number; r: number; status: string; t: number };

type Case = typeof caseArb extends fc.Arbitrary<infer T> ? T : never;

function setup(c: Case) {
  vi.stubEnv("DATA_BACKEND", "d1");
  const db = new D1Sqlite();
  for (const sql of SQL) db.sqlite.exec(sql);
  mocks.db = db;
  const insertGuide = db.sqlite.prepare("INSERT INTO guide_profiles (id, clerk_user_id, status, stripe_onboarding_complete, minimum_payout) VALUES (?, ?, ?, ?, ?)");
  const insertPoints = db.sqlite.prepare("INSERT INTO content_engagement (id, creator_clerk_user_id, engagement_points, engagement_month, viewer_clerk_user_id, viewer_tier, content_type, content_id) VALUES (?, ?, ?, ?, 'v', 'pro', 'itinerary_view', ?)");
  c.guides.forEach((g, i) => insertGuide.run(`gp-${i}`, `g${i}`, g.approved ? "approved" : "pending", g.onboarded ? 1 : 0, g.minimum));
  MONTHS.forEach((m, k) => {
    c.guides.forEach((g, i) => { if (g.points[k] > 0) insertPoints.run(crypto.randomUUID(), `g${i}`, g.points[k], m, crypto.randomUUID()); });
    if (c.outsider[k] > 0) insertPoints.run(crypto.randomUUID(), "creator-without-profile", c.outsider[k], m, crypto.randomUUID());
  });
  return db;
}

const rowsOf = (db: D1Sqlite, month: string) => db.sqlite.prepare(
  "SELECT guide_clerk_user_id AS g, earning_month AS month, gross_amount AS gross, net_amount AS net, rollover_amount AS r, status, platform_engagement_points AS t FROM guide_earnings WHERE earning_month = ? ORDER BY g").all(month) as Row[];
const strip = (rows: Row[]) => rows.map(({ g, gross, r, status }) => ({ g, gross, r, status }));

describe("D1 calculate_monthly_earnings (property)", () => {
  it("splits the pool exactly, rolls small amounts forward once and is idempotent", async () => {
    await fc.assert(fc.asyncProperty(caseArb, async (c) => {
      const db = setup(c);
      const eligible = (i: number) => c.guides[i].approved && c.guides[i].onboarded;
      const fresh = new Map<string, number>();
      for (const [k, month] of MONTHS.entries()) {
        const args = { p_month: month, p_subscription_revenue: c.revenue[k], p_revenue_share_percent: c.share };
        const first = await d1Rpc(db as never, "calculate_monthly_earnings", args);
        expect(first.error).toBeFalsy();
        const rows = rowsOf(db, month);
        const again = await d1Rpc(db as never, "calculate_monthly_earnings", args);
        expect(again.data).toBe(first.data);
        expect(strip(rowsOf(db, month))).toEqual(strip(rows));

        const total = c.guides.reduce((s, g) => s + g.points[k], 0) + c.outsider[k];
        const pool = c.revenue[k] * c.share / 100;
        const expectedGuides = c.guides.map((g, i) => (eligible(i) && g.points[k] > 0 ? `g${i}` : null)).filter(Boolean);
        expect(rows.map((r) => r.g)).toEqual(total === 0 ? [] : expectedGuides);
        expect(first.data).toBe(rows.length);

        let freshSum = 0;
        for (const r of rows) {
          const i = Number(r.g.slice(1)), g = c.guides[i];
          const share = (g.points[k] / total) * pool;
          expect(r.r).toBeGreaterThanOrEqual(0);
          expect(r.gross).toBeGreaterThanOrEqual(r.r - EPS);
          expect(r.gross - r.r).toBeCloseTo(share, 6);
          expect(r.net).toBe(r.gross);
          expect(r.status).toBe(r.gross < (g.minimum ?? 10) ? "below_minimum" : "calculated");
          expect(r.t).toBe(total);
          freshSum += r.gross - r.r;
          fresh.set(r.g, (fresh.get(r.g) ?? 0) + share);
        }
        if (total > 0) {
          const approvedPoints = c.guides.reduce((s, g, i) => s + (eligible(i) ? g.points[k] : 0), 0);
          expect(freshSum).toBeCloseTo(pool * approvedPoints / total, 6);
        }
        expect(freshSum).toBeLessThanOrEqual(pool + EPS);
      }

      // Conservation over months: each fresh share is paid once ('calculated') or still waits in the last below_minimum row.
      const all = db.sqlite.prepare("SELECT guide_clerk_user_id AS g, earning_month AS month, gross_amount AS gross, status FROM guide_earnings ORDER BY g, month").all() as Row[];
      for (const [guide, owed] of fresh) {
        const rows = all.filter((r) => r.g === guide);
        const paid = rows.filter((r) => r.status === "calculated").reduce((s, r) => s + r.gross, 0);
        const last = rows[rows.length - 1];
        const waiting = last.status === "below_minimum" ? last.gross : 0;
        expect(paid + waiting).toBeCloseTo(owed, 6);
      }
    }), { numRuns: 120 });
  }, 120_000);
});
