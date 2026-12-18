#!/usr/bin/env node
// Backfill the local name and all source URLs on spots the candidate promoter already published.
// Before 2026-12-18 the promoter wrote name = { en } and one source URL; it now keeps both (spotName, sourceUrls).
//
//   node scripts/backfill-local-names.mjs [seed-dir ...] [--apply] [--city <slug>]
//
// Seed dirs (seed-candidates.mjs input JSON, file name = city slug) restore name_local and why for seed rows whose
// discovery_query predates the JSON form; later dirs win. Only ADDS a name key that is missing and source URLs that
// are missing: English names, copy and existing keys stay. Each change also updates legacy_spot_source.payload and
// journals the spot (same as the promoter). Rollback: ~/.local/state/localley/local-name-backfill.jsonl holds the
// old name and source_urls per spot.
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { seedQuery, seedSlug } from "./beauty/seed-candidates.mjs";
import { parseCities, sourceUrls, spotName } from "./promote-candidates.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
const LOG = join(homedir(), ".local/state/localley/local-name-backfill.jsonl");

const parse = (v, fallback) => { try { return JSON.parse(v); } catch { return fallback; } };

/** The new name/source_urls for one spot, or null when nothing is missing. Pure (tested). */
export function backfillChange({ candidate, spot, city, seedItem = null }) {
  const c = seedItem && !parse(candidate.discovery_query, null)
    ? { ...candidate, discovery_query: seedQuery({ name_local: String(seedItem.name_local ?? "").trim(), why: String(seedItem.why ?? "").trim() }, true) }
    : candidate;
  const oldName = parse(spot.name, {}) ?? {};
  if (typeof oldName.en !== "string" || !oldName.en) return null;
  const wanted = spotName(c, city, oldName.en);
  const name = { ...oldName };
  for (const [key, value] of Object.entries(wanted)) if (key !== "en" && !name[key]) name[key] = value;
  const oldSources = parse(spot.source_urls, []) ?? [];
  const sources = [...new Set([...(Array.isArray(oldSources) ? oldSources : []), ...sourceUrls(c)])].slice(0, 4);
  const nameChanged = Object.keys(name).length !== Object.keys(oldName).length;
  const sourcesChanged = sources.length !== oldSources.length;
  if (!nameChanged && !sourcesChanged) return null;
  return { name, sources, oldName, oldSources, discoveryQuery: c.discovery_query !== candidate.discovery_query ? c.discovery_query : null };
}

async function d1(sql, params = []) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${APP_DB}/query`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(`D1 query failed (${response.status})`);
  return data.result[0].results;
}

function seedItems(dirs) {
  const map = new Map();
  for (const dir of dirs) for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const slug = basename(file, ".json");
    for (const item of parse(readFileSync(join(dir, file), "utf8"), []) ?? []) map.set(`seed:${slug}/${seedSlug(item.name)}`, item);
  }
  return map;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const cityArg = args.includes("--city") ? args[args.indexOf("--city") + 1] : null;
  const dirs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--city");
  const cities = parseCities(readFileSync(join(ROOT, "lib/cities.ts"), "utf8"));
  const seeds = seedItems(dirs);
  const rows = await d1(`SELECT c.id, c.city_slug, c.place_id, c.name, c.maps_url, c.categories, c.discovery_query, c.imported_spot_id,
      s.name AS spot_name, s.source_urls FROM apify_spot_candidates c JOIN spots s ON s.id = c.imported_spot_id
      WHERE c.status = 'imported' ${cityArg ? "AND c.city_slug = ?" : ""}`, cityArg ? [cityArg] : []);
  const tally = { checked: rows.length, names: 0, sources: 0, updated: 0 };
  if (apply) mkdirSync(dirname(LOG), { recursive: true });
  for (const r of rows) {
    const city = cities[r.city_slug];
    if (!city) continue;
    const change = backfillChange({ candidate: r, spot: { name: r.spot_name, source_urls: r.source_urls }, city, seedItem: seeds.get(r.place_id) ?? null });
    if (!change) continue;
    const addedKeys = Object.keys(change.name).filter((k) => !(k in change.oldName));
    if (addedKeys.length) tally.names++;
    if (change.sources.length !== change.oldSources.length) tally.sources++;
    console.log(`${apply ? "update" : "would update"}: ${r.city_slug} | ${change.name.en} | +${addedKeys.map((k) => `${k}=${change.name[k]}`).join(", ") || "-"} | sources ${change.oldSources.length}->${change.sources.length}`);
    if (!apply) continue;
    appendFileSync(LOG, `${JSON.stringify({ spotId: r.imported_spot_id, oldName: change.oldName, oldSources: change.oldSources, at: new Date().toISOString() })}\n`);
    const json = (v) => JSON.stringify(v);
    await d1("UPDATE spots SET name = ?, source_urls = ? WHERE id = ?", [json(change.name), json(change.sources), r.imported_spot_id]);
    await d1("UPDATE legacy_spot_source SET payload = json_set(payload, '$.name', json(?)) WHERE spotId = ? AND json_valid(payload)", [json(change.name), r.imported_spot_id]);
    await d1("INSERT INTO _journal (table_name, op, pk) VALUES ('spots', 'upsert', json_object('id', ?))", [r.imported_spot_id]);
    if (change.discoveryQuery) await d1("UPDATE apify_spot_candidates SET discovery_query = ? WHERE id = ?", [change.discoveryQuery, r.id]);
    tally.updated++;
  }
  console.log(`${new Date().toISOString()} local-name backfill${apply ? "" : " (dry run)"}: ${JSON.stringify(tally)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(`local-name backfill failed: ${e.message}`); process.exitCode = 1; });
}
