// @vitest-environment node
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CONCIERGE_NOTICES, MAX_LEAD_DAYS, MIN_LEAD_DAYS, REFUND_AFTER_SECONDS, TIME_WINDOWS,
  conciergeFits, parseConciergeForm, refundDue, seoulDate, validVisitDate,
} from "@/lib/concierge/request";

const NOW = Date.UTC(2026, 11, 10, 3, 0, 0) / 1000; // 2026-12-10 12:00 Seoul
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const plusDays = (n: number) => new Date(Date.UTC(2026, 11, 10 + n)).toISOString().slice(0, 10);
const good = { venue: "Mingles", date: plusDays(3), time: "dinner (19-21)", party: "2", email: "Guest@Example.com" };

describe("parseConciergeForm", () => {
  it("accepts a normal request and cleans it", () => {
    const r = parseConciergeForm(form({ ...good, note: "  nut <b>allergy</b> " }), NOW);
    expect(r).toEqual({ ok: true, input: { venue: "Mingles", visitDate: plusDays(3), timeWindow: "dinner (19-21)", partySize: 2, note: "nut  b allergy /b".replace(/\s+/g, " "), email: "guest@example.com" } });
  });

  it("names every bad field, and every named field has a notice page", () => {
    for (const [field, patch] of [["venue", { venue: "x" }], ["date", { date: plusDays(0) }], ["time", { time: "noon" }], ["party", { party: "21" }], ["email", { email: "nope" }]] as const) {
      const r = parseConciergeForm(form({ ...good, ...patch }), NOW);
      expect(r).toEqual({ ok: false, field });
      expect(CONCIERGE_NOTICES).toHaveProperty(`check-${field}`);
    }
  });

  it("property: accepted output never holds control characters or angle brackets and stays in bounds", () => {
    fc.assert(fc.property(fc.string({ maxLength: 400 }), fc.string({ maxLength: 600 }), fc.integer({ min: -5, max: 40 }),
      fc.integer({ min: -10, max: 120 }), fc.constantFrom(...TIME_WINDOWS, "x"), (venue, note, party, lead, time) => {
        const r = parseConciergeForm(form({ ...good, venue, note, party: String(party), date: plusDays(lead), time }), NOW);
        if (!r.ok) return;
        const i = r.input;
        expect(i.venue).not.toMatch(/[\u0000-\u001f\u007f<>]/);
        expect(i.note ?? "").not.toMatch(/[\u0000-\u001f\u007f<>]/);
        expect(i.venue.length).toBeGreaterThanOrEqual(2);
        expect(i.venue.length).toBeLessThanOrEqual(300);
        expect((i.note ?? "").length).toBeLessThanOrEqual(500);
        expect(i.partySize).toBeGreaterThanOrEqual(1);
        expect(i.partySize).toBeLessThanOrEqual(20);
        expect(lead).toBeGreaterThanOrEqual(MIN_LEAD_DAYS);
        expect(lead).toBeLessThanOrEqual(MAX_LEAD_DAYS);
        expect(TIME_WINDOWS).toContain(i.timeWindow);
      }));
  });
});

describe("validVisitDate", () => {
  it("uses Seoul time: 23:30 UTC is already the next day in Seoul", () => {
    const late = Date.UTC(2026, 11, 10, 23, 30) / 1000;
    expect(seoulDate(late)).toBe("2026-12-11");
    expect(validVisitDate("2026-12-11", late)).toBe(false);
    expect(validVisitDate("2026-12-12", late)).toBe(true);
  });
  it("rejects rollover dates", () => {
    expect(validVisitDate("2027-02-31", NOW)).toBe(false);
    expect(validVisitDate("2026-12-1", NOW)).toBe(false);
  });
});

describe("refundDue", () => {
  it("property: due exactly when paid, unconfirmed and 48 h or more after payment", () => {
    fc.assert(fc.property(fc.constantFrom("pending_payment", "paid", "confirmed", "refunded"),
      fc.option(fc.integer({ min: 0, max: 2_000_000_000 })), fc.option(fc.integer({ min: 0, max: 2_000_000_000 })),
      fc.integer({ min: 0, max: 2_000_000_000 }), (status, paid_at, confirmed_at, now) => {
        const due = refundDue({ status, paid_at, confirmed_at }, now);
        expect(due).toBe(status === "paid" && confirmed_at === null && paid_at !== null && now - paid_at >= REFUND_AFTER_SECONDS);
        if (due) expect(now - (paid_at as number)).toBeGreaterThanOrEqual(48 * 3600);
      }));
  });
});

describe("conciergeFits", () => {
  it("shows the CTA only on Seoul food, cafe and nightlife spots", () => {
    expect(conciergeFits("seoul", "Food & Dining")).toBe(true);
    expect(conciergeFits("seoul", "Nightlife & Bars")).toBe(true);
    expect(conciergeFits("seoul", "Cafe")).toBe(true);
    expect(conciergeFits("seoul", "Museum")).toBe(false);
    expect(conciergeFits("tokyo", "Food")).toBe(false);
    expect(conciergeFits(null, "Food")).toBe(false);
  });
});
