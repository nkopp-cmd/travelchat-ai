// Push SD2: refresh lib/seo/spot-search-demand.json from Google Search Console (read-only, $0).
// A spot page with a guide and Google demand stays indexable without an own photo (SD1, lib/seo/spot-indexable.ts).
// Key: ~/secrets/gsc-service-account.json (read-only webmasters scope; never printed).
//   node scripts/seo/spot-search-demand.mjs [--write]     (without --write: print the change only)
// Cron (agent host): weekly via scripts/seo/spot-search-demand-cron.sh, which opens a PR when the list changes.
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PROPERTY, serviceAccountJwt } from "./index-status-lib.mjs";
import { demandWindow, nextDemandIds, nextDemandSince, spotImpressions } from "./spot-search-demand-lib.mjs";

const KEY_FILE = join(homedir(), "secrets/gsc-service-account.json");
const LIST_FILE = new URL("../../lib/seo/spot-search-demand.json", import.meta.url);
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

async function accessToken() {
  const key = JSON.parse(readFileSync(KEY_FILE, "utf8"));
  const res = await fetch(key.token_uri, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: serviceAccountJwt(key, SCOPE) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`token HTTP ${res.status}`);
  return body.access_token;
}

async function pageRows(token, window) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(PROPERTY)}/searchAnalytics/query`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...window, dimensions: ["page"], rowLimit: 5000,
      dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "contains", expression: "/spots/" }] }],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`searchAnalytics HTTP ${res.status}`);
  return body.rows ?? [];
}

const current = JSON.parse(readFileSync(LIST_FILE, "utf8"));
const window = demandWindow();
const rows = await pageRows(await accessToken(), window);
// An empty answer (GSC outage) must never empty the list.
if (!rows.length) { console.error("GSC returned no spot rows; list unchanged"); process.exit(2); }
const ids = nextDemandIds(current.ids, spotImpressions(rows), current.minImpressions);
const before = new Set(current.ids);
const added = ids.filter((id) => !before.has(id));
const removed = current.ids.filter((id) => !ids.includes(id));
console.log(JSON.stringify({ window, ids: ids.length, added, removed }));
if (process.argv.includes("--write") && (added.length || removed.length)) {
  const runDate = `${new Date().toISOString().slice(0, 10)}T00:00:00+00:00`;
  const since = nextDemandSince(current.since, ids, runDate);
  writeFileSync(LIST_FILE, `${JSON.stringify({ ...current, window: `${window.startDate}..${window.endDate}`, ids, since }, null, 2)}\n`);
}
