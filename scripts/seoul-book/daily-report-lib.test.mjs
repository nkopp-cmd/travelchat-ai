import assert from "node:assert/strict";
import test from "node:test";
import { arrivals, channelOf, pageLoads, reportText, requestCount, venueRequests } from "./daily-report-lib.mjs";

const NOW = Date.parse("2026-12-23T06:00:00Z");
const sec = (hoursAgo) => Math.floor((NOW - hoursAgo * 3_600_000) / 1000);

test("channels: utm wins, hosts get one name", () => {
  assert.equal(channelOf("", "www.google.com"), "Google");
  assert.equal(channelOf("", "google.co.kr"), "Google");
  assert.equal(channelOf("", "gemini.google.com"), "AI assistants");
  assert.equal(channelOf("chatgpt.com", ""), "AI assistants");
  assert.equal(channelOf("share", "line.me"), "partner share");
  assert.equal(channelOf("tiktok", ""), "TikTok");
  assert.equal(channelOf("", "notgoogle.com"), "notgoogle.com");
});

test("arrivals: sums per channel, counts checker landings, skips dev hosts", () => {
  const a = arrivals([
    { source: "", host: "www.google.com", path: "/seoul/book/onjium", d1: "1", d7: "3" },
    { source: "", host: "www.google.com", path: "/", d1: "0", d7: "2" },
    { source: "", host: "localhost", path: "/seoul/book", d1: "9", d7: "9" },
    { source: "share", host: "", path: "/seoul/bookish", d1: "1", d7: "1" },
  ]);
  assert.deepEqual(a, { d1: 2, d7: 6, book1: 1, book7: 3, channels: [{ name: "Google", d1: 1, d7: 5 }, { name: "partner share", d1: 1, d7: 1 }] });
});

test("page loads count only loads from another Localley page", () => {
  const row = (refererHost, requestPath, count) => ({ count, dimensions: { refererHost, requestPath } });
  assert.equal(pageLoads([row("", "/seoul/book", 5), row("localhost", "/seoul/book", 5), row("www.localley.io", "/seoul/book", 2), row("google.com", "/x", 4)], (p) => p === "/seoul/book"), 2);
  assert.equal(pageLoads(null, () => true), null);
});

test("requests: outside addresses in the window only", () => {
  const rows = [{ email: "a@example.com", created_at: sec(2) }, { email: "a@localley.io", created_at: sec(2) }, { email: "b@example.com", created_at: sec(50) }];
  assert.equal(requestCount(rows, NOW, 1), 1);
  assert.equal(requestCount(rows, NOW, 7), 2);
});

test("B17: requests and payments for phone-only restaurants, outside addresses in the window only", () => {
  const row = (venue, status, hours = 2, email = "a@example.com") => ({ email, venue, status, created_at: sec(hours) });
  const rows = [row("Jinmi Sikdang", "pending_payment"), row("jinmi sikdang (Mapo)", "paid"), row("Mingles", "paid"),
    row("Jinmi Sikdang", "paid", 15 * 24), row("Jinmi Sikdang", "paid", 2, "a@localley.io"), row(null, "paid")];
  assert.deepEqual(venueRequests(rows, ["Jinmi Sikdang"], NOW, 14), { requests: 2, paid: 1 });
  assert.equal(venueRequests(null, ["Jinmi Sikdang"], NOW, 14), null);
});

test("report: money from both sources; a failed read is unknown, never 0; no email in the text", () => {
  const input = {
    referrals: [], rum1: [], rum7: [], misses: "0", now: NOW, internal: new Set(["own"]), subscribers: 0,
    concierge: [{ email: "a@example.com", status: "paid", amount_cents: 1500, created_at: sec(3), paid_at: sec(2) }],
    invoices: [{ owner_id: "x", amount_paid: 900, currency: "usd", livemode: 1, paid_at: sec(30) }, { owner_id: "own", amount_paid: 900, currency: "usd", livemode: 1, paid_at: sec(1) }],
  };
  const text = reportText(input);
  assert.match(text, /4\. Payers: 1, USD 15 \(7 days: 2, USD 24\)/);
  assert.ok(!text.includes("@"));
  assert.match(reportText({ ...input, internal: null }), /4\. Payers: unknown \(7 days: unknown\)/);
  assert.match(reportText({ ...input, referrals: null }), /1\. Arrivals from other sites: unknown/);
});
