#!/usr/bin/env node
// Push CG4 (2026-11-22): daily live check that the default free plan builds in every planner city.
// A 422 (no coverage) or 5xx in one city was invisible until a visitor hit it (CG1/CG2 found 12 of 15 cities failing).
// The default input is a preset (lib/trips/plan-cache isPresetPlanInput), so after the first build a city answers
// from the KV plan cache: no model cost per run. x-localley-check keeps these calls out of the visitor funnel.
// Usage: node scripts/planner-city-check.mjs [--push] [--base https://www.localley.io]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const push = args.includes("--push");
const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "https://www.localley.io";
// The generate route allows 5 requests a minute per client (rateLimiters.strict).
const GAP_MS = 13_000;
const NOTIFY = new URL("../../../shared/scripts/notify.sh", import.meta.url).pathname;

export const DEFAULT_PLAN = { days: 3, interests: [], budget: "moderate", localnessLevel: 3, pace: "moderate", groupType: "solo" };

// Push DD1: check the cities the planner picker offers (lib/trips/planner-cities.ts isPlannerCity), not every
// enabled city: a 1-spot city that no screen offers made the alert fire every day (12 of 26 failed).
export function plannerMinSpots(source = readFileSync(new URL("../lib/trips/planner-cities.ts", import.meta.url), "utf8")) {
  const match = source.match(/export const PLANNER_MIN_SPOTS = (\d+);/);
  if (!match) throw new Error("PLANNER_MIN_SPOTS not found in lib/trips/planner-cities.ts");
  return Number(match[1]);
}

export function offeredCities(cities, minSpots) {
  return cities.filter((c) => c.isEnabled && c.status !== "hidden" && c.spotCount >= minSpots).map((c) => c.name);
}

// Push DA3 (2026-12-06): one spot-led free plan (?spot=) per run. A Sajik Park plan put Changjeon-dong Market and
// Nogosan (both > 5 km away) on the spot's day; the generate route now keeps that day within PINNED_DAY_RADIUS_KM
// (lib/itineraries/grounded-generation.ts). Same input every run, so the KV plan cache answers most runs.
export const SPOT_CASE = { city: "Seoul", spotId: "0372dfe5-4d92-458a-a1b1-287ad3a3430f", label: "Seoul spot Sajik Park" };
export const SPOT_DAY_RADIUS_KM = 3;

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const hasPoint = (a) => Number.isFinite(a?.lat) && Number.isFinite(a?.lng);

// "" when the plan holds the spot and every located stop on its day is within radiusKm, else a short reason.
export function spotDayFault(dailyPlans, spotId, radiusKm = SPOT_DAY_RADIUS_KM) {
  const day = (dailyPlans ?? []).find((d) => (d?.activities ?? []).some((a) => a?.spotId === spotId));
  if (!day) return "spot_missing";
  const pinned = day.activities.find((a) => a?.spotId === spotId);
  if (!hasPoint(pinned)) return "spot_no_location";
  const far = day.activities.filter((a) => a !== pinned && hasPoint(a) && distanceKm(pinned, a) > radiusKm);
  return far.length ? `far_stops ${far.map((a) => `${a.name ?? a.spotId} ${distanceKm(pinned, a).toFixed(1)}km`).join("; ")}` : "";
}

export function summarize(results) {
  const failed = results.filter((r) => r.status !== 200 || r.fault);
  return { ok: failed.length === 0, failed, line: failed.map((r) => `${r.city} ${r.status}${r.reason ? ` ${r.reason}` : ""}`).join(", ") };
}

async function checkCity(city, spotId) {
  try {
    const res = await fetch(`${base}/api/itineraries/generate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-localley-check": "1", "user-agent": "localley-planner-city-check" },
      body: JSON.stringify({ city, ...DEFAULT_PLAN, ...(spotId && { spotId }) }),
      signal: AbortSignal.timeout(90_000),
    });
    const body = await res.json().catch(() => null);
    const reason = res.status === 200 ? "" : (typeof body?.error === "string" ? body.error : body?.error?.code) ?? "";
    if (res.status === 200 && spotId) {
      const fault = spotDayFault(body?.itinerary?.dailyPlans, spotId);
      if (fault) return { city, status: 200, reason: fault, fault: true };
    }
    return { city, status: res.status, reason };
  } catch (error) {
    return { city, status: 0, reason: error?.name ?? "fetch_error" };
  }
}

async function main() {
  const list = await fetch(`${base}/api/cities`, { headers: { "x-localley-check": "1" } }).then((r) => r.json());
  const cities = offeredCities(list.cities ?? [], plannerMinSpots());
  if (cities.length === 0) throw new Error("no planner cities from /api/cities");
  const results = [];
  for (const [i, city] of cities.entries()) {
    if (i > 0) await sleep(GAP_MS);
    results.push(await checkCity(city));
  }
  await sleep(GAP_MS);
  results.push({ ...(await checkCity(SPOT_CASE.city, SPOT_CASE.spotId)), city: SPOT_CASE.label });
  const { ok, failed, line } = summarize(results);
  console.log(JSON.stringify({ at: new Date().toISOString(), cities: cities.length, failed: failed.length, results }));
  if (!ok && push) {
    execFileSync(NOTIFY, [`Localley planner check: the free plan fails in ${failed.length} of ${results.length} checks: ${line}. Run: node scripts/planner-city-check.mjs`], { stdio: "inherit" });
  }
  process.exitCode = ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
