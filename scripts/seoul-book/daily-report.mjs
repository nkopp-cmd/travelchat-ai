#!/usr/bin/env node
// Daily Seoul funnel report for Nils (localley-seoul-book B12). Read-only. Host cron; --push sends it with notify.sh.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ACCOUNT, APP_DB, AUTH_DB, bookMissesNote, isInternal, logEvents, phoneOnlyNote, rumRetry, select, token } from "../business-metrics.mjs";
import { reportText } from "./daily-report-lib.mjs";

const NOTIFY = "/home/dev/projects/CyberLink/shared/scripts/notify.sh";
const DAY = 86_400_000;
const orNull = (promise) => promise.catch((error) => { process.stderr.write(`daily-report: ${error.message}\n`); return null; });

async function referralRows(auth) {
  const sql = "SELECT blob1 AS source, blob4 AS host, blob5 AS path, SUM(_sample_interval) AS d7, "
    + "SUM(IF(timestamp > NOW() - INTERVAL '1' DAY, _sample_interval, 0)) AS d1 FROM localley_referrals "
    + "WHERE timestamp > NOW() - INTERVAL '7' DAY GROUP BY source, host, path ORDER BY d7 DESC LIMIT 2000 FORMAT JSON";
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/analytics_engine/sql`, {
    method: "POST", headers: { authorization: `Bearer ${auth}` }, body: sql,
  });
  if (!response.ok) throw new Error(`Analytics Engine HTTP ${response.status}`);
  return (await response.json()).data ?? [];
}

async function rumRows(auth, days, now) {
  const since = new Date(now - days * DAY).toISOString();
  const query = `{viewer{accounts(filter:{accountTag:"${ACCOUNT}"}){rumPageloadEventsAdaptiveGroups(limit:5000,`
    + `filter:{datetime_geq:"${since}",requestHost_like:"%localley.io",requestPath_like:"/seoul/%"}){count dimensions{refererHost requestPath}}}}}`;
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify({ query }),
  });
  const body = await response.json();
  if (!response.ok || body.errors?.length) throw new Error(`RUM: ${body.errors?.[0]?.message ?? response.status}`);
  return body.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups ?? null;
}

/** Own auth ids and their legacy owner ids, as in summarize() of business-metrics. */
async function internalOwners(auth) {
  const [users, links] = await Promise.all([
    select(AUTH_DB, "SELECT id, email FROM user", auth), select(APP_DB, "SELECT authUserId, ownerId FROM identity_links", auth),
  ]);
  const own = new Set(users.filter((u) => isInternal(u.email)).map((u) => u.id));
  for (const l of links) if (own.has(l.authUserId)) own.add(l.ownerId);
  return own;
}

const auth = token();
const now = Date.now();
const [referrals, rum1, rum7, missEvents, stepEvents, concierge, invoices, internal, subscribers] = await Promise.all([
  orNull(referralRows(auth)), orNull(rumRetry(() => rumRows(auth, 1, now))), orNull(rumRetry(() => rumRows(auth, 7, now))),
  logEvents(auth, "/api/seoul/book/miss", now),
  logEvents(auth, "/api/seoul/book/step", now),
  orNull(select(APP_DB, "SELECT email, venue, status, amount_cents, created_at, paid_at, confirmed_at, refunded_at FROM reservation_requests", auth)),
  orNull(select(APP_DB, "SELECT owner_id, amount_paid, currency, livemode, paid_at FROM billing_invoices WHERE paid_at >= strftime('%s','now','-15 days')", auth)),
  orNull(internalOwners(auth)),
  orNull(select(APP_DB, "SELECT email FROM newsletter_subscribers WHERE status = 'confirmed'", auth)),
]);
const { venues } = JSON.parse(readFileSync(new URL("../../lib/seoul-book/venues.json", import.meta.url), "utf8"));
const phoneOnlyNames = venues.filter((v) => v.bookingMethod === "phone-only").map((v) => v.nameEn);
const text = reportText({
  referrals, rum1, rum7, misses: bookMissesNote(missEvents), phoneOnly: phoneOnlyNote(stepEvents), phoneOnlyNames, concierge, invoices, internal, now,
  subscribers: subscribers && subscribers.filter((s) => !isInternal(s.email)).length,
});
process.stdout.write(`${text}\n`);
if (process.argv.includes("--push")) {
  execFileSync(NOTIFY, ["--title", "Seoul booking funnel", "--area", "Localley", "--level", "info", text], { stdio: "inherit", timeout: 60_000 });
}
