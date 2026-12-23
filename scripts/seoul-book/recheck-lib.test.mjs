import assert from "node:assert/strict";
import test from "node:test";
import { MAX_HIDE_PER_RUN, STALE_DAYS, acceptNew, applyResult, hideStale, pickOldest, recheck, reportText } from "./recheck-lib.mjs";

const today = "2026-12-23";
const venue = (over = {}) => ({
  slug: "a", nameEn: "A", nameKo: "가", aliases: [], district: "Jongno-gu", category: "hanok", why: "Food.", bookingMethod: "phone-only",
  bookingUrl: null, koreanPhoneRequired: "yes", releaseRule: null, deposit: null, walkIn: null, tips: ["Go early."], priceLevel: "₩10,000",
  sourceUrls: ["https://old.example/a"], checkedAt: "2026-12-17", ...over,
});
const ev = (url = "https://a.example/x") => ({ url, quote: "예약 가능" });
const result = (over = {}) => ({ slug: "a", status: "confirmed", evidence: [ev()], changes: [], ...over });

test("a confirmation needs a live, quoted source and moves only the date and sources", () => {
  const r = applyResult(venue(), result(), { today });
  assert.equal(r.outcome, "confirmed");
  assert.deepEqual(r.venue, venue({ checkedAt: today, sourceUrls: ["https://old.example/a", "https://a.example/x"] }));
  for (const bad of [undefined, result({ evidence: [] }), result({ evidence: [{ url: "http://a.example", quote: "text" }] }),
    result({ evidence: [{ url: "https://a.example", quote: "" }] }), result({ status: "not-found" })]) {
    assert.equal(applyResult(venue(), bad, { today }).venue.checkedAt, "2026-12-17");
  }
  assert.equal(applyResult(venue(), result(), { today, dead: new Set(["https://a.example/x"]) }).outcome, "unconfirmed");
});

test("a change needs its own source, a known value and clean text", () => {
  const change = (field, value, url = "https://a.example/y") => result({ status: "changed", evidence: [], changes: [{ field, value, url, quote: "quoted" }] });
  const ok = applyResult(venue(), change("releaseRule", "Opens on the 1st."), { today });
  assert.equal(ok.outcome, "changed");
  assert.equal(ok.venue.releaseRule, "Opens on the 1st.");
  assert.deepEqual(applyResult(venue(), change("tips", "- One.\nTwo."), { today }).venue.tips, ["One.", "Two."]);
  for (const bad of [change("bookingMethod", "by-owl"), change("bookingUrl", "http://x"), change("releaseRule", "x", "http://a.example"),
    change("nameEn", "B"), change("tips", "")]) assert.deepEqual(applyResult(venue(), bad, { today }).venue, venue());
  assert.equal(applyResult(venue(), change("deposit", "bad words"), { today, textProblems: () => ["bad"] }).outcome, "unconfirmed");
  // International booking while the record still says "Korean number needed" contradicts itself.
  assert.equal(applyResult(venue(), change("bookingMethod", "online-international"), { today }).outcome, "unconfirmed");
});

test("closed needs two different sites", () => {
  const closed = (urls) => result({ status: "closed", evidence: urls.map(ev) });
  assert.equal(applyResult(venue(), closed(["https://a.example/1", "https://www.a.example/2"]), { today }).outcome, "unconfirmed");
  assert.equal(applyResult(venue(), closed(["https://a.example/1", "https://b.example/2"]), { today }).venue.hidden, "closed");
});

test("stale records leave, and a confirmation brings them back", () => {
  const day = (n) => new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);
  const { venues, hidden } = hideStale([venue({ checkedAt: day(STALE_DAYS) }), venue({ slug: "b", checkedAt: day(STALE_DAYS + 1) })], today);
  assert.deepEqual(hidden, ["b"]);
  assert.equal(venues[0].hidden, undefined);
  assert.equal("hidden" in applyResult(venues[1], result(), { today }).venue, false);
});

test("a run that hides too many records is refused", () => {
  const old = (n) => Array.from({ length: n }, (_, i) => venue({ slug: `v${i}`, checkedAt: "2026-01-01" }));
  assert.equal(recheck(old(MAX_HIDE_PER_RUN), [], [], { today }).hidden.length, MAX_HIDE_PER_RUN);
  assert.throws(() => recheck(old(MAX_HIDE_PER_RUN + 1), [], [], { today }), /refused/);
});

test("the oldest records come first, closed ones never", () => {
  const list = [venue({ slug: "new" }), venue({ slug: "old", checkedAt: "2026-11-01" }), venue({ slug: "gone", checkedAt: "2026-01-01", hidden: "closed" })];
  assert.deepEqual(pickOldest(list, 5).map((v) => v.slug), ["old", "new"]);
});

test("a new record needs a proven method, two sites and a new name", () => {
  const raw = (over = {}) => { const { sourceUrls: _s, checkedAt: _c, ...v } = venue({ slug: "n", nameKo: "나" }); return { ...v, evidence: [ev(), ev("https://b.example/z")], ...over }; };
  assert.equal(acceptNew(raw(), [venue()], { today }).venue.checkedAt, today);
  assert.equal("evidence" in acceptNew(raw(), [venue()], { today }).venue, false);
  for (const bad of [{ nameKo: "가" }, { nameKo: "Na" }, { bookingMethod: "unknown" }, { evidence: [ev()] }, { bookingUrl: "http://x" }, { slug: "N N" },
    { bookingMethod: "online-international" }]) assert.ok(acceptNew(raw(bad), [venue()], { today }).reason, JSON.stringify(bad));
});

test("the report names each changed fact with its source", () => {
  const out = recheck([venue()], [venue()], [result({ status: "changed", changes: [{ field: "deposit", value: "₩50,000", url: "https://a.example/y", quote: "deposit" }] })], { today });
  assert.match(reportText({ ...out, left: 1 }), /1 changed[\s\S]*A, deposit: not confirmed -> ₩50,000 \(https:\/\/a\.example\/y\)/);
});
