// Run from the repo root with CLOUDFLARE_API_TOKEN in the environment:
// TSX_TSCONFIG_PATH=scripts/tsconfig.matrix.json node --import tsx scripts/planner-matrix.ts > failures.tsv
// Exit 0 for full coverage, 1 for matrix failures, 2 for a read or calculation error.
import { readFileSync } from "node:fs";
import { d1Client } from "@/lib/app-data/d1-postgrest";
import { itinerarySpotPoolQuery } from "@/app/api/itineraries/generate/spot-pool";
import { ENABLED_CITIES, validateCityForItinerary } from "@/lib/cities";
import { shouldShowPublicSpot, applyPublicSpotVisibilityFilters } from "@/lib/spots/public-quality";
import {
  groundItineraryPool,
  fitItineraryPool,
  suggestCoverageFallback,
  type ItineraryGroundingPreferences as Prefs,
  type ItineraryGroundingSpot as Spot,
} from "@/lib/itineraries/grounded-generation";

import { generateCorridorItinerarySchema, generateItinerarySchema } from "@/lib/validations";
import { selectableSlugs, supportedCorridorNetwork } from "@/lib/trips/corridor-network";
import { buildCorridorRequest, corridorSelectionError, MAX_CORRIDOR_DAYS } from "@/lib/trips/wizard-corridor";
import {
  MultiCityTripRequestSchema,
  planCorridorTrip,
  PlannerValidationError,
} from "@/lib/trips/corridor-planner";
import { corridorLegsFromPlan } from "@/lib/itineraries/corridor-prompt";

function reader() {
  const config = readFileSync("wrangler.jsonc", "utf8");
  const account = config.match(/"account_id":\s*"([^"]+)"/)?.[1];
  const db = config.match(/"database_name":\s*"localley-app",\s*"database_id":\s*"([^"]+)"/)?.[1];
  if (!account || !db || !process.env.CLOUDFLARE_API_TOKEN) throw Error("Missing D1 configuration");
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${db}/query`;
  const cache = new Map<string, Promise<unknown>>();
  async function query(sql: string, params: unknown[]) {
    if (!/^SELECT .* FROM spots t /i.test(sql) || sql.includes(";")) throw Error("Expected spots SELECT");
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ sql, params }),
    });
    const data = await response.json();
    if (!data.success) throw Error(`D1 query failed (${response.status})`);
    return data.result[0];
  }
  const binding = {
    prepare: (sql: string) => ({
      bind: (...params: unknown[]) => ({
        all: () => {
          const key = JSON.stringify([sql, params]);
          if (!cache.has(key)) cache.set(key, query(sql, params));
          return cache.get(key);
        },
      }),
    }),
  };
  return d1Client(binding as unknown as Parameters<typeof d1Client>[0], {
    role: "service",
  }) as unknown as Parameters<typeof itinerarySpotPoolQuery>[0];
}

const labels = [
  ...readFileSync("components/itineraries/wizard/step-interests.tsx", "utf8").matchAll(
    /\{ id: "([^"]+)", emoji:/g,
  ),
].map((m) => m[1]);
if (labels.length !== 11) throw Error("Check wizard interests");
let seed = 1454;
const subsets = Array.from({ length: 3 }, () =>
  labels.filter(() => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed < 2 ** 31;
  }),
);
const mixes = [[], ...labels.map((label) => [label]), labels, ...subsets];
const paces = ["relaxed", "moderate", "active", "packed"] as const;
const defaults = { budget: "moderate", groupType: "solo" } as const;
const stats = { single: 0, multi: 0, invalid: 0, uncovered: 0 };
function record(city: string, p: Prefs, pin: string | undefined, status: number, multi = false) {
  stats[multi ? "multi" : "single"]++;
  if (status === 200) return;
  if (status === 400) stats.invalid++;
  else stats.uncovered++;
  console.log(
    [status, city, p.days, p.localnessLevel, p.pace, p.interests?.join("|") || "-", pin || "-"].join("\t"),
  );
}

function checker(pool: Spot[], pin?: string) {
  const cache = new Map<string, ReturnType<typeof groundItineraryPool>>();
  const results = new Map<string, boolean>();
  // Levels 1..3 all use the same score floor. The order optimizer can reuse the same leg across many routes.
  const keyOf = (p: Prefs) => JSON.stringify([p.days, Math.max(3, p.localnessLevel ?? 3), p.pace, p.interests]);
  const ground = (p: Prefs) => {
    const key = keyOf(p);
    if (!cache.has(key)) cache.set(key, groundItineraryPool(pool, p, pin));
    return cache.get(key)!;
  };
  return (p: Prefs, multi = false) => {
    const key = keyOf(p);
    if (!results.has(key)) {
      const { covered } = fitItineraryPool(pool, p, pin, ground);
      if (!covered && !multi) suggestCoverageFallback(p, (candidate) => ground(candidate).covered);
      results.set(key, covered);
    }
    return results.get(key)!;
  };
}

function routes() {
  const network = supportedCorridorNetwork();
  const result = new Map<string, string[]>();
  function visit(slugs: string[]) {
    const key = [...slugs].sort().join("/");
    if (result.has(key)) return;
    result.set(key, slugs);
    for (const next of selectableSlugs(network, slugs)) visit([...slugs, next]);
  }
  for (const slug of network.slugs) visit([slug]);
  return [...result.values()].filter((route) => route.length >= 2);
}

async function main() {
  const client = reader();
  const checks = new Map<string, ReturnType<typeof checker>>();
  console.log("status\tcity\tdays\tlocalness\tpace\tinterests\tpin");
  for (const { name, slug } of ENABLED_CITIES) {
    const load = async (id?: string) => {
      const { data, error } = await itinerarySpotPoolQuery(client, name, id);
      if (error) throw Error(`${name} query failed: ${error.code}`);
      return (data ?? []).filter(shouldShowPublicSpot) as Spot[];
    };
    const pool = await load();
    const low = await applyPublicSpotVisibilityFilters(
      client.from("spots").select("*").eq("city", name).gte("localley_score", 3),
    )
      .order("localley_score", { ascending: true })
      .limit(30);
    if (low.error) throw Error("Pin query failed");
    const pins = new Set<string | undefined>([
      undefined,
      pool[0]?.id,
      low.data?.find(shouldShowPublicSpot)?.id ?? pool.at(-1)?.id,
    ]);
    for (const pin of pins) {
      const check = checker(pin ? await load(pin) : pool, pin);
      if (!pin && supportedCorridorNetwork().slugs.includes(slug)) checks.set(slug, check);
      for (let days = 1; days <= 14; days++)
        for (const pace of paces)
          for (const interests of mixes) {
            for (let localnessLevel = 1; localnessLevel <= 5; localnessLevel++) {
              const prefs = { days, pace, interests, localnessLevel };
              const parsed = generateItinerarySchema.safeParse({ ...defaults, ...prefs, city: name, spotId: pin });
              const valid = parsed.success && validateCityForItinerary(parsed.data.city).valid;
              record(slug, prefs, pin, !valid ? 400 : check(parsed.data) ? 200 : 422);
            }
          }
      console.error(slug, pool.length, pin || "-", stats.single, stats.invalid, stats.uncovered);
    }
  }
  for (const slugs of routes())
    for (let days = 3; days <= MAX_CORRIDOR_DAYS; days++) {
      if (corridorSelectionError(slugs.length, days)) continue;
      const corridor = { totalDays: days, destinations: slugs.map((destinationSlug) => ({ destinationSlug })) };
      for (const pace of paces)
        for (const interests of mixes)
          for (let localnessLevel = 1; localnessLevel <= 5; localnessLevel++) {
            const prefs = { pace, interests, localnessLevel };
            const report = (status: number) =>
              record(slugs.join("/"), { ...prefs, days }, undefined, status, true);
            if (!generateCorridorItinerarySchema.safeParse({ ...defaults, ...prefs, corridor }).success) {
              report(400);
              continue;
            }
            const request = MultiCityTripRequestSchema.safeParse(
              buildCorridorRequest({
                ...defaults,
                pace,
                interests,
                destinationSlugs: slugs,
                totalDays: days,
              }),
            );
            if (!request.success) {
              report(400);
              continue;
            }
            try {
              const legs = corridorLegsFromPlan(planCorridorTrip(request.data), {});
              if (legs.some((leg) => !validateCityForItinerary(leg.slug).valid)) {
                report(400);
                continue;
              }
              report(
                legs.every((leg) => checks.get(leg.slug)!({ ...prefs, days: leg.dayIndexes.length }, true))
                  ? 200
                  : 422,
              );
            } catch (error) {
              if (!(error instanceof PlannerValidationError)) throw error;
              report(422);
            }
          }
    }
  console.error(JSON.stringify(stats));
  if (stats.invalid || stats.uncovered) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
