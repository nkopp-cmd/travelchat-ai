#!/usr/bin/env node
// Production release for the Gravity release lane (.gravity/release.json; shared/plans/gravity-autorelease.md).
// Stages (argv, no shell):
//   build    -> `npm run cf:build` with only the public NEXT_PUBLIC_* values (from the lane), under run-heavy
//   deploy   -> record the live version, upload with BUILD_SHA, refuse unless the new version's bindings equal
//               config/production-bindings.json, deploy the cache front, promote the app to 100 %, confirm
//   rollback -> promote the version recorded by `deploy` again
// The release commit comes from GRAVITY_RELEASE_SHA (set by the lane) or --sha <sha>.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { archiveRelease, carryPrevious, forgetAfter, listFiles } from "./keep-static.mjs";
import { busyReason, runKeepingStderr } from "./busy-reason.mjs";
import { uploadFailure, uploadWithRetry } from "./upload-retry.mjs";
import { promoteWithRetry } from "./promote-retry.mjs";
import { readWithRetry } from "./cf-read.mjs";
import { runIndexNow } from "../indexnow-changed.mjs";
import { warmUp } from "./warm-up.mjs";
import { waitForLiveSha } from "./live-sha.mjs";

const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const SCRIPT = "localley-next";
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts`;
const CACHE_FRONT = "localley-cache-front";
const RUN_HEAVY = "/home/dev/projects/CyberLink/shared/scripts/run-heavy.sh";
const STATE = path.resolve(".release");
const ASSETS = path.resolve(".open-next/assets");
const VERSION_ASSET = path.join(ASSETS, "api/version");
const STATIC = path.join(ASSETS, "_next/static");
const OWN_STATIC = path.join(STATE, "static-own");
const PROBE = path.join(STATE, "carried-probe.txt");
const CARRIED = path.join(STATE, "carried-versions.json");
const SITE = "https://www.localley.io";

const stage = process.argv[2];
const shaFlag = process.argv.indexOf("--sha");
const sha = (shaFlag > 0 ? process.argv[shaFlag + 1] : process.env.GRAVITY_RELEASE_SHA) ?? "";

function fail(message, exitCode = 1) {
  console.error(`[release] ${message}`);
  process.exit(exitCode);
}

// The /_next/static files of the releases of the last two days (keep-static.mjs). Release checkouts are removed after each run, so the
// archive lives in the repository's shared git dir (one per host repo, never committed).
function keepDir() {
  if (process.env.LOCALLEY_KEEP_STATIC_DIR) return path.resolve(process.env.LOCALLEY_KEEP_STATIC_DIR);
  const git = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  return git.status === 0 ? path.join(git.stdout.trim(), "localley-release-static") : null;
}

function run(argv, { env = process.env, capture = false } = {}) {
  const result = spawnSync(argv[0], argv.slice(1), { env, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit", maxBuffer: 64 * 1024 * 1024 });
  if (capture) process.stdout.write(result.stdout ?? "");
  return result;
}

async function cloudflare(pathname, script = SCRIPT) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) fail("CLOUDFLARE_API_TOKEN missing");
  try {
    return await readWithRetry(async () => {
      const response = await fetch(`${API}/${script}${pathname}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const body = await response.json().catch(() => ({}));
      return response.ok ? body : { success: false, status: response.status, errors: body?.errors };
    }, { label: pathname });
  } catch (error) {
    fail(`Cloudflare read failed: ${pathname}: ${error?.message ?? error}`);
  }
}

const activeVersions = async () => (await cloudflare("/deployments")).deployments[0].versions;

async function checkBindings(id, script = SCRIPT) {
  const manifest = JSON.parse(readFileSync("config/production-bindings.json", "utf8"));
  const expected = (script === CACHE_FRONT ? manifest.cacheFrontBindings : manifest.bindings).map((b) => `${b.name}:${b.type}`).sort();
  const actual = (await cloudflare(`/versions/${id}`, script)).resources.bindings.map((b) => `${b.name}:${b.type}`).sort();
  const missing = expected.filter((b) => !actual.includes(b));
  const extra = actual.filter((b) => !expected.includes(b));
  if (missing.length || extra.length) fail(`${script} bindings differ for ${id}. missing=${missing.join(",")} extra=${extra.join(",")}`);
}

// pageVersions: earlier app versions whose page copies the front may still serve, because this release carries their files.
async function deployCacheFront(originVersion, pageVersions = []) {
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
  const result = await uploadWithRetry(() => run([
    "node", "node_modules/wrangler/bin/wrangler.js", "deploy", "--config", "cloudflare/opennext/cache-front.wrangler.jsonc",
    "--var", `ORIGIN_VERSION:${originVersion}`, "--var", `PAGE_VERSIONS:${pageVersions.join(",") || "none"}`,
  ], { env, capture: true }));
  if (result.status !== 0) fail(`cache front deploy failed (exit ${result.status}): ${uploadFailure(result)}`);
  const id = /(?:Current Version ID|Worker Version ID):\s*([0-9a-f-]{36})/.exec(result.stdout ?? "")?.[1];
  if (!id) fail("cache front deploy did not report a version id");
  await checkBindings(id, CACHE_FRONT);
  console.log(`[release] cache front ${id} uses origin version ${originVersion}, page copies of ${pageVersions.length} earlier releases`);
}

// The spot room Durable Object lives in its own Worker (a DO class migration cannot ship through `versions upload`).
// Deploy it first: the app version's SPOT_ROOM binding needs the class to exist. It is idempotent (tag v1 applies once).
async function deploySpotRoom() {
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
  const result = await uploadWithRetry(() => run([
    "node", "node_modules/wrangler/bin/wrangler.js", "deploy", "--config", "cloudflare/spot-room/wrangler.jsonc",
  ], { env, capture: true }));
  if (result.status !== 0) fail(`spot room deploy failed (exit ${result.status}): ${uploadFailure(result)}`);
  console.log("[release] spot room Worker deployed");
}

if (!/^[0-9a-f]{40}$/.test(sha)) fail("release sha missing or invalid");
const versionJson = JSON.stringify({ sha });

// Public build-time values (inlined into the browser bundle). The lane passes them from
// ~/secrets/keys.env (names in shared/config/gravity-releases.json); none are committed.
const PUBLIC_BUILD_ENV = [
  "NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY",
  "NEXT_PUBLIC_KAKAO_MAPS_APP_KEY", "NEXT_PUBLIC_KAKAO_REST_API_KEY", "NEXT_PUBLIC_MAPBOX_TOKEN",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SOCIAL_SPOT_SUBMISSIONS_ENABLED",
];

if (stage === "build") {
  const missing = PUBLIC_BUILD_ENV.filter((name) => !process.env[name]);
  if (missing.length) fail(`public build values missing: ${missing.join(", ")}`);
  // Only the public values and the basics reach the build; never the Cloudflare token.
  // run-heavy.sh starts a systemd user scope, which needs the user bus.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG ?? "C.UTF-8", CI: "1",
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}`,
    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? `unix:path=/run/user/${process.getuid()}/bus`,
    ...Object.fromEntries(PUBLIC_BUILD_ENV.map((name) => [name, process.env[name]])), BUILD_SHA: sha, NEXT_TELEMETRY_DISABLED: "1" };
  // The lane kills a step after timeoutSeconds (1800 s, .gravity/release.json). run-heavy queues up to
  // HEAVY_LOCK_WAIT_SECONDS per attempt, so without a total cap the slot wait ate 20 min and the build was killed
  // mid-way (0a9eb68, 2026-12-21). Cap the total wait so the build itself always keeps >= 16 min.
  const slotWaitMs = Number(process.env.RELEASE_SLOT_WAIT_SECONDS ?? 840) * 1000;
  const waitStart = Date.now();
  for (let attempt = 1; ; attempt++) {
    const leftSeconds = Math.floor((slotWaitMs - (Date.now() - waitStart)) / 1000);
    env.HEAVY_LOCK_WAIT_SECONDS = String(Math.max(0, leftSeconds));
    const result = await runKeepingStderr(existsSync(RUN_HEAVY) ? [RUN_HEAVY, "npm", "run", "cf:build"] : ["npm", "run", "cf:build"], { env });
    if (result.status === 0) {
      // The public probe travels with the Worker version and does not have to start an isolate.
      mkdirSync(path.dirname(VERSION_ASSET), { recursive: true });
      writeFileSync(VERSION_ASSET, versionJson);
      // Keep this build's own chunks for the archive (written after a confirmed promote), then add the live release's.
      try {
        rmSync(OWN_STATIC, { recursive: true, force: true });
        rmSync(PROBE, { force: true });
        rmSync(CARRIED, { force: true });
        mkdirSync(STATE, { recursive: true });
        cpSync(STATIC, OWN_STATIC, { recursive: true });
        const archive = keepDir();
        const carried = archive ? carryPrevious(archive, STATIC, { assetFiles: listFiles(ASSETS).length }) : { added: 0, skipped: "no-git-dir", versions: [] };
        console.log(`[release] previous chunks carried: ${carried.added}${carried.skipped ? ` (${carried.skipped})` : ""}`);
        if (carried.probe) writeFileSync(PROBE, carried.probe);
        writeFileSync(CARRIED, JSON.stringify(carried.versions));
      } catch (error) {
        console.warn(`[release] previous chunks not carried: ${error.message}`);
      }
      process.exit(0);
    }
    if (result.status !== 75) fail(`build failed (exit ${result.status})`);
    const waited = Math.round((Date.now() - waitStart) / 1000);
    if (Date.now() - waitStart + 30_000 >= slotWaitMs) fail(`host capacity unavailable: ${busyReason(result.stderr)}; gave up after ${waited} s, ${attempt} attempts (run-heavy 75)`, 75);
    console.log(`[release] run-heavy 75 after ${waited} s (${busyReason(result.stderr)}), retry ${attempt} in 30 s`);
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

if (stage === "deploy") {
  if (!existsSync(VERSION_ASSET) || readFileSync(VERSION_ASSET, "utf8") !== versionJson) {
    fail("version asset does not match release sha. Run the build stage for this commit first");
  }
  mkdirSync(STATE, { recursive: true });
  const before = await activeVersions();
  if (before.length !== 1 || before[0].percentage !== 100) fail("production is not on one version at 100 %; refusing");
  writeFileSync(path.join(STATE, "previous.json"), JSON.stringify(before[0]));
  await deploySpotRoom();

  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
  const upload = await uploadWithRetry(() => run(["node", "node_modules/@opennextjs/cloudflare/dist/cli/index.js", "upload", "--env", "production",
    // No --keep-vars: wrangler.jsonc env.production.vars is the only source of plain vars, so a var removed there
    // (SUPABASE_READ_ONLY, Supabase exit 8b) leaves the Worker too. Secrets are inherited by every upload.
    // OpenNext runs wrangler through a shell: a space in an argument splits it ("release e2759d8" -> entry point "e2759d8").
    "--var", `BUILD_SHA:${sha}`, "--message", `release-${sha.slice(0, 7)}`], { env, capture: true }));
  if (upload.status !== 0) fail(`upload failed (exit ${upload.status}): ${uploadFailure(upload)}`);
  const id = /Worker Version ID:\s*([0-9a-f-]{36})/.exec(upload.stdout ?? "")?.[1];
  if (!id) fail("upload did not report a version id");

  await checkBindings(id);
  // Point the front at the incoming version before promotion. Until that version writes to
  // its cache keys, the front misses and forwards to the currently live app.
  await deployCacheFront(id, existsSync(CARRIED) ? JSON.parse(readFileSync(CARRIED, "utf8")) : []);

  // capture: the retry reads wrangler's error code; stderr is echoed so the lane log keeps it.
  const promote = await promoteWithRetry(() => {
    const result = run(["node", "node_modules/wrangler/bin/wrangler.js", "versions", "deploy", `${id}@100%`, "--env", "production", "--yes",
      "--message", `release ${sha.slice(0, 7)}`], { env, capture: true });
    process.stderr.write(result.stderr ?? "");
    return result;
  });
  if (promote.status !== 0) fail(`promote failed (exit ${promote.status})`);
  // The deployments API can return the previous deployment for a few seconds after a successful promote
  // (6be284d: wrangler SUCCESS, read stale, release marked failed while live). Re-read before failing.
  const promoted = (versions) => versions.length === 1 && versions[0].version_id === id && versions[0].percentage === 100;
  let after = await activeVersions();
  for (let attempt = 2; attempt <= 6 && !promoted(after); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    after = await activeVersions();
  }
  if (!promoted(after)) fail(`promote not confirmed for ${id} after 6 reads (active: ${after.map((v) => `${v.version_id}@${v.percentage}`).join(",")})`);
  console.log(`[release] live ${sha.slice(0, 7)} = Worker ${id} (previous ${before[0].version_id})`);
  // Skew proof: a file only the previous release had must still load from the live site (warning only; the release
  // itself is fine without it). Promotion reaches all edges within seconds, so allow three tries.
  if (existsSync(PROBE)) {
    const url = `${SITE}/_next/static/${readFileSync(PROBE, "utf8").trim()}`;
    let status = 0;
    for (let attempt = 1; attempt <= 3 && status !== 200; attempt++) {
      if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, 5_000));
      status = (await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000) }).catch(() => null))?.status ?? 0;
    }
    (status === 200 ? console.log : console.warn)(`[release] previous-release chunk ${url} -> ${status}`);
  }
  const archive = keepDir();
  if (archive && existsSync(OWN_STATIC)) {
    try { archiveRelease(OWN_STATIC, archive, id); } catch (error) { console.warn(`[release] chunk archive not updated: ${error.message}`); }
  }
  // The deployments API can confirm the promote before every edge serves it (7a3496d: smoke saw the old sha and
  // rolled back a good release). Wait for the new sha on the public site first; warning only.
  const liveSha = await waitForLiveSha(`${SITE}/api/version`, sha);
  (liveSha.live ? console.log : console.warn)(`[release] live sha ${JSON.stringify(liveSha)}`);
  // Warm the new version's isolates before the lane's smoke + perf check (cold start 1-1.6 s; b0c5c51). Warning only.
  const warm = await warmUp([`${SITE}/_localley/runtime-version`], { expectedSha: sha });
  (warm.warm ? console.log : console.warn)(`[release] warm-up ${JSON.stringify(warm)}`);
  // Push BF4: tell IndexNow about new / changed sitemap URLs (max 1 POST). Warning only, 60 s cap: never fails a release.
  const indexnow = await Promise.race([runIndexNow(),
    new Promise((resolve) => setTimeout(() => resolve({ error: "timeout after 60 s" }), 60_000).unref())]);
  console.log(`[release] indexnow ${JSON.stringify(indexnow)}`);
  process.exit(0);
}

if (stage === "rollback") {
  const file = path.join(STATE, "previous.json");
  if (!existsSync(file)) fail("no recorded previous version; nothing to roll back");
  const previous = JSON.parse(readFileSync(file, "utf8"));
  await deployCacheFront(previous.version_id);
  const result = run(["node", "node_modules/wrangler/bin/wrangler.js", "versions", "deploy", `${previous.version_id}@100%`, "--env", "production", "--yes",
    "--message", `rollback from ${sha.slice(0, 7)}`], { env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT } });
  if (result.status !== 0) fail(`rollback failed (exit ${result.status})`);
  const archive = keepDir();
  if (archive) {
    try { forgetAfter(archive, previous.version_id); } catch (error) { console.warn(`[release] chunk archive not updated: ${error.message}`); }
  }
  console.log(`[release] rolled back to ${previous.version_id}`);
  process.exit(0);
}

fail(`unknown stage "${stage}" (build | deploy | rollback)`);
