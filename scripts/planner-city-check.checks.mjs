import assert from "node:assert/strict";
import { DEFAULT_PLAN, SPOT_CASE, offeredCities, plannerMinSpots, spotDayFault, summarize } from "./planner-city-check.mjs";

assert.equal(summarize([{ city: "Tokyo", status: 200, reason: "" }]).ok, true);
const bad = summarize([{ city: "Tokyo", status: 200 }, { city: "Canggu", status: 422, reason: "insufficient_verified_spots" }, { city: "Hanoi", status: 0, reason: "TimeoutError" }]);
assert.equal(bad.ok, false);
assert.equal(bad.failed.length, 2);
assert.equal(bad.line, "Canggu 422 insufficient_verified_spots, Hanoi 0 TimeoutError");
// Must stay the preset input, or every run pays for a model call per city.
assert.deepEqual(DEFAULT_PLAN, { days: 3, interests: [], budget: "moderate", localnessLevel: 3, pace: "moderate", groupType: "solo" });
// Push DD1: the check reads the picker threshold and covers only the cities the picker offers.
assert.equal(plannerMinSpots(), 30);
assert.equal(plannerMinSpots("export const PLANNER_MIN_SPOTS = 12;"), 12);
assert.throws(() => plannerMinSpots("const x = 1;"));
assert.deepEqual(offeredCities([
  { name: "Tokyo", isEnabled: true, status: "recommended", spotCount: 486 },
  { name: "Ubud, Bali", isEnabled: true, status: "beta", spotCount: 34 },
  { name: "Canggu, Bali", isEnabled: true, status: "beta", spotCount: 22 },
  { name: "Nara", isEnabled: true, status: "beta", spotCount: 1 },
  { name: "Penang", isEnabled: false, status: "beta", spotCount: 90 },
  { name: "Hidden", isEnabled: true, status: "hidden", spotCount: 90 },
], 30), ["Tokyo", "Ubud, Bali"]);
// Push DA3: a spot-led plan must hold the spot, and its day must stay within 3 km of it.
const sajik = { spotId: SPOT_CASE.spotId, name: "Sajik Park", lat: 37.5759, lng: 126.9685 };
const tongin = { spotId: "t", name: "Tongin Market", lat: 37.5806, lng: 126.9707 };
const changjeon = { spotId: "c", name: "Changjeon-dong Market", lat: 37.5503, lng: 126.9330 };
const farOtherDay = { spotId: "g", name: "Gangnam", lat: 37.4979, lng: 127.0276 };
assert.equal(spotDayFault([{ activities: [sajik, tongin, { name: "no location" }] }, { activities: [farOtherDay] }], SPOT_CASE.spotId), "");
assert.equal(spotDayFault([{ activities: [tongin] }], SPOT_CASE.spotId), "spot_missing");
assert.equal(spotDayFault(undefined, SPOT_CASE.spotId), "spot_missing");
assert.equal(spotDayFault([{ activities: [{ spotId: SPOT_CASE.spotId }] }], SPOT_CASE.spotId), "spot_no_location");
assert.match(spotDayFault([{ activities: [sajik, tongin, changjeon] }], SPOT_CASE.spotId), /^far_stops Changjeon-dong Market 4\.\dkm$/);
const faulty = summarize([{ city: "Tokyo", status: 200, reason: "" }, { city: SPOT_CASE.label, status: 200, reason: "spot_missing", fault: true }]);
assert.equal(faulty.ok, false);
assert.equal(faulty.line, "Seoul spot Sajik Park 200 spot_missing");
console.log("planner-city-check checks: ok");
