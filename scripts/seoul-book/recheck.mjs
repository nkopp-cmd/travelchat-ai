#!/usr/bin/env node
// Seoul booking checker, weekly recheck (localley-seoul-book.md B10). Runs on the agent host from cron.
//   recheck.mjs check [--limit 13] [--slugs a,b]   oldest records again
//   recheck.mjs add "Name; Name"                   research new restaurants (e.g. from checker misses)
//   --local: write lib/seoul-book/venues.json in this checkout only, no PR. --dry-run: print, write nothing.
// Default: fresh worktree from origin/main -> ChatGPT subscription (`codex --search exec`) -> rules in recheck-lib.mjs ->
// tests -> READY PR (autopilot merges, release lane deploys) -> Telegram text (PRIME RULE 4).
// Exit codes: 0 done, 1 failed (Telegram alert), 2 nothing to publish.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bannedPhrases } from "../../lib/spots/guide.ts";
import { ADD_SCHEMA, RECHECK_SCHEMA, acceptNew, addPrompt, host, pickOldest, recheck, recheckPrompt, reportText } from "./recheck-lib.mjs";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = "/home/dev/projects/CyberLink";
const FILE = "lib/seoul-book/venues.json";
const TESTS = ["__tests__/lib/seoul-book.test.ts"];
const BATCH = 5;
// These sites refuse automated requests (403/429, 2026-12-23): we do not ask them again.
const NO_FETCH = /(^|\.)(catchtable\.(net|co\.kr)|haniseoul\.com|diningcode\.com)$/;

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const today = new Date().toISOString().slice(0, 10);

function sh(cmd, argv, cwd, input) {
  const r = spawnSync(cmd, argv, { cwd, input, encoding: "utf8", timeout: 900_000, maxBuffer: 16 << 20 });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.slice(0, 3).join(" ")}: ${(r.stderr || r.stdout || "").trim().slice(-400)}`);
  return r.stdout.trim();
}
const notify = (level, title, text) => spawnSync(`${ROOT}/shared/scripts/notify.sh`, ["--area", "Localley", "--level", level, "--title", title],
  { input: text.slice(0, 3800), encoding: "utf8", timeout: 120_000 }).status === 0;

/** Web search on the ChatGPT plan. The child gets PATH and HOME only: no key of this host reaches a prompt with web text. */
function codex(schema, prompt) {
  const dir = mkdtempSync(path.join(tmpdir(), "seoul-book-"));
  try {
    writeFileSync(path.join(dir, "schema.json"), JSON.stringify(schema));
    const out = path.join(dir, "out.json");
    const r = spawnSync("codex", ["--search", "exec", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "-C", dir,
      "--output-schema", path.join(dir, "schema.json"), "-o", out, "-"],
    { input: prompt, encoding: "utf8", timeout: 1_200_000, maxBuffer: 64 << 20, env: { PATH: process.env.PATH, HOME: process.env.HOME } });
    if (r.status !== 0) throw new Error(`codex: ${(r.stderr || "").trim().slice(-300)}`);
    return JSON.parse(readFileSync(out, "utf8")).venues;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Urls that answer 404/410. Any other answer proves nothing and changes nothing. */
async function deadUrls(urls) {
  const dead = new Set();
  for (const url of new Set(urls)) {
    if (!url?.startsWith("https://") || NO_FETCH.test(host(url))) continue;
    try {
      const r = await fetch(url, { headers: { "user-agent": "LocalleyBookingCheck/1.0" }, signal: AbortSignal.timeout(15_000) });
      if (r.status === 404 || r.status === 410) dead.add(url);
      await r.body?.cancel();
    } catch { /* unreachable is not dead */ }
  }
  return dead;
}

async function run(mode, tree) {
  const file = path.join(tree, FILE);
  const { venues } = JSON.parse(readFileSync(file, "utf8"));
  const options = { today, textProblems: (t) => bannedPhrases(t.toLowerCase()) };
  let out;
  if (mode === "add") {
    const names = (args[1] ?? "").split(";").map((s) => s.trim()).filter(Boolean);
    if (!names.length) throw new Error('usage: recheck.mjs add "Name; Name"');
    const raw = codex(ADD_SCHEMA, addPrompt(names, today));
    const dead = await deadUrls(raw.flatMap((r) => [r.bookingUrl, ...r.evidence.map((e) => e.url)]));
    const next = [...venues];
    const lines = [];
    for (const r of raw) {
      const { venue, reason } = acceptNew(r, next, { ...options, dead });
      if (venue) { next.push(venue); lines.push(`- Added ${venue.nameEn} (${venue.nameKo}): ${venue.bookingMethod}`); }
      else lines.push(`- Not added ${r.nameEn}: ${reason}`);
      if (flag("--dry-run") || flag("--local")) console.log(JSON.stringify(r, null, 1));
    }
    out = { venues: next, changed: next.length > venues.length, text: `${lines.join("\n") || "No restaurant could be proven."}\n${next.filter((v) => !v.hidden).length} restaurants on the site.` };
  } else {
    const slugs = value("--slugs", "").split(",").filter(Boolean);
    const picked = slugs.length ? venues.filter((v) => slugs.includes(v.slug)) : pickOldest(venues, Number(value("--limit", "13")));
    const results = [];
    for (let i = 0; i < picked.length; i += BATCH) results.push(...codex(RECHECK_SCHEMA, recheckPrompt(picked.slice(i, i + BATCH), today)));
    const dead = await deadUrls([...picked.flatMap((v) => v.sourceUrls), ...results.flatMap((r) => [...r.evidence, ...r.changes].map((e) => e.url))]);
    const result = recheck(venues, picked, results, { ...options, dead });
    out = { venues: result.venues, changed: JSON.stringify(result.venues) !== JSON.stringify(venues),
      text: reportText({ ...result, left: result.venues.filter((v) => !v.hidden).length }) };
  }
  console.log(out.text);
  if (out.changed && !flag("--dry-run")) writeFileSync(file, `${JSON.stringify({ venues: out.venues }, null, 1)}\n`);
  return out;
}

async function publish(mode) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const branch = `content/seoul-book-${mode}-${stamp}`;
  const tree = `${ROOT}/claude-work/worktrees/localley-seoul-book-${stamp}`;
  const modules = `${tree}/node_modules`;
  let pushed = false;
  sh("git", ["fetch", "-q", "origin", "main"], app);
  sh("git", ["worktree", "add", "-q", "-b", branch, tree, "origin/main"], app);
  try {
    const { changed, text } = await run(mode, tree);
    if (!changed) return 2;
    symlinkSync(`${app}/node_modules`, modules);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/SUPABASE|DATA_BACKEND/.test(k)));
    const tests = spawnSync("npx", ["vitest", "run", ...TESTS], { cwd: tree, env, encoding: "utf8", timeout: 900_000 });
    if (tests.status !== 0) throw new Error(`tests failed: ${(tests.stdout || "").trim().slice(-400)}`);
    rmSync(modules);
    const title = `[builder] seoul book: ${mode === "add" ? "new restaurants" : "weekly recheck"} ${today}`;
    sh("git", ["commit", "-q", "-F", "-", "--", FILE], tree, `${title}\n\n${text}\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>\n`);
    sh("git", ["push", "-q", "-u", "origin", branch], tree);
    pushed = true;
    const pr = sh("gh", ["pr", "create", "--title", title, "--body",
      `${text}\n\nMade by \`scripts/seoul-book/recheck.mjs ${mode}\` (B10).\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`], tree);
    notify("info", "Seoul booking checker", `${text}\nThis goes live automatically. Reply "no seoul book" to stop it.\n${pr}`);
    return 0;
  } finally {
    if (existsSync(modules)) rmSync(modules);
    spawnSync("git", ["worktree", "remove", "--force", tree], { cwd: app });
    if (!pushed) spawnSync("git", ["branch", "-D", branch], { cwd: app });
  }
}

const mode = args[0];
if (!["check", "add"].includes(mode)) { console.log('usage: recheck.mjs check [--limit N] [--slugs a,b] | add "Name; Name" [--local] [--dry-run]'); process.exitCode = 2; }
else {
  try {
    process.exitCode = flag("--local") || flag("--dry-run") ? ((await run(mode, app)).changed ? 0 : 2) : await publish(mode);
  } catch (error) {
    console.error(error.message);
    if (!flag("--local") && !flag("--dry-run")) notify("warn", "Seoul booking recheck failed", error.message);
    process.exitCode = 1;
  }
}
