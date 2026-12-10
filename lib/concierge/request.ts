/**
 * CN1 Seoul table booking concierge (shared/plans/push-localley.md CN1).
 *
 * We sell a booking SERVICE for USD 15: we ask the venue (phone, Catchtable or Naver in Korean) and confirm within
 * 24 h. We never resell a reservation. If we cannot confirm within 48 h of payment, the full fee is refunded
 * automatically. Pure helpers only: form parsing and the refund rule, so they can carry property tests.
 */

export const CONCIERGE_PRICE_CENTS = 1500;
export const CONCIERGE_CURRENCY = "usd";
export const CONCIERGE_KIND = "concierge";
/** Paid and not confirmed for this long -> full automatic refund. */
export const REFUND_AFTER_SECONDS = 48 * 60 * 60;
/** The earliest and latest visit dates we accept, in days from today (Seoul venues open bookings ~30-60 days out). */
export const MIN_LEAD_DAYS = 1;
export const MAX_LEAD_DAYS = 90;
export const TIME_WINDOWS = ["lunch (11-14)", "afternoon (14-17)", "early dinner (17-19)", "dinner (19-21)", "late (21+)"] as const;
export type TimeWindow = (typeof TIME_WINDOWS)[number];

export type ConciergeStatus = "pending_payment" | "paid" | "confirmed" | "refunded";

export interface ConciergeInput {
  venue: string;
  visitDate: string;
  timeWindow: TimeWindow;
  partySize: number;
  note: string | null;
  email: string;
}

export type ConciergeField = "venue" | "date" | "time" | "party" | "email";

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Control characters and angle brackets never reach the table, the admin page or the Telegram line.
const UNSAFE = /[\u0000-\u001f\u007f<>]/g;

function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(UNSAFE, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** YYYY-MM-DD in Seoul time (UTC+9, no DST) for a unix time in seconds. */
export function seoulDate(nowSeconds: number): string {
  return new Date((nowSeconds + 9 * 3600) * 1000).toISOString().slice(0, 10);
}

function dayNumber(date: string): number | null {
  const m = DATE.exec(date);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Reject rollovers such as 2026-02-31.
  return new Date(ms).toISOString().slice(0, 10) === date ? Math.round(ms / 86_400_000) : null;
}

/** Accept a visit date between MIN_LEAD_DAYS and MAX_LEAD_DAYS after today in Seoul. */
export function validVisitDate(date: unknown, nowSeconds: number): date is string {
  if (typeof date !== "string") return false;
  const day = dayNumber(date);
  const today = dayNumber(seoulDate(nowSeconds));
  if (day === null || today === null) return false;
  return day - today >= MIN_LEAD_DAYS && day - today <= MAX_LEAD_DAYS;
}

type FormLike = { get(name: string): unknown };

/** Parse the plain HTML form. Returns the clean input or the first field that is wrong. */
export function parseConciergeForm(form: FormLike, nowSeconds: number):
  { ok: true; input: ConciergeInput } | { ok: false; field: ConciergeField } {
  const venue = cleanText(form.get("venue"), 300);
  if (venue.length < 2) return { ok: false, field: "venue" };
  const visitDate = cleanText(form.get("date"), 10);
  if (!validVisitDate(visitDate, nowSeconds)) return { ok: false, field: "date" };
  const time = cleanText(form.get("time"), 40);
  if (!(TIME_WINDOWS as readonly string[]).includes(time)) return { ok: false, field: "time" };
  const partyRaw = cleanText(form.get("party"), 3);
  const partySize = /^\d{1,2}$/.test(partyRaw) ? Number(partyRaw) : NaN;
  if (!(partySize >= 1 && partySize <= 20)) return { ok: false, field: "party" };
  const email = cleanText(form.get("email"), 254).toLowerCase();
  if (email.length < 3 || !EMAIL.test(email)) return { ok: false, field: "email" };
  const note = cleanText(form.get("note"), 500) || null;
  return { ok: true, input: { venue, visitDate, timeWindow: time as TimeWindow, partySize, note, email } };
}

/** The refund rule: paid, never confirmed, and paid at least REFUND_AFTER_SECONDS ago. */
export function refundDue(row: { status: string; paid_at: number | null; confirmed_at: number | null }, nowSeconds: number): boolean {
  return row.status === "paid" && row.confirmed_at === null && row.paid_at !== null
    && nowSeconds - row.paid_at >= REFUND_AFTER_SECONDS;
}

export const STATUS_TEXT: Record<ConciergeStatus, { title: string; body: string }> = {
  pending_payment: {
    title: "Waiting for payment",
    body: "We have your request, but the payment is not complete. Start again from the reservations page if you closed the payment window.",
  },
  paid: {
    title: "Paid: we are booking your table",
    body: "We contact the restaurant now. You get an email when the table is confirmed, normally within 24 hours. If we cannot confirm it within 48 hours, we refund the full USD 15 automatically.",
  },
  confirmed: {
    title: "Your table is confirmed",
    body: "The details from the restaurant are below and in your email. Please arrive on time: Seoul restaurants often give away a table after 10-15 minutes.",
  },
  refunded: {
    title: "Refunded",
    body: "We could not confirm this table, so we refunded the full USD 15 to your card. Banks show the refund within 5-10 days.",
  },
};

// Answers of POST /api/concierge/request. Static: no request data is shown, the form simply comes back.
export const CONCIERGE_NOTICES = {
  "check-venue": "Please name the restaurant or pop-up (at least 2 characters), or paste its Naver Map or Catchtable link.",
  "check-date": "Please pick a date from tomorrow up to 90 days ahead (Seoul time).",
  "check-time": "Please pick one of the time windows.",
  "check-party": "Please enter a party size from 1 to 20 people.",
  "check-email": "Please check your email address. We send the confirmation there.",
  retry: "We could not start the payment. Please try again in a minute.",
  canceled: "The payment was canceled, and nothing was charged. Your request is still open below if you want to try again.",
  unavailable: "Booking requests are paused for a moment. Please try again later or email hello@localley.io.",
} as const;

const TABLE_CATEGORY = /food|restaurant|dining|cafe|coffee|nightlife|bar|bbq|korean|dessert|bakery/i;
/** CN1 CTA rule: Seoul spots where a table can be booked (food, cafe, nightlife). */
export const conciergeFits = (citySlug: string | null | undefined, category: string | null | undefined) =>
  citySlug === "seoul" && !!category && TABLE_CATEGORY.test(category);
