#!/usr/bin/env node
// Push FB1 (2026-11-30): weekly live check of the signed-in payment path. The signed-out monitor
// (shared/scripts/localley-monitor.sh pay-checkout -> 401) cannot see a broken Stripe session, price or trial, and
// with ~0 real visitors nobody else would notice. Signs in as the house account, creates ONE Pro monthly checkout
// session (source "other"), opens the Stripe page headless and requires the 7-day trial with $0.00 due today.
// Nothing is paid: an unused Checkout Session expires after 24 h. x-localley-check keeps it out of the funnel.
// Usage: node scripts/checkout-live-check.mjs [--push] [--base https://www.localley.io]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const args = process.argv.slice(2);
const push = args.includes("--push");
const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "https://www.localley.io";
const NOTIFY = new URL("../../../shared/scripts/notify.sh", import.meta.url).pathname;
const CHECK_HEADERS = { "x-localley-check": "1", "user-agent": "localley-checkout-live-check" };
export const CHECKOUT_BODY = { tier: "pro", billingCycle: "monthly", source: "other" };
export const BILLING_CONTRACT = "2026-10-14";

/** Pure: KEY=value lines -> object (quotes stripped, comments and blanks ignored). */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}

/** Pure: Set-Cookie values -> one Cookie header. */
export function cookieHeader(setCookies) {
  return setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}

/** Pure: the checkout API answer -> list of faults (empty = ok). */
export function checkApi({ status, contract, body }) {
  const faults = [];
  if (status !== 200) faults.push(`checkout HTTP ${status}${body?.error?.code ? ` ${body.error.code}` : ""}`);
  if (contract !== BILLING_CONTRACT) faults.push(`billing contract header ${contract ?? "missing"}`);
  if (status === 200 && !/^https:\/\/checkout\.stripe\.com\/.+cs_live_/.test(body?.url ?? "")) faults.push("no live Stripe checkout URL");
  return faults;
}

/** Pure: visible Stripe page text -> list of faults (Pro trial and nothing due today).
 * Since 2026-12-21 Stripe shows the local currency (the check runs in the EU: €8.76 for the $9.00 price). Dollars must
 * match exactly; euros must lie in a band around $9, because the rate moves. Any other currency is a fault with its text. */
export function checkStripePage(text) {
  const t = text.replace(/\s+/g, " ");
  const faults = [];
  if (!/7 days free/i.test(t)) faults.push('Stripe page lacks "7 days free"');
  const due = t.match(/Total due today ([$€])(\d+\.\d{2})(?!\d)/i);
  if (!due) faults.push(`Stripe page lacks "Total due today" in $ or € (found: ${t.match(/Total due today.{0,20}/i)?.[0] ?? "nothing"})`);
  else if (Number(due[2]) !== 0) faults.push(`Stripe page asks for ${due[1]}${due[2]} today, expected 0.00`);
  const price = t.match(/([$€])(\d+\.\d{2}) (?:per|\/) month/i);
  const good = price && (price[1] === "$" ? price[2] === "9.00" : Number(price[2]) >= 6 && Number(price[2]) <= 12);
  if (!good) faults.push(`Stripe page lacks the $9.00 Pro price or its euro value (found: ${price ? price[1] + price[2] : "nothing"})`);
  return faults;
}

async function signIn(email, password) {
  const res = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, ...CHECK_HEADERS },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) throw new Error(`sign-in HTTP ${res.status}`);
  return cookieHeader(res.headers.getSetCookie());
}

async function stripeText(url) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    // Stripe keeps long-lived connections open: wait for the trial text, never for "networkidle".
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector("text=/Total due today/i", { timeout: 45_000 }).catch(() => {});
    return await page.innerText("body");
  } finally {
    await browser.close();
  }
}

async function main() {
  const keys = parseEnv(readFileSync(`${homedir()}/secrets/keys.env`, "utf8"));
  const config = JSON.parse(readFileSync(`${homedir()}/.local/state/localley/tiktok-carousel.config.json`, "utf8"));
  let faults = [];
  let session = null;
  try {
    const cookie = await signIn(config.houseEmail, keys.LOCALLEY_HOUSE_PASSWORD);
    const res = await fetch(`${base}/api/subscription/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie, ...CHECK_HEADERS },
      body: JSON.stringify(CHECKOUT_BODY),
      signal: AbortSignal.timeout(45_000),
    });
    const body = await res.json().catch(() => null);
    session = body?.sessionId ?? null;
    faults = checkApi({ status: res.status, contract: res.headers.get("x-localley-billing-contract"), body });
    if (faults.length === 0) faults = checkStripePage(await stripeText(body.url));
  } catch (error) {
    faults.push(`${error?.name ?? "Error"}: ${error?.message ?? error}`);
  }
  const ok = faults.length === 0;
  console.log(JSON.stringify({ at: new Date().toISOString(), ok, session, faults }));
  if (!ok && push) {
    execFileSync(NOTIFY, [`Localley payment path check FAILED: ${faults.join("; ")}. A visitor may not be able to subscribe. Run: node scripts/checkout-live-check.mjs`], { stdio: "inherit" });
  }
  process.exitCode = ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
