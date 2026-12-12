import { test } from "node:test";
import assert from "node:assert/strict";
import { demandWindow, nextDemandIds, nextDemandSince, spotIdOf, spotImpressions } from "./spot-search-demand-lib.mjs";

const A = "54f88d62-cbff-4ddf-97dd-0c9d0e3ff0b6";
const B = "39d9136c-ffc7-487b-a4c1-16ba59972f58";

test("spotIdOf keeps only spot detail pages", () => {
  assert.equal(spotIdOf(`https://www.localley.io/spots/${A}`), A);
  assert.equal(spotIdOf(`https://www.localley.io/spots/${A.toUpperCase()}/`), A);
  assert.equal(spotIdOf("https://www.localley.io/spots/a-z/tokyo"), null);
  assert.equal(spotIdOf("https://www.localley.io/spots/city/seoul"), null);
  assert.equal(spotIdOf(`https://www.localley.io/spots/${A}/og`), null);
});

test("spotImpressions adds URL forms and skips junk", () => {
  const m = spotImpressions([
    { keys: [`https://www.localley.io/spots/${A}`], impressions: 3 },
    { keys: [`https://www.localley.io/spots/${A}/`], impressions: 2 },
    { keys: ["https://www.localley.io/spots/a-z/tokyo"], impressions: 99 },
    { keys: [`https://www.localley.io/spots/${B}`], impressions: "x" },
  ]);
  assert.deepEqual([...m], [[A, 5]]);
});

test("nextDemandIds: threshold for new ids, keep while > 0, drop at 0", () => {
  const imp = new Map([[A, 5], [B, 1]]);
  assert.deepEqual(nextDemandIds([], imp, 5), [A]);
  assert.deepEqual(nextDemandIds([B], imp, 5), [B, A].sort());
  assert.deepEqual(nextDemandIds([B], new Map(), 5), []);
});

test("demandWindow is 30 days ending 2 days back", () => {
  assert.deepEqual(demandWindow(new Date("2026-12-14T07:00:00Z")), { startDate: "2026-11-13", endDate: "2026-12-12" });
});

test("nextDemandSince: kept ids keep their date, new ids get the run date, gone ids drop", () => {
  const old = { a: "2026-12-07T00:00:00+00:00", b: "2026-12-07T00:00:00+00:00" };
  const next = nextDemandSince(old, ["a", "c"], "2026-12-14T00:00:00+00:00");
  assert.deepEqual(next, { a: "2026-12-07T00:00:00+00:00", c: "2026-12-14T00:00:00+00:00" });
  assert.deepEqual(nextDemandSince(undefined, ["x"], "2026-12-14T00:00:00+00:00"), { x: "2026-12-14T00:00:00+00:00" });
});
