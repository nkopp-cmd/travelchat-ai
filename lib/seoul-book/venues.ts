import data from "./venues.json";

/**
 * Seoul booking checker (shared/plans/localley-seoul-book.md B1-B3): verified, dated answers to "how do I get a
 * table at <restaurant>?". Records come from public sources (official site, Catchtable, Michelin, VisitKorea) and are
 * rechecked weekly by scripts/seoul-book/recheck.mjs; a fact we could not confirm stays null/"unknown" and the page says "not confirmed".
 */
import type { BookingMethod } from "./methods";
export { METHOD_LABEL, methodTone, type BookingMethod } from "./methods";

export type SeoulBookVenue = {
  slug: string;
  nameEn: string;
  nameKo: string;
  aliases: string[];
  district: string;
  category: string;
  why: string;
  bookingMethod: BookingMethod;
  bookingUrl: string | null;
  koreanPhoneRequired: "yes" | "no" | "unknown";
  releaseRule: string | null;
  deposit: string | null;
  walkIn: string | null;
  tips: string[];
  priceLevel: string;
  sourceUrls: string[];
  checkedAt: string;
  /** Localley spot id when the venue is also a spot page (B8). */
  spotId?: string | null;
  /** Set by the weekly recheck: closed, or not confirmed for 42 days. A hidden record has no page and no list entry. */
  hidden?: "stale" | "closed";
};

export const SEOUL_BOOK_PATH = "/seoul/book";
export const SEOUL_BOOK_VENUES: readonly SeoulBookVenue[] = (data.venues as SeoulBookVenue[])
  .filter((v) => !v.hidden).sort((a, b) => a.nameEn.localeCompare(b.nameEn));
export const SEOUL_BOOK_CHECKED = SEOUL_BOOK_VENUES.reduce((max, v) => (v.checkedAt > max ? v.checkedAt : max), "");

const CATEGORY_LABEL: Record<string, string> = {
  "fine-dining": "Fine dining", "bbq-casual": "Casual Korean", "bakery-cafe-dessert": "Bakery & cafe", "walk-in-classic": "Walk-in classic",
  hanok: "Hanok dining", "korean-bbq": "Korean BBQ", "bib-gourmand": "Michelin Bib Gourmand", "michelin-selected": "Michelin selected", viral: "Viral food spot",
};
export const categoryLabel = (category: string) => CATEGORY_LABEL[category] ?? category;

export const venuePath = (slug: string) => `${SEOUL_BOOK_PATH}/${slug}`;
export const venueBySlug = (slug: string) => SEOUL_BOOK_VENUES.find((v) => v.slug === slug) ?? null;
/** B8: the checked venue that is this Localley spot (venues.json spotId), if any. */
export const venueForSpot = (spotId: string | null | undefined) =>
  (spotId ? SEOUL_BOOK_VENUES.find((v) => v.spotId === spotId) : undefined) ?? null;

/** Free planner link of a venue page. Only a venue that is a Localley spot can be named: the planner pins it in the plan. */
export function venuePlanLink(v: Pick<SeoulBookVenue, "nameEn" | "spotId">): { href: string; label: string } {
  return v.spotId
    ? { href: `/itineraries/new?${new URLSearchParams({ spot: v.spotId, city: "Seoul" })}`, label: `Plan a free Seoul day with ${v.nameEn}` }
    : { href: "/itineraries/new?city=Seoul", label: "Plan the rest of your Seoul day for free" };
}

/** A same-day queue or waitlist has no table to reserve, so no service can book one ahead. */
export function takesTableBookings(v: Pick<SeoulBookVenue, "bookingMethod">): boolean {
  return v.bookingMethod !== "walk-in-queue" && v.bookingMethod !== "waitlist-app";
}

/** The $15 concierge helps where a foreigner needs Korean: phone-only, Korean-only online, mixed or unknown paths. */
export function conciergeHelps(v: Pick<SeoulBookVenue, "bookingMethod" | "koreanPhoneRequired">): boolean {
  if (!takesTableBookings(v)) return false;
  if (v.bookingMethod === "online-international" && v.koreanPhoneRequired === "no") return false;
  return true;
}

const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/^(?:seoul)+|(?:seoul)+$/g, "");
const venueNames = (v: SeoulBookVenue) => [v.nameEn, v.nameKo, ...v.aliases].map(nameKey);

/**
 * The checked venue a visitor typed on the paid form, only when it takes no table bookings. Whole names only: another
 * branch ("London Bagel Museum Dosan") or a name shared with a bookable venue never matches, so no valid request is lost.
 */
export function queueOnlyVenue(typed: string): SeoulBookVenue | null {
  const key = nameKey(typed);
  if (!key) return null;
  const hits = SEOUL_BOOK_VENUES.filter((v) => venueNames(v).includes(key));
  return hits.length > 0 && !hits.some(takesTableBookings) ? hits[0] : null;
}

/** Fragment of the "nothing was charged" note on a venue page (shown with :target, no JS). */
export const NO_BOOKING_ANCHOR = "no-booking-needed";

/** One-line answer at the top of a venue page. */
export function verdict(v: SeoulBookVenue): string {
  const phone = v.koreanPhoneRequired === "yes" ? " You need a Korean phone number for it."
    : v.koreanPhoneRequired === "no" ? " You do not need a Korean phone number." : "";
  switch (v.bookingMethod) {
    case "online-international": return `Book ${v.nameEn} online through its international booking page.${phone}`;
    case "online-korean-only": return `${v.nameEn} takes online bookings only through Korean apps.${phone}`;
    case "phone-only": return `${v.nameEn} takes bookings by phone in Korean.${phone}`;
    case "walk-in-queue": return `${v.nameEn} takes no bookings: walk in and queue.`;
    case "waitlist-app": return `${v.nameEn} uses a waitlist: join it on the app or at the door.${phone}`;
    case "mixed": return `${v.nameEn} has more than one way in; the easiest is below.${phone}`;
    default: return `We could not confirm how ${v.nameEn} takes bookings.`;
  }
}

/** Lower-case search text: English and Korean names, aliases, district and category. */
export function searchText(v: SeoulBookVenue): string {
  return [v.nameEn, v.nameKo, ...v.aliases, v.district, categoryLabel(v.category)].join(" ").toLowerCase().replace(/\s+/g, " ").trim();
}

export function sourceHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** Visible FAQ + FAQPage JSON-LD of a venue page. Only facts we hold; no guessed answers. */
export function venueFaq(v: SeoulBookVenue): { question: string; answer: string }[] {
  const faq = [
    { question: `How do I book ${v.nameEn} in Seoul?`, answer: verdict(v) },
  ];
  if (v.koreanPhoneRequired === "no" || (v.koreanPhoneRequired === "yes" && takesTableBookings(v))) {
    faq.push({
      question: `Can I book ${v.nameEn} without a Korean phone number?`,
      answer: v.koreanPhoneRequired === "no"
        ? "Yes. The booking path above works with a foreign phone number or email."
        : "Not on your own. The booking path needs a Korean phone number; Localley can book it for you in Korean for USD 15, refunded if we cannot confirm.",
    });
  }
  if (v.releaseRule) faq.push({ question: `When do ${v.nameEn} reservations open?`, answer: v.releaseRule });
  if (v.walkIn) faq.push({ question: `Can I walk in at ${v.nameEn}?`, answer: v.walkIn });
  return faq;
}

/** Longest page title before " | Localley" that still fits the 65-character limit. */
export const VENUE_TITLE_MAX = 54;

/**
 * Search title. People search "<name> seoul reservation" (GSC 2026-12), so the title says what is true for the venue:
 * reservations where it takes them, "No Reservations" for a queue, "Waitlist" for a waitlist. The H1 shows the Korean name.
 */
export function venueTitle(v: Pick<SeoulBookVenue, "nameEn" | "bookingMethod" | "walkIn">): string {
  const name = v.nameEn;
  const place = /\bseoul\b/i.test(name) ? name : `${name} Seoul`;
  const byMethod: Partial<Record<BookingMethod, string[]>> = {
    "walk-in-queue": [`${place}: No Reservations, How to Queue`, `${name}: No Reservations, How to Queue`, `${name}: No Reservations`],
    "waitlist-app": [`${place} Waitlist: How to Get a Table`, `${name} Waitlist: How to Get a Table`, `${name} Waitlist`],
    unknown: [`How to Book ${name} in Seoul`, `How to Book ${name}`],
  };
  // "mixed" with a walk-in path: the queue can be the main way in, so the title names both.
  if (v.bookingMethod === "mixed" && v.walkIn) {
    byMethod.mixed = [`${place}: Reservation and Walk-In Guide`, `${name}: Reservation and Walk-In Guide`, `${name}: Reservation or Walk-In`, `${name}: Reservation Guide`];
  }
  const candidates = byMethod[v.bookingMethod]
    ?? [`${place} Reservation: How to Book`, `${name} Reservation: How to Book`, `${name} Reservation`];
  return candidates.find((title) => title.length <= VENUE_TITLE_MAX) ?? `Book ${name}`;
}
