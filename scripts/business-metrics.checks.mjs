// node --test scripts/business-metrics.checks.mjs — pure parts of the business-loop money + moat probe (no network).
import assert from "node:assert/strict";
import test from "node:test";
import { bookMissesNote, phoneOnlySteps, conciergeStats, invoiceStats, INVOICES_SINCE, FUNNEL_REAL_SINCE, PAID_PATH_LIVE_SINCE, authAttemptsNote, bookingClicksNote, bookingGapsNote, authLeadNote, externalArrivalsNote, listingArrivalsNote, moneyPagesNote, isDevHost, rumRetry, sliceEvents, landingGroup, generateCallsNote, gygGoClicksNote, gygGoD1Note, isLikelyHumanGo, isInternal, plannerErrorsNote, summarize, ugcFirstSignups, ugcQueries } from "./business-metrics.mjs";

const now = Date.parse("2026-11-01T12:00:00Z");
const users = [
  { id: "u1", email: "guest@example.com", createdAt: "2026-10-20T01:00:00.000Z" },
  { id: "u2", email: "old@example.com", createdAt: "2026-03-13T01:00:00.000Z" },
  { id: "house", email: "team@localley.io", createdAt: "2026-10-30T01:00:00.000Z" },
];

test("own accounts and rows without an address are not customers", () => {
  assert.equal(isInternal("Team@LOCALLEY.io"), true);
  assert.equal(isInternal("x@brenkogroup.com"), true);
  assert.equal(isInternal(""), true);
  assert.equal(isInternal("guest@example.com"), false);
});

test("counts paying, active and sign-ups; unknown money stays null", () => {
  const out = summarize({
    users,
    sessions: [{ userId: "u1", updatedAt: "2026-10-31T00:00:00.000Z" }, { userId: "u1", updatedAt: "2026-10-30T00:00:00.000Z" },
      { userId: "u2", updatedAt: "2026-09-01T00:00:00.000Z" }, { userId: "house", updatedAt: "2026-11-01T00:00:00.000Z" }],
    subscriptions: [
      { authUserId: "u1", tier: "pro", status: "active", stripeSubscriptionId: "sub_1" },
      { authUserId: "u2", tier: "premium", status: "trialing", stripeSubscriptionId: "sub_2" },
      { authUserId: "house", tier: "premium", status: "active", stripeSubscriptionId: "sub_3" },
      { authUserId: null, tier: "pro", status: "active", stripeSubscriptionId: "sub_4" },
      { authUserId: "u2", tier: "free", status: "active", stripeSubscriptionId: null },
    ],
    funnel: [{ day: "2026-10-25", step: "checkout_paid", count: 1 }, { day: "2026-09-01", step: "checkout_paid", count: 4 }],
  }, now);
  assert.deepEqual(Object.keys(out), ["app", "currency", "paying_30d", "paying_prev_30d", "revenue_30d", "revenue_prev_30d",
    "repeat_payers_30d", "active_30d", "signups_30d", "paid_path_live_since", "proprietary_rows_30d", "ugc_30d", "owned_audience",
    "in_person_30d", "notes"]);
  assert.equal(out.paying_30d, 1);
  assert.equal(out.active_30d, 1);
  assert.equal(out.signups_30d, 1);
  assert.equal(out.revenue_30d, null);
  assert.equal(out.paying_prev_30d, null);
  assert.equal(out.paid_path_live_since, PAID_PATH_LIVE_SINCE);
  assert.match(out.notes, /checkout_paid funnel events 30d: 1 \(stripe 1\);/); // no source = older webhook row
  assert.match(out.notes, /checkout_start funnel events 30d: 0;/);
  assert.doesNotMatch(JSON.stringify(out), /@|sub_|u1|house/);
});

test("moat fields count our own records and outside user content only", () => {
  const base = { users, sessions: [], subscriptions: [], funnel: [] };
  const viral = { events: {
    a: { firstSeen: "2026-10-28T00:00:00Z", places: { x: { status: "created" }, y: { status: "matched" }, z: { status: "review" } } },
    b: { firstSeen: "2026-08-01T00:00:00Z", places: { x: { status: "created" } } },
  } };
  const out = summarize({ ...base,
    links: [{ authUserId: "house", ownerId: "user_legacy_house" }],
    ugc: [{ uid: "u1", at: "2026-10-29T00:00:00Z" }, { uid: "u1", at: "2026-09-01T00:00:00Z" },
      { uid: "house", at: "2026-10-29T00:00:00Z" }, { uid: "user_legacy_house", at: "2026-10-29T00:00:00Z" }, { uid: null, at: "2026-10-29T00:00:00Z" }],
    rankings: [{ created_at: "2026-10-27T00:00:00Z" }, { created_at: "2026-09-01T00:00:00Z" }],
    viral }, now);
  assert.equal(out.proprietary_rows_30d, 1 + 2 + 1);
  assert.equal(out.ugc_30d, 1);
  assert.equal(out.owned_audience, null);
  assert.equal(out.in_person_30d, null);
  assert.equal(summarize(base, now).proprietary_rows_30d, null); // no scout archive on this host = unknown
  assert.doesNotMatch(JSON.stringify(out), /@|u1|house|user_legacy/);
});

test("owned audience = confirmed Localley newsletter subscribers, own addresses out; unreadable table stays null", () => {
  const base = { users, sessions: [], subscriptions: [], funnel: [] };
  const t = (iso) => Date.parse(iso) / 1000;
  const subscribers = [
    { email: "a@example.com", status: "confirmed", source: "city-az", created_at: t("2026-10-25T00:00:00Z") },
    { email: "b@example.com", status: "confirmed", created_at: t("2026-01-01T00:00:00Z") },
    { email: "c@example.com", status: "pending", source: "city-az", created_at: t("2026-10-30T00:00:00Z") },
    { email: "d@example.com", status: "unsubscribed", created_at: t("2026-10-30T00:00:00Z") },
    { email: "nkopp@my-goodlife.com", status: "confirmed", source: "spot", created_at: t("2026-11-01T00:00:00Z") },
    { email: "hello@localley.io", status: "confirmed", created_at: t("2026-11-01T00:00:00Z") },
    { email: "delivered@resend.dev", status: "unsubscribed", source: "livetest", created_at: t("2026-10-30T00:00:00Z") },
  ];
  const out = summarize({ ...base, subscribers }, now);
  assert.equal(out.owned_audience, 2);
  // Push DQ2: 30-day sign-ups by form source, own addresses out, missing source = "site".
  // Push GB5: each source also shows its confirmed double opt-ins (pending/unsubscribed do not count).
  assert.match(out.notes, /Localley newsletter.*\(3 signups 30d by source: city-az 2 \(1 confirmed\), site 1 \(0 confirmed\)\)/);
  assert.doesNotMatch(out.notes, /spot 1|livetest/);
  assert.doesNotMatch(JSON.stringify(out), /@/);
  assert.equal(summarize({ ...base, subscribers: [] }, now).owned_audience, 0);
  assert.equal(summarize({ ...base, subscribers: null }, now).owned_audience, null);
});

test("notes show the last counted event day; a failed read stays unknown", () => {
  const out = summarize({ users, sessions: [], subscriptions: [], funnel: [], lastEvent: { funnel: "2026-10-30", cards: null } }, now);
  assert.match(out.notes, /last counted event day \(UTC; own checks are not counted\): funnel 2026-10-30, spot cards unknown;/);
  assert.match(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes, /funnel unknown, spot cards unknown;/);
});

test("Push BW2: checkout starts 30d by source next to checkout_paid", () => {
  const funnel = [
    { day: "2026-12-25", step: "checkout_paid", source: "stripe", count: 1 },
    { day: "2026-12-20", step: "checkout_start", source: "pricing", count: 3 },
    { day: "2026-12-21", step: "checkout_start", source: "pricing", count: 2 },
    { day: "2026-12-22", step: "checkout_start", source: "preview", count: 1 },
    { day: "2026-11-01", step: "checkout_start", source: "pricing", count: 9 }, // older than 30 days
    { day: "2026-12-23", step: "preview_view", source: "preview", count: 7 },
  ];
  const out = summarize({ users, sessions: [], subscriptions: [], funnel }, Date.parse("2026-12-31T12:00:00Z"));
  assert.match(out.notes, /checkout_paid funnel events 30d: 1 \(stripe 1\); checkout_start funnel events 30d: 6 \(preview 1, pricing 5\);/);
});

test("Push BX3: checkout_paid 30d by start page; none -> plain 0", () => {
  const funnel = [
    { day: "2026-10-24", step: "checkout_paid", source: "pricing", count: 2 },
    { day: "2026-10-25", step: "checkout_paid", source: "preview", count: 1 },
    { day: "2026-10-26", step: "checkout_paid", source: "stripe", count: 1 },
    { day: "2026-09-01", step: "checkout_paid", source: "pricing", count: 5 }, // older than 30 days
  ];
  assert.match(summarize({ users, sessions: [], subscriptions: [], funnel }, now).notes,
    /checkout_paid funnel events 30d: 4 \(preview 1, pricing 2, stripe 1\);/);
  assert.match(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes,
    /checkout_paid funnel events 30d: 0; checkout_start funnel events 30d: 0;/);
});

test("Push CC3: notes carry the Google index count, or unknown without a run", () => {
  const base = { users, sessions: [], subscriptions: [], funnel: [] };
  assert.match(summarize(base, now).notes, /google index of money\/entry pages: unknown \(no index-status run\);/);
  const indexStatus = { summary: { at: "2026-10-27T06:40:00Z", line: "indexed 14/20" } };
  assert.match(summarize({ ...base, indexStatus }, now).notes, /google index of money\/entry pages: indexed 14\/20 \(URL Inspection 2026-10-27\);/);
});

test("real generate calls: own servers, check header and verified bots are not visitors (push CE3)", () => {
  const call = (cf, status = 200, method = "POST") => ({ $workers: { event: { request: { method, cf }, response: { status } } } });
  const note = generateCallsNote([
    call({ asn: 24940 }),
    call({ asn: 7922, requestHeaderNames: ["x-localley-check"] }),
    call({ asn: 15169, verifiedBotCategory: "Search Engine Crawler" }),
    call({ asn: 7922 }),
    call({ asn: 4766 }, 429),
    call({ asn: 4766 }, 200, "GET"),
    { $workers: { event: {} } },
    { $workers: { event: { request: { method: "POST" } } } }, // a log line of a call: no cf
  ]);
  assert.equal(note, "2 (ok 1, own checks 2, verified bots 1 excluded)");
  assert.equal(generateCallsNote(null), "unknown: Worker log unreadable");
  assert.equal(generateCallsNote([]), "0 (ok 0, own checks 0, verified bots 0 excluded)");
});

test("the generate note is in the probe only when the log was read", () => {
  const base = { users: [], sessions: [], subscriptions: [], funnel: [] };
  assert.doesNotMatch(summarize(base, now).notes, /generate calls/);
  assert.match(summarize({ ...base, generateLog: [] }, now).notes, /real trip generate calls 7d \(Worker log\): 0 \(ok 0/);
  assert.match(summarize({ ...base, generateLog: null }, now).notes, /generate calls 7d \(Worker log\): unknown/);
});

test("planner no-spots errors count per city, own checks apart (push CG3)", () => {
  const line = (source) => ({ source: { message: "[generate] outcome", ...source }, $workers: { event: { request: { method: "POST" } } } });
  const note = plannerErrorsNote([
    line({ status: 422, reason: "no_spots", city: "canggu", suggestion: true }),
    line({ status: 422, reason: "no_spots", city: "canggu", suggestion: false }),
    line({ status: 422, reason: "no_spots", city: "taipei", suggestion: true }),
    line({ status: 422, reason: "no_spots", city: "tokyo", check: true }),
    line({ status: 422, reason: "no_spots" }), // before CG3: no city
    line({ status: 422, reason: "no_spots", city: "<script>" }),
    line({ status: 422, reason: "invalid_input", city: "seoul" }),
    line({ status: 200, reason: "ok", city: "seoul" }),
    { source: { message: "other", status: 422, reason: "no_spots", city: "x" } },
    { $workers: { event: { request: { method: "POST", cf: {} } } } },
  ]);
  // The pre-CG3 line (no city, no check) has no fetch event in the log: unmatched (push DI1), not real.
  assert.equal(note, "4 (canggu 2, taipei 1, unknown 1), smaller plan offered 2, own checks 1 excluded, 1 old lines without their request excluded");
  assert.equal(plannerErrorsNote(null), "unknown: Worker log unreadable");
  assert.equal(plannerErrorsNote([]), "0, smaller plan offered 0, own checks 0 excluded");
});

test("Push CK2: a no-spots line counts as own when its request came from our ASN or sent the check header", () => {
  const fetch = (requestId, cf) => ({ $metadata: { requestId }, $workers: { event: { request: { method: "POST", cf } } } });
  const line = (requestId, source) => ({ source: { message: "[generate] outcome", status: 422, reason: "no_spots", ...source },
    $metadata: { requestId }, $workers: { event: { request: { method: "POST" } } } });
  const note = plannerErrorsNote([
    fetch("r1", { asn: 24940 }), line("r1", {}), // pre-CG3 own check: no city, no check flag
    fetch("r2", { asn: 7922, requestHeaderNames: ["x-localley-check"] }), line("r2", { city: "jeju" }),
    fetch("r3", { asn: 28573 }), line("r3", { city: "canggu" }), // a real visitor
    line("r4", { city: "nara" }), // fetch event outside the read window: counts as real
    fetch(undefined, { asn: 24940 }), line(undefined, {}), // no requestId: never matches, so an old line is unmatched
  ]);
  assert.equal(note, "2 (canggu 1, nara 1), smaller plan offered 0, own checks 2 excluded, 1 old lines without their request excluded");
});

test("Push DI1: a pre-CG3 line counts as real only while its fetch event is in the log and not own", () => {
  const fetch = (requestId, cf) => ({ $metadata: { requestId }, $workers: { event: { request: { method: "POST", cf } } } });
  const line = (requestId, source) => ({ source: { message: "[generate] outcome", status: 422, reason: "no_spots", ...source },
    $metadata: { requestId }, $workers: { event: { request: { method: "POST" } } } });
  // 2026-11-25: five pre-CG3 own-check lines whose fetch events had left the log read as "5 (unknown 5)".
  const gone = ["a", "b", "c", "d", "e"].map((id) => line(id, {}));
  assert.equal(plannerErrorsNote(gone), "0, smaller plan offered 0, own checks 0 excluded, 5 old lines without their request excluded");
  assert.equal(plannerErrorsNote([fetch("v", { asn: 28573 }), line("v", {})]), "1 (unknown 1), smaller plan offered 0, own checks 0 excluded");
  assert.equal(plannerErrorsNote([line("n", { city: "nara" })]), "1 (nara 1), smaller plan offered 0, own checks 0 excluded");
  assert.equal(plannerErrorsNote([line("k", { city: "kyoto", check: false })]), "1 (kyoto 1), smaller plan offered 0, own checks 0 excluded");
});

test("external arrivals: referrer hosts outside localley.io, own hosts and direct loads excluded (Push CM3)", () => {
  const rows = [
    { count: 9, dimensions: { refererHost: "www.bing.com" } },
    { count: 2, dimensions: { refererHost: "l.facebook.com" } },
    { count: 1, dimensions: { refererHost: "bing.com" } },
    { count: 40, dimensions: { refererHost: "www.localley.io" } },
    { count: 3, dimensions: { refererHost: "localley.io" } },
    { count: 20, dimensions: { refererHost: "" } },
    { count: 1, dimensions: {} },
  ];
  assert.equal(externalArrivalsNote(rows), "12 (bing.com 10, l.facebook.com 2) of 76 page loads");
  assert.equal(externalArrivalsNote([]), "unknown (RUM empty)");
  assert.equal(externalArrivalsNote(null), "unknown");
  const line = summarize({ users, sessions: [], subscriptions: [], funnel: [], arrivals: rows }, now);
  assert.match(line.notes, /external arrivals 7d \(CF RUM, referrer not localley\.io\): 12 \(bing\.com 10, l\.facebook\.com 2\) of 76 page loads; /);
  assert.doesNotMatch(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes, /external arrivals/);
});

test("listing arrivals: only directory-listing referrers, www and subdomains folded, bots excluded (Push QA2)", () => {
  const rows = [
    { count: 3, dimensions: { refererHost: "www.producthunt.com", userAgentBrowser: "Chrome" } },
    { count: 2, dimensions: { refererHost: "alternativeto.net", userAgentBrowser: "Safari" } },
    { count: 1, dimensions: { refererHost: "producthunt.com", userAgentBrowser: "Firefox" } },
    { count: 4, dimensions: { refererHost: "www.bing.com", userAgentBrowser: "Chrome" } },
    { count: 7, dimensions: { refererHost: "www.g2.com", userAgentBrowser: "Unknown" } },
    { count: 5, dimensions: { refererHost: "notg2.com", userAgentBrowser: "Chrome" } },
  ];
  assert.equal(listingArrivalsNote(rows), "6 (producthunt.com 4, alternativeto.net 2)");
  assert.equal(listingArrivalsNote([{ count: 4, dimensions: { refererHost: "www.bing.com" } }]), "0");
  assert.equal(listingArrivalsNote([]), "unknown (RUM empty)");
  assert.equal(listingArrivalsNote(undefined), "unknown");
  const line = summarize({ users, sessions: [], subscriptions: [], funnel: [], arrivals: rows }, now);
  assert.match(line.notes, /listing arrivals 7d \(CF RUM, referrer = a directory listing\): 6 \(producthunt\.com 4, alternativeto\.net 2\); /);
  assert.doesNotMatch(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes, /listing arrivals/);
});

test("external arrivals: outside loads with an Unknown browser are bots, counted apart (Push NY2)", () => {
  const rows = [
    { count: 3, dimensions: { refererHost: "www.bing.com", userAgentBrowser: "Chrome" } },
    { count: 10, dimensions: { refererHost: "m.baidu.com", userAgentBrowser: "Unknown" } },
    { count: 5, dimensions: { refererHost: "", userAgentBrowser: "Unknown" } },
    { count: 2, dimensions: { refererHost: "localley.io", userAgentBrowser: "Unknown" } },
  ];
  assert.equal(externalArrivalsNote(rows), "3 (bing.com 3) of 20 page loads, unknown-browser 10 excluded");
  assert.equal(externalArrivalsNote(rows.slice(0, 1)), "3 (bing.com 3) of 3 page loads");
});

test("auth attempts (Push CN1): real localley.io POSTs by kind, own checks and the preview host left out", () => {
  const ev = (url, { method = "POST", asn = 7922, status = 200, headers = [], cf = true } = {}) => ({
    $workers: { event: { request: { url, method, ...(cf ? { cf: { asn, requestHeaderNames: headers } } : {}) }, response: { status } } },
  });
  const events = [
    ev("https://www.localley.io/api/auth/sign-up/email"),
    ev("https://www.localley.io/api/auth/sign-up/email", { status: 422 }),
    ev("https://localley.io/api/auth/sign-in/email", { status: 401 }),
    ev("https://www.localley.io/api/auth/sign-in/social"),
    ev("https://www.localley.io/api/auth/sign-in/email", { asn: 24940 }),
    ev("https://www.localley.io/api/auth/sign-up/email", { headers: ["x-localley-check"] }),
    ev("https://localley-next-preview.nkopp.workers.dev/api/auth/sign-up/email"),
    ev("https://www.localley.io/api/auth/sign-in/email", { method: "GET" }),
    ev("https://www.localley.io/api/auth/sign-in/email", { cf: false }),
    ev("https://www.localley.io/api/auth/sign-out"),
    ev("https://evil.example/www.localley.io/api/auth/sign-up/email"),
  ];
  assert.equal(authAttemptsNote(events), "4 (sign-up email 2, sign-in email 1, social 1; non-2xx 2), own checks 2 excluded");
  assert.equal(authAttemptsNote([]), "0 (non-2xx 0), own checks 0 excluded");
  // B6: /seoul/book misses per name, own checks and other hosts/paths left out.
  const miss = (q, opts = {}) => ev(`https://www.localley.io/api/seoul/book/miss?q=${encodeURIComponent(q)}`, { method: "GET", ...opts });
  assert.equal(bookMissesNote([
    miss("Hanilkwan"), miss("hanilkwan "), miss("Bada Sikdang"), miss("x"), miss("Mine", { headers: ["x-localley-check"] }),
    miss("bot", { cf: false }), ev("https://evil.example/api/seoul/book/miss?q=a", { method: "GET" }),
    ev("https://www.localley.io/api/seoul/book/miss?q=post"),
  ]), "3 (top: hanilkwan 2, bada sikdang 1), own checks 1 excluded");
  // B17: phone-only link steps; own checks, bots, unknown steps and other hosts left out.
  const step = (s, opts = {}) => ev(`https://www.localley.io/api/seoul/book/step?s=${s}&v=x`, { method: "GET", ...opts });
  const bot = step("view"); bot.$workers.event.request.cf.verifiedBotCategory = "Search Engine Crawler";
  const steps = [step("view"), step("view"), step("click"), step("form"), step("constructor"), bot,
    step("click", { headers: ["x-localley-check"] }), step("view", { method: "POST" }), ev("https://evil.example/api/seoul/book/step?s=view", { method: "GET" })];
  assert.deepEqual(phoneOnlySteps(steps), { view: 2, click: 1, form: 1 });
  assert.equal(phoneOnlySteps(null), null);
  assert.match(summarize({ users, sessions: [], subscriptions: [], funnel: [], phoneOnly: steps }, now).notes, /phone-only results .*: views 2, link clicks 1, form starts 1; /);
  assert.equal(bookMissesNote(null), "unknown: Worker log unreadable");
  assert.equal(bookMissesNote([]), "0, own checks 0 excluded");
  assert.equal(authAttemptsNote(null), "unknown: Worker log unreadable");
  const line = summarize({ users, sessions: [], subscriptions: [], funnel: [], authLog: events }, now);
  assert.match(line.notes, /real auth attempts 7d \(Worker log, POST \/api\/auth sign-up\/sign-in\): 4 \(sign-up email 2, /);
  assert.doesNotMatch(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes, /auth attempts/);
});

test("planner lead (Push DB1/DG1/FC2): planner loads from /, /blog/<slug>, /sign-in and /sign-up only, same origin only", () => {
  const row = (count, refererHost, refererPath, requestPath = "/itineraries/new") => ({ count, dimensions: { refererHost, refererPath, requestPath } });
  const rows = [
    row(10, "www.localley.io", "/sign-in"), row(3, "localley.io", "/sign-up/"), row(2, "www.localley.io", "/sign-up"),
    row(7, "www.localley.io", "/"), row(1, "localley.io", ""), row(2, "www.localley.io", "/blog/x"), row(3, "localley.io", "/blog/seoul-in-winter/"), row(9, "www.localley.io", "/blog"), row(4, "google.com", "/blog/x"), row(6, "google.com", "/"), row(5, "bing.com", "/sign-in"), row(4, "www.localley.io", "/sign-in", "/spots"),
    row(1, "evil-localley.io", "/sign-in"),
    row(6, "www.localley.io", "/spots/abc-123"), row(1, "localley.io", "/spots/xyz?from=map"), row(2, "www.localley.io", "/spots/city/seoul"),
    row(3, "www.localley.io", "/trending"), row(1, "localley.io", "/trending/seoul-cafes/"), row(2, "www.localley.io", "/spots/a-z"),
    row(5, "www.localley.io", "/itineraries/new"),
  ];
  assert.equal(authLeadNote(rows), "home 8, blog 5, sign-in 10, sign-up 5, spot 7, city 2, trending 4, other 11");
  assert.equal(authLeadNote([]), "home 0, blog 0, sign-in 0, sign-up 0, spot 0, city 0, trending 0, other 0");
  assert.equal(authLeadNote(null), "unknown");
  const line = summarize({ users, sessions: [], subscriptions: [], funnel: [], authLead: rows }, now);
  assert.match(line.notes, /planner loads by same-origin referring page 7d \(CF RUM refererPath\): home 8, blog 5, sign-in 10, sign-up 5, spot 7, city 2, trending 4, other 11; /);
  assert.doesNotMatch(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes, /planner loads by/);
});

test("external arrivals (Push DC1): dev and preview referrers count as dev, not as visitors", () => {
  for (const h of ["localhost", "localhost:3000", "127.0.0.1", "100.124.34.110", "app.local", "x.workers.dev", "y.vercel.app", "[::1]", "::1"]) assert.equal(isDevHost(h), true, h);
  for (const h of ["bing.com", "l.facebook.com", "domainlions.com", "", "1password.com"]) assert.equal(isDevHost(h), false, h);
  const r = (refererHost, count) => ({ count, dimensions: { refererHost } });
  const rows = [r("bing.com", 6), r("localhost", 3), r("127.0.0.1", 2), r("www.localley.io", 20), r("", 10), r("localley-preview.workers.dev", 1)];
  assert.equal(externalArrivalsNote(rows), "6 (bing.com 6) of 42 page loads, dev 6");
  assert.equal(externalArrivalsNote([r("bing.com", 1)]), "1 (bing.com 1) of 1 page loads");
});

test("external arrivals (Push DE1): landing paths grouped by page type, own and dev loads not counted", () => {
  const r = (refererHost, requestPath, count) => ({ count, dimensions: { refererHost, requestPath } });
  const rows = [r("www.bing.com", "/spots/gwangjang-market", 4), r("bing.com", "/spots/x-y/", 2), r("google.com", "/", 2),
    r("l.facebook.com", "/blog/paying-in-tokyo?fbclid=1", 2), r("google.com", "/itineraries/new", 1),
    r("www.localley.io", "/pricing", 30), r("localhost", "/help/faq", 3), r("", "/", 9)];
  assert.equal(externalArrivalsNote(rows), "11 (bing.com 6, google.com 3, l.facebook.com 2) of 53 page loads, landing /spots/* 6, / 2, /blog/* 2, /itineraries/new 1, dev 3");
  assert.equal(landingGroup("/Spots"), "/spots");
  assert.equal(landingGroup("/help/a/b"), "/help/*");
  assert.equal(landingGroup("//"), "/");
  assert.equal(landingGroup("/%3Cscript%3E/x"), "other");
});

test("planner_start and trip_generated by source 30d (Push DH1)", () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const funnel = [
    { day: "2026-12-20", step: "planner_start", source: "home", count: 3 },
    { day: "2026-12-21", step: "planner_start", source: "direct", count: 1 },
    { day: "2026-12-22", step: "trip_generated", source: "home", count: 2 },
    { day: "2026-12-22", step: "plan_requested", source: "home", count: 1 }, // Push BH3
    { day: "2026-11-20", step: "planner_start", source: "home", count: 9 }, // older than 30 days
  ];
  const out = summarize({ users: [], sessions: [], subscriptions: [], funnel }, now);
  assert.match(out.notes, /checkout_start funnel events 30d: 0; planner_start funnel events 30d: 4 \(direct 1, home 3\); plan_requested funnel events 30d: 1 \(home 1\); trip_generated funnel events 30d: 2 \(home 2\);/);
  assert.equal(out.paying_30d, 0);
  assert.match(summarize({ users: [], sessions: [], subscriptions: [], funnel: [] }, now).notes, /planner_start funnel events 30d: 0; plan_requested funnel events 30d: 0; trip_generated funnel events 30d: 0;/);
});

test("booking clicks count by partner + placement; own, old, non-click and legacy rows handled", () => {
  const rows = [
    { partner: "viator", tracking_id: "viator-12345P1-spot", event_type: "click", clerk_user_id: "u1", created_at: "2026-10-31T10:00:00.000Z" },
    { partner: "viator", tracking_id: "viator-12345P1-spot", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T10:00:00.000Z" },
    { partner: "viator", tracking_id: "viator-9X-itinerary", event_type: "click", clerk_user_id: null, created_at: "2026-10-29T10:00:00.000Z" },
    { partner: "viator", tracking_id: "abc123", event_type: "click", clerk_user_id: null, created_at: "2026-10-28T10:00:00.000Z" },
    { partner: "viator", tracking_id: "viator-1-spot", event_type: "click", clerk_user_id: "house", created_at: "2026-10-31T10:00:00.000Z" },
    { partner: "viator", tracking_id: "viator-1-spot", event_type: "view", clerk_user_id: null, created_at: "2026-10-31T10:00:00.000Z" },
    { partner: "viator", tracking_id: "viator-1-spot", event_type: "click", clerk_user_id: null, created_at: "2026-09-01T10:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "getyourguide-d2-itinerary-day", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T10:00:00.000Z" },
    // Push GC1: blog slugs contain dashes; the placement suffix still wins.
    { partner: "getyourguide", tracking_id: "getyourguide-2026-11-30-seoul-hidden-gems-blog", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T11:00:00.000Z" },
    // Push GC3: help country guides.
    { partner: "getyourguide", tracking_id: "getyourguide-help-korea-help", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T11:00:00.000Z" },
    { partner: "viator", tracking_id: "viator-7Q-city-hub", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T12:00:00.000Z" },
  ];
  assert.equal(bookingClicksNote(rows, new Set(["house"]), now), "8 (getyourguide blog 1, getyourguide help 1, getyourguide itinerary-day 1, viator city-hub 1, viator itinerary 1, viator legacy 1, viator spot 2)");
  assert.equal(bookingClicksNote([], new Set(), now), "0");
  assert.equal(bookingClicksNote(null, new Set(), now), "unknown: affiliate_clicks unreadable");
});

test("browser funnel steps count only from the own-check filter day; Stripe payments keep 30 days", () => {
  const at = Date.parse("2026-11-26T18:00:00Z");
  const funnel = [
    { day: "2026-11-03", step: "planner_start", source: "direct", count: 261 }, // check run before the filter
    { day: "2026-11-16", step: "planner_start", source: "direct", count: 5 },
    { day: "2026-11-17", step: "planner_start", source: "spots", count: 2 },
    { day: "2026-11-20", step: "checkout_start", source: "pricing", count: 1 },
    { day: "2026-11-05", step: "trip_generated", source: "direct", count: 3 },
    { day: "2026-11-05", step: "checkout_paid", source: "pricing", count: 1 },
  ];
  const out = summarize({ users, sessions: [], subscriptions: [], funnel }, at);
  assert.equal(FUNNEL_REAL_SINCE, "2026-11-17");
  assert.match(out.notes, /browser funnel steps counted from 2026-11-17 \(collector skips own checks since 2026-11-17\);/);
  assert.match(out.notes, /planner_start funnel events 30d: 2 \(spots 2\);/);
  assert.match(out.notes, /trip_generated funnel events 30d: 0;/);
  assert.match(out.notes, /checkout_start funnel events 30d: 1 \(pricing 1\);/);
  assert.match(out.notes, /checkout_paid funnel events 30d: 1 \(pricing 1\);/);
  // Once the filter day is older than 30 days, the plain 30-day window applies.
  const later = summarize({ users, sessions: [], subscriptions: [], funnel: [{ day: "2026-12-20", step: "planner_start", source: "home", count: 4 }] }, Date.parse("2026-12-30T00:00:00Z"));
  assert.match(later.notes, /browser funnel steps counted from 2026-11-30 /);
  assert.match(later.notes, /planner_start funnel events 30d: 4 \(home 4\);/);
});

test("gyg go clicks (Push PJ1): real localley.io 302s by source; own checks, bots and other hosts left out", () => {
  const ev = (url, { method = "GET", asn = 7922, status = 302, headers = [], cf = true, bot } = {}) => ({
    $workers: { event: { request: { url, method, ...(cf ? { cf: { asn, requestHeaderNames: headers, ...(bot ? { verifiedBotCategory: bot } : {}) } } : {}) }, response: { status } } },
  });
  const events = [
    ev("https://www.localley.io/go/gyg?city=Tokyo"),
    ev("https://www.localley.io/go/gyg?city=Seoul&src=blog"),
    ev("https://www.localley.io/go/gyg?city=Japan&src=help"),
    ev("https://localley.io/go/gyg?city=Japan&src=other"),
    ev("https://www.localley.io/go/gyg?city=Japan&src=help", { asn: 24940 }),
    ev("https://www.localley.io/go/gyg?city=Tokyo", { headers: ["x-localley-check"] }),
    ev("https://www.localley.io/go/gyg?city=Tokyo", { bot: "Search Engine Crawler" }),
    ev("https://www.localley.io/go/gyg?city=Atlantis", { status: 404 }),
    ev("https://www.localley.io/go/gyg?city=Tokyo", { cf: false }),
    ev("https://www.localley.io/go/gyg?city=Tokyo", { method: "HEAD" }),
    ev("https://localley-next-preview.nkopp.workers.dev/go/gyg?city=Tokyo"),
    ev("https://www.localley.io/blog/go/gyg?city=Tokyo"),
  ];
  assert.equal(gygGoClicksNote(events), "4 (blog 3, help 1; cities Japan 2, Seoul 1, Tokyo 1), own checks 2, verified bots 1 excluded; of these likely human 0, unverified bots 4 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote([]), "0, own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 0 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote(null), "unknown: Worker log unreadable");
  const line = summarize({ users, sessions: [], subscriptions: [], funnel: [], gygLog: events }, now);
  assert.match(line.notes, /gyg go clicks 7d \(Worker log, GET \/go\/gyg 302\): 4 \(blog 3, help 1; cities Japan 2, Seoul 1, Tokyo 1\), /);
  assert.doesNotMatch(summarize({ users, sessions: [], subscriptions: [], funnel: [] }, now).notes, /gyg go clicks/);
});

test("gyg go clicks by city (Push GC6): case folded, top 8 then '+N more'", () => {
  const ev = (q) => ({ $workers: { event: { request: { url: `https://www.localley.io/go/gyg?${q}`, method: "GET", cf: { asn: 7922, requestHeaderNames: [] } }, response: { status: 302 } } } });
  assert.equal(gygGoClicksNote([ev("city=Tokyo&src=trending"), ev("city=Tokyo&src=trending"), ev("city=Seoul")]),
    "3 (trending 2, blog 1; cities Tokyo 2, Seoul 1), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 3 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote([ev("city=seoul"), ev("city=SEOUL"), ev("city=%20new%20%20york%20"), ev("src=help")]),
    "4 (blog 3, help 1; cities Seoul 2, New York 1, none 1), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 4 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote([ev("city=Seoul&src=blog-top"), ev("city=Seoul")]),
    "2 (blog 1, blog-top 1; cities Seoul 2), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 2 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote([ev("city=Tokyo&src=trending-top"), ev("city=Tokyo&src=trending")]),
    "2 (trending 1, trending-top 1; cities Tokyo 2), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 2 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote([ev("city=Busan&src=city-top")]),
    "1 (city-top 1; cities Busan 1), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 1 (no localley.io page referrer or < 10 headers)");
  assert.equal(gygGoClicksNote([ev("city=Seoul&src=spot-top")]),
    "1 (spot-top 1; cities Seoul 1), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 1 (no localley.io page referrer or < 10 headers)");
  // Push PZ1/PZ2: A-Z hub and help guide top links keep their own buckets.
  assert.equal(gygGoClicksNote([ev("city=Seoul&src=az-top"), ev("city=South%20Korea&src=help-top"), ev("city=Japan&src=help")]),
    "3 (az-top 1, help 1, help-top 1; cities Japan 1, Seoul 1, South Korea 1), own checks 0, verified bots 0 excluded; of these likely human 0, unverified bots 3 (no localley.io page referrer or < 10 headers)");
  const many = "ABCDEFGHIJ".split("").map((c) => ev(`city=${c}`));
  assert.match(gygGoClicksNote(many), /cities A 1, B 1, C 1, D 1, E 1, F 1, G 1, H 1, \+2 more\)/);
});

test("gyg go clicks likely human (Push QD2): localley.io page referrer + full browser headers; script-like rest", () => {
  const full = Array.from({ length: 18 }, (_, i) => `h${i}`);
  const ev = (q, { referer, names = full } = {}) => ({ $workers: { event: { request: {
    url: `https://www.localley.io/go/gyg?${q}`, method: "GET", headers: referer ? { referer } : {},
    cf: { asn: 7922, requestHeaderNames: names } }, response: { status: 302 } } } });
  const events = [
    ev("city=Tokyo&src=trending", { referer: "https://www.localley.io/trending/x-tokyo" }),
    ev("city=Seoul", { referer: "https://localley.io/blog/seoul-in-winter" }),
    ev("city=Seoul&src=az-top"), // no referrer (the 2026-12-08 NL walker)
    ev("city=Busan", { referer: "https://www.localley.io/go/gyg?city=Busan" }), // replayed redirect
    ev("city=Tokyo", { referer: "https://www.localley.io/blog/tokyo", names: ["host", "accept", "user-agent", "referer"] }), // thin headers
    ev("city=Tokyo", { referer: "https://evil-localley.io.example.com/x" }), // other host
    ev("city=Tokyo", { referer: "not a url" }),
  ];
  assert.equal(gygGoClicksNote(events), "7 (blog 5, az-top 1, trending 1; cities Tokyo 4, Seoul 2, Busan 1), own checks 0, verified bots 0 excluded"
    + "; of these likely human 2 (blog 1, trending 1), unverified bots 5 (no localley.io page referrer or < 10 headers)");
  assert.equal(isLikelyHumanGo(events[0].$workers.event.request), true);
  assert.equal(isLikelyHumanGo({}), false);
  assert.equal(isLikelyHumanGo(null), false);
});

test("Push UA2: spot pages without a booking step, per category, most first; unknown when unreadable", () => {
  assert.equal(bookingGapsNote({ total: 3576, gaps: { beach: 1, transportation: 12, museum: 0 } }), "13 of 3576 (transportation 12, beach 1)");
  assert.equal(bookingGapsNote({ total: 10, gaps: {} }), "0 of 10");
  assert.equal(bookingGapsNote({ total: 5, gaps: { b: 2, a: 2 } }), "4 of 5 (a 2, b 2)");
  for (const bad of [null, undefined, {}, { total: "x", gaps: {} }]) assert.match(bookingGapsNote(bad), /^unknown/);
  const out = summarize({ users: [], sessions: [], subscriptions: [], funnel: [], bookingGaps: { total: 9, gaps: { transportation: 3 } } });
  assert.match(out.notes, /spot pages without a booking step \(D1 visible spots, lib\/booking\/gyg rules\): 3 of 9 \(transportation 3\);/);
  assert.doesNotMatch(summarize({ users: [], sessions: [], subscriptions: [], funnel: [] }).notes, /without a booking step/);
});

test("Push YA2: /go/gyg clicks 30d from D1 per source and city; other partners, views, old and internal rows left out", () => {
  const rows = [
    { partner: "getyourguide", tracking_id: "gyg-go-seoul-blog", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T01:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "gyg-go-seoul-help", event_type: "click", clerk_user_id: null, created_at: "2026-10-29T01:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "gyg-go-ho-chi-minh-city-trending", event_type: "click", clerk_user_id: null, created_at: "2026-10-28T01:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "gyg-go-tokyo-blog", event_type: "click", clerk_user_id: "house", created_at: "2026-10-30T01:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "gyg-go-tokyo-blog", event_type: "view", clerk_user_id: null, created_at: "2026-10-30T01:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "gyg-go-tokyo-blog", event_type: "click", clerk_user_id: null, created_at: "2026-09-01T01:00:00.000Z" },
    { partner: "getyourguide", tracking_id: "gyg-123-blog", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T01:00:00.000Z" },
    { partner: "viator", tracking_id: "gyg-go-seoul-blog", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T01:00:00.000Z" },
  ];
  assert.equal(gygGoD1Note(rows, new Set(["house"]), now), "3 (blog 1, help 1, trending 1); cities seoul 2, ho-chi-minh-city 1");
  assert.equal(gygGoD1Note([], new Set(), now), "0");
  assert.equal(gygGoD1Note(null, new Set(), now), "unknown: affiliate_clicks unreadable");
  // The trending placement no longer reads as legacy in the partner + placement note.
  assert.equal(bookingClicksNote(rows.slice(2, 3), new Set(), now), "1 (getyourguide trending 1)");
  // Push PY1: a spot-top click keeps its own bucket in both notes (not "spot", not "blog").
  const spotTop = [{ partner: "getyourguide", tracking_id: "gyg-go-seoul-spot-top", event_type: "click", clerk_user_id: null, created_at: "2026-10-30T01:00:00.000Z" }];
  assert.equal(bookingClicksNote(spotTop, new Set(), now), "1 (getyourguide spot-top 1)");
  assert.equal(gygGoD1Note(spotTop, new Set(), now), "1 (spot-top 1); cities seoul 1");
});

test("Push PU1: an empty or failed RUM read runs once more; a full first read is kept; never more than 2 reads", async () => {
  const reader = (answers) => { let calls = 0; const read = async () => answers[calls++]; return { read, calls: () => calls }; };
  const full = [{ count: 3, dimensions: { refererHost: "bing.com" } }];
  let r = reader([full, []]);
  assert.deepEqual(await rumRetry(r.read), full);
  assert.equal(r.calls(), 1);
  r = reader([[], full]);
  assert.deepEqual(await rumRetry(r.read), full);
  assert.equal(r.calls(), 2);
  r = reader([null, null]);
  assert.equal(await rumRetry(r.read), null);
  assert.equal(r.calls(), 2);
  r = reader([[], []]);
  assert.equal(externalArrivalsNote(await rumRetry(r.read)), "unknown (RUM empty)");
  assert.equal(r.calls(), 2);
});

test("ugc queries stay within D1's 5-term compound SELECT limit and count spot-room messages", () => {
  const queries = ugcQueries();
  for (const sql of queries) assert.ok(sql.split(" UNION ALL ").length <= 5, sql);
  assert.ok(queries.join(" ").includes("FROM spot_messages"));
  assert.equal(ugcQueries(Array.from({ length: 11 }, (_, i) => [`t${i}`, "u", "c"])).length, 3);
});

test("UGC-first sign-ups count new accounts whose first post came within 60 min (Push QF1)", () => {
  const from = Date.parse("2026-10-01T00:00:00Z"), to = Date.parse("2026-11-01T00:00:00Z");
  const customers = [
    { id: "a", createdAt: "2026-10-10T10:00:00Z" }, // first post 20 min later -> counts
    { id: "b", createdAt: "2026-10-10T10:00:00Z" }, // first post 2 h later -> no
    { id: "c", createdAt: "2026-09-10T10:00:00Z" }, // account outside the window -> no
    { id: "d", createdAt: "2026-10-12T10:00:00Z" }, // no post -> no
    { id: "e", createdAt: "2026-10-15T10:00:00Z" }, // earliest post 10 min later, a later one too -> counts once
  ];
  const ugc = [
    { uid: "a", at: "2026-10-10T10:20:00Z" }, { uid: "b", at: "2026-10-10T12:00:00Z" },
    { uid: "c", at: "2026-09-10T10:05:00Z" }, { uid: "e", at: "2026-10-15T12:00:00Z" },
    { uid: "e", at: "2026-10-15T10:10:00Z" }, { uid: null, at: "2026-10-10T10:01:00Z" },
  ];
  assert.equal(ugcFirstSignups(customers, ugc, from, to), 2);
  assert.equal(ugcFirstSignups([], ugc, from, to), 0);
});

test("QJ1: the Worker log week is read in 1-day slices, retried once, merged; a slice that fails twice gives null", async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const calls = [];
  const fails = new Map([[now - DAY, 1]]); // the newest slice answers 504 once
  const read = async (from, to) => {
    calls.push([from, to]);
    if (fails.get(from)) { fails.set(from, fails.get(from) - 1); return null; }
    return [{ from }];
  };
  const events = await sliceEvents(read, now);
  assert.equal(events.length, 7);
  assert.equal(calls.length, 8);
  assert.ok(calls.every(([from, to]) => to - from === DAY && from >= now - 7 * DAY && to <= now));
  assert.equal(new Set(events.map((e) => e.from)).size, 7);
  assert.equal(await sliceEvents(async (from) => (from === now - 3 * DAY ? null : []), now), null);
  assert.deepEqual(await sliceEvents(async () => [], now), []);
});

test("QK1: money page loads 7d split by referrer (site, out, direct); dev hosts, other pages and queries handled", () => {
  const row = (requestPath, refererHost, count) => ({ count, dimensions: { requestPath, refererHost } });
  const rows = [
    row("/pricing", "localley.io", 3), row("/pricing?limit=planner", "www.localley.io", 2), row("/pricing/", "", 1),
    row("/pricing", "google.com", 2), row("/pricing", "abc.pages.dev", 9), row("/pricing", "100.124.34.110", 4),
    row("/sign-up", "localley.io", 5), row("/sign-up", "chatgpt.com", 1), row("/sign-in", "", 2),
    row("/itineraries/preview", "localley.io", 1), row("/newsletter", "bing.com", 1),
    row("/spots/abc", "google.com", 7), row("/pricing-old", "localley.io", 4),
    row("/pricing/upgrade?limit=itineraries&resets=2026-12-01", "localley.io", 3), row("/pricing/upgrade", "", 1),
  ];
  assert.equal(moneyPagesNote(rows), "/pricing 8 (site 5, out 2, direct 1), /pricing/upgrade 4 (site 3, out 0, direct 1), /sign-up 6 (site 5, out 1, direct 0), "
    + "/sign-in 2 (site 0, out 0, direct 2), /itineraries/preview 1 (site 1, out 0, direct 0), /newsletter 1 (site 0, out 1, direct 0), /seoul/reservations 0 (site 0, out 0, direct 0), "
    + "/seoul/book 0 (site 0, out 0, direct 0), /seoul/book/* 0 (site 0, out 0, direct 0)");
  assert.equal(moneyPagesNote([]), "unknown (RUM empty)");
  assert.equal(moneyPagesNote(null), "unknown");
});

// Push OD2: the paid Seoul concierge counts as payers, revenue and in-person service.
test("concierge: paid outside rows count, own, refunded and unpaid never do", () => {
  const sec = (iso) => Date.parse(iso) / 1000;
  const rows = [
    { email: "guest@example.com", status: "confirmed", amount_cents: 1500, created_at: sec("2026-10-28T00:00:00Z"), paid_at: sec("2026-10-28T01:00:00Z"), confirmed_at: sec("2026-10-29T00:00:00Z") },
    { email: "Guest@example.com", status: "paid", amount_cents: 1500, created_at: sec("2026-10-30T00:00:00Z"), paid_at: sec("2026-10-30T01:00:00Z") },
    { email: "other@example.com", status: "refunded", amount_cents: 1500, created_at: sec("2026-10-25T00:00:00Z"), paid_at: sec("2026-10-25T01:00:00Z"), refunded_at: sec("2026-10-27T00:00:00Z") },
    { email: "late@example.com", status: "pending_payment", amount_cents: 1500, created_at: sec("2026-10-31T00:00:00Z"), paid_at: null },
    { email: "team@localley.io", status: "paid", amount_cents: 1500, created_at: sec("2026-10-31T00:00:00Z"), paid_at: sec("2026-10-31T01:00:00Z") },
    { email: "guest@example.com", status: "confirmed", amount_cents: 1500, created_at: sec("2026-09-20T00:00:00Z"), paid_at: sec("2026-09-20T01:00:00Z"), confirmed_at: sec("2026-09-21T00:00:00Z") },
  ];
  assert.deepEqual(conciergeStats(rows, now), { payers: 1, payersPrev: 1, revenue: 30, revenuePrev: 15, repeat: 1, confirmed: 1, refunded: 1, pending: 1 });
  assert.equal(conciergeStats(null, now), null);
  const out = summarize({ users, sessions: [], subscriptions: [], funnel: [], concierge: rows }, now);
  assert.equal(out.paying_30d, 1);
  assert.equal(out.revenue_30d, 30);
  assert.equal(out.in_person_30d, 1);
  assert.match(out.notes, /concierge 30d .*paid 1 payers USD 30, confirmed 1, refunded 1, unpaid requests 1/);
  // A subscription payer makes revenue unknown (no invoice history), but still counts as a payer.
  const both = summarize({ users, sessions: [], subscriptions: [{ authUserId: "u1", tier: "pro", status: "active", stripeSubscriptionId: "sub_1" }], funnel: [], concierge: rows }, now);
  assert.equal(both.paying_30d, 2);
  assert.equal(both.revenue_30d, null);
  // Unreadable table: unknown, never zero.
  const none = summarize({ users, sessions: [], subscriptions: [], funnel: [], concierge: null }, now);
  assert.equal(none.revenue_30d, null);
  assert.equal(none.in_person_30d, null);
});

test("concierge property: revenue = sum of outside paid/confirmed rows in the window, never negative", () => {
  // Seeded generator, no dependency: this CI step runs before npm install (fast-check is not loadable there).
  let seed = 0x9e3779b9;
  const rnd = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const int = (min, max) => min + Math.floor(rnd() * (max - min + 1));
  for (let run = 0; run < 300; run++) {
    const rows = Array.from({ length: int(0, 30) }, () => ({
      email: pick(["a@example.com", "b@example.com", "team@localley.io", "x@brenkogroup.com"]),
      status: pick(["pending_payment", "paid", "confirmed", "refunded"]),
      amount_cents: int(-100, 5000),
      paid_at: rnd() < 0.2 ? null : int(now / 1000 - 70 * 86400, now / 1000 + 2 * 86400),
    }));
    const s = conciergeStats(rows, now);
    const from = now - 30 * 86_400_000;
    const expect = rows.filter((r) => !isInternal(r.email) && (r.status === "paid" || r.status === "confirmed") && r.paid_at !== null
      && r.paid_at * 1000 >= from && r.paid_at * 1000 < now + 86_400_000).reduce((n, r) => n + Math.max(0, r.amount_cents), 0) / 100;
    assert.equal(s.revenue, expect, `run ${run}`);
    assert.ok(s.revenue >= 0 && s.revenuePrev >= 0);
    assert.ok(s.payers <= rows.length && s.repeat <= s.payers);
  }
});

// Push OD5: subscription money from D1 billing_invoices (live USD, outside owners) joins the concierge money.
test("invoices: live USD outside invoices count; test-mode, own owners and other currencies never do", () => {
  const sec = (iso) => Date.parse(iso) / 1000;
  const rows = [
    { owner_id: "o1", amount_paid: 900, currency: "usd", livemode: 1, paid_at: sec("2026-10-20T00:00:00Z") },
    { owner_id: "o1", amount_paid: 900, currency: "usd", livemode: 1, paid_at: sec("2026-09-20T00:00:00Z") },
    { owner_id: "o2", amount_paid: 1900, currency: "usd", livemode: 0, paid_at: sec("2026-10-21T00:00:00Z") },
    { owner_id: "house-owner", amount_paid: 1900, currency: "usd", livemode: 1, paid_at: sec("2026-10-22T00:00:00Z") },
    { owner_id: "o3", amount_paid: 7900, currency: "usd", livemode: 1, paid_at: sec("2026-10-30T00:00:00Z") },
    { owner_id: "trial", amount_paid: 0, currency: "usd", livemode: 1, paid_at: sec("2026-10-30T00:00:00Z") },
  ];
  assert.deepEqual(invoiceStats(rows, new Set(["house-owner"]), now),
    { invoices: 2, payers: 2, payersPrev: 1, revenue: 88, revenuePrev: 9, repeat: 1, foreign: 0 });
  assert.equal(invoiceStats(null, new Set(), now), null);
  assert.equal(invoiceStats([{ ...rows[0], currency: "eur" }], new Set(), now).foreign, 1);
  assert.equal(INVOICES_SINCE, "2026-12-13");
});

test("invoices in summarize: exact only when the invoice history covers the window", () => {
  const sec = (ms) => ms / 1000;
  const sub = [{ authUserId: "u1", tier: "pro", status: "active", stripeSubscriptionId: "sub_1" }];
  const links = [{ authUserId: "house", ownerId: "house-owner" }];
  // 2027-03-01: both windows start after INVOICES_SINCE, so revenue, prev, repeat and paying_prev are exact.
  const t = Date.parse("2027-03-01T12:00:00Z");
  const day = 86_400_000;
  const inv = [
    { owner_id: "o1", amount_paid: 900, currency: "usd", livemode: 1, paid_at: sec(t - 5 * day) },
    { owner_id: "o1", amount_paid: 900, currency: "usd", livemode: 1, paid_at: sec(t - 35 * day) },
    { owner_id: "house-owner", amount_paid: 1900, currency: "usd", livemode: 1, paid_at: sec(t - 5 * day) },
  ];
  const conc = [{ email: "guest@example.com", status: "paid", amount_cents: 1500, created_at: sec(t - 2 * day), paid_at: sec(t - 2 * day) }];
  const out = summarize({ users, sessions: [], subscriptions: sub, funnel: [], links, concierge: conc, invoices: inv }, t);
  assert.equal(out.revenue_30d, 24);
  assert.equal(out.revenue_prev_30d, 9);
  assert.equal(out.repeat_payers_30d, 1);
  assert.equal(out.paying_prev_30d, 1);
  assert.match(out.notes, /subscription invoices 30d .*1 paid by 1 payers USD 9; prev 30d 1 payers USD 9/);
  // 2026-12-20: history is 7 days old. A subscription payer exists, so revenue is unknown, not concierge-only.
  const early = Date.parse("2026-12-20T12:00:00Z");
  const e = summarize({ users, sessions: [], subscriptions: sub, funnel: [], concierge: [], invoices: [] }, early);
  assert.equal(e.revenue_30d, null);
  assert.equal(e.revenue_prev_30d, null);
  assert.equal(e.repeat_payers_30d, null);
  // No subscription payer: concierge + invoices are the whole money, exact now; prev still unknown.
  const solo = summarize({ users, sessions: [], subscriptions: [], funnel: [], concierge: conc.map((r) => ({ ...r, paid_at: sec(early - day) })), invoices: [] }, early);
  assert.equal(solo.revenue_30d, 15);
  assert.equal(solo.revenue_prev_30d, null);
  // Unreadable invoice table or a foreign currency: unknown, never a partial sum.
  assert.equal(summarize({ users, sessions: [], subscriptions: [], funnel: [], concierge: [], invoices: null }, t).revenue_30d, null);
  const eur = [{ owner_id: "o9", amount_paid: 900, currency: "eur", livemode: 1, paid_at: sec(t - day) }];
  assert.equal(summarize({ users, sessions: [], subscriptions: [], funnel: [], concierge: [], invoices: eur }, t).revenue_30d, null);
});

test("invoices property: revenue = sum of live USD outside invoices in the window, never negative", () => {
  let seed = 0x1234567;
  const rnd = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const int = (min, max) => min + Math.floor(rnd() * (max - min + 1));
  const internal = new Set(["own"]);
  for (let run = 0; run < 300; run++) {
    const rows = Array.from({ length: int(0, 30) }, () => ({
      owner_id: pick(["a", "b", "c", "own"]), amount_paid: int(-100, 20000), currency: pick(["usd", "usd", "USD", "eur"]),
      livemode: pick([0, 1, 1]), paid_at: int(now / 1000 - 70 * 86400, now / 1000 + 2 * 86400),
    }));
    const s = invoiceStats(rows, internal, now);
    const from = now - 30 * 86_400_000;
    const expect = rows.filter((r) => r.livemode === 1 && r.amount_paid > 0 && r.owner_id !== "own" && r.currency.toLowerCase() === "usd"
      && r.paid_at * 1000 >= from && r.paid_at * 1000 < now + 86_400_000).reduce((n, r) => n + Math.max(0, r.amount_paid), 0) / 100;
    assert.equal(s.revenue, expect, `run ${run}`);
    assert.ok(s.revenue >= 0 && s.revenuePrev >= 0 && s.repeat <= s.payers);
  }
});
