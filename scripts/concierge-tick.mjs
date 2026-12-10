#!/usr/bin/env node
// CN1 host tick (cron every 15 min, hybrid rule: no Worker cron or alarm).
// 1. New paid concierge requests -> one Telegram line each to Nils (notify.sh), then notified_at is set.
// 2. POST /api/concierge/sweep -> the Worker refunds rows that the published 48 h rule makes due (max 10 per call).
// Bounded: at most 20 notifications and one sweep call per run; a failed send leaves notified_at NULL for the next run.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
const ORIGIN = process.env.CONCIERGE_ORIGIN ?? "https://www.localley.io";
const NOTIFY = "/home/dev/projects/CyberLink/shared/scripts/notify.sh";
const dryRun = process.argv.includes("--dry-run");

function token() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  const line = readFileSync(join(homedir(), "secrets/keys.env"), "utf8").split("\n").find((l) => l.startsWith("CLOUDFLARE_API_TOKEN="));
  if (!line) throw new Error("CLOUDFLARE_API_TOKEN missing");
  return line.slice("CLOUDFLARE_API_TOKEN=".length).trim().replace(/^["']|["']$/g, "");
}

async function d1(sql, params, auth) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${APP_DB}/query`, {
    method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify({ sql, params }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(`D1 HTTP ${response.status}`);
  return body.result?.[0]?.results ?? [];
}

/** One short line for Nils. Customer email stays out of Telegram; /admin/concierge shows it. */
export function noticeLine(row) {
  const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
  return `Localley concierge: USD 15 paid. ${clean(row.venue, 80)}, ${clean(row.visit_date, 10)} ${clean(row.time_window, 40)}, `
    + `${Number(row.party_size)} people. Confirm or refund within 48 h: ${ORIGIN}/admin/concierge`;
}

/** Number of failed refunds in a sweep response; 0 when the body is not the sweep JSON. */
export function sweepFailures(status, body) {
  if (status !== 200) return 0;
  try { const n = JSON.parse(body).failed; return Number.isInteger(n) && n > 0 ? n : 0; } catch { return 0; }
}

async function main() {
  const auth = token();
  const fresh = await d1("SELECT id, venue, visit_date, time_window, party_size FROM reservation_requests "
    + "WHERE status = 'paid' AND notified_at IS NULL ORDER BY paid_at LIMIT 20", [], auth);
  let sent = 0;
  for (const row of fresh) {
    if (dryRun) { console.log(noticeLine(row)); continue; }
    try { execFileSync(NOTIFY, [noticeLine(row)], { stdio: "ignore", timeout: 60_000 }); } catch { console.error(`notify failed ${row.id}`); continue; }
    await d1("UPDATE reservation_requests SET notified_at = ? WHERE id = ? AND notified_at IS NULL", [Math.floor(Date.now() / 1000), row.id], auth);
    sent++;
  }
  let sweep = "skipped (dry run)";
  if (!dryRun) {
    const response = await fetch(`${ORIGIN}/api/concierge/sweep`, { method: "POST", headers: { "user-agent": "localley-concierge-tick" } });
    const body = (await response.text()).slice(0, 200);
    sweep = `${response.status} ${body}`;
    const failed = sweepFailures(response.status, body);
    if (failed > 0) {
      try { execFileSync(NOTIFY, [`Localley concierge: ${failed} refund(s) failed at Stripe. Check /admin/concierge and the Stripe dashboard.`], { stdio: "ignore", timeout: 60_000 }); }
      catch { console.error("notify failed sweep"); }
    }
  }
  console.log(`${new Date().toISOString()} concierge-tick fresh=${fresh.length} notified=${sent} sweep=${sweep}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => { console.error(`${new Date().toISOString()} concierge-tick error ${error.message}`); process.exit(1); });
}
