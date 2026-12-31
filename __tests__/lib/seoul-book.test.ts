import { describe, expect, it } from "vitest";
import { bannedPhrases } from "@/lib/spots/guide";
import { pageEntries, guideEntries } from "@/lib/seo/sitemap";
import {
  SEOUL_BOOK_VENUES, categoryLabel, conciergeHelps, methodTone, queueOnlyVenue, searchText, takesTableBookings, venueBySlug, venueFaq, venuePlanLink, venueTitle, verdict,
} from "@/lib/seoul-book/venues";
import { shareLinks } from "@/lib/seoul-book/share";
// @ts-expect-error -- plain .mjs build script
import { STATIC_PUBLIC_PAGES, seoulBookSlugs } from "../../scripts/cf-static-public-html.mjs";
import data from "@/lib/seoul-book/venues.json";
import { parsePlannerSpotId } from "@/lib/trips/planner-draft";
import { renderToStaticMarkup } from "react-dom/server";
import SeoulBookVenuePage from "@/app/seoul/book/[slug]/page";

const METHODS = ["online-international", "online-korean-only", "phone-only", "walk-in-queue", "waitlist-app", "mixed", "unknown"];

describe("Seoul booking checker data (localley-seoul-book B2)", () => {
  it("share links carry the name, the page URL and the utm tags of the daily report (B11)", () => {
    for (const v of SEOUL_BOOK_VENUES) {
      const links = shareLinks(v);
      expect(links.map((l) => l.channel)).toEqual(["whatsapp", "line", "email"]);
      for (const l of links) {
        const text = new URL(l.href).searchParams.get(l.channel === "email" ? "body" : "text") ?? "";
        expect(text).toContain(v.nameEn);
        expect(text).toContain(`/seoul/book/${v.slug}?utm_source=share&utm_medium=${l.channel}`);
      }
    }
  });

  it("every venue leads to the free planner, and names the venue only when the planner can pin it", () => {
    for (const v of SEOUL_BOOK_VENUES) {
      const { href, label } = venuePlanLink(v);
      const query = new URL(href, "https://www.localley.io").searchParams;
      expect(query.get("city"), v.slug).toBe("Seoul");
      expect(parsePlannerSpotId(query.get("spot")), v.slug).toBe(v.spotId ?? undefined);
      expect(label.includes(v.nameEn), v.slug).toBe(Boolean(v.spotId));
    }
    expect(SEOUL_BOOK_VENUES.some((v) => v.spotId)).toBe(true);
  });

  it("the venue page renders the planner link and keeps the booking link first", async () => {
    for (const slug of ["born-and-bred-seoul", "cafe-onion-anguk", "jinmi-sikdang-mapo"]) {
      const v = venueBySlug(slug)!;
      const html = renderToStaticMarkup(await SeoulBookVenuePage({ params: Promise.resolve({ slug }) }));
      const plan = html.indexOf('data-testid="venue-plan"');
      expect(plan, slug).toBeGreaterThan(html.indexOf('data-testid="venue-verdict"'));
      expect(html, slug).toContain(`href="${venuePlanLink(v).href.replace("&", "&amp;")}"`);
    }
  });

  it("has at least 40 venues with unique kebab-case slugs and a known category", () => {
    expect(SEOUL_BOOK_VENUES.length).toBeGreaterThanOrEqual(40);
    for (const v of SEOUL_BOOK_VENUES) expect(categoryLabel(v.category), v.slug).not.toBe(v.category);
    const slugs = SEOUL_BOOK_VENUES.map((v) => v.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("every search title fits 65 characters with the site name and is unique", () => {
    const titles = SEOUL_BOOK_VENUES.map(venueTitle);
    for (const [i, title] of titles.entries()) {
      expect(`${title} | Localley`.length, title).toBeLessThanOrEqual(65);
      expect(title).toContain(SEOUL_BOOK_VENUES[i].nameEn);
      expect(title).not.toMatch(/Seoul Seoul|Seoul in Seoul/i);
      const method = SEOUL_BOOK_VENUES[i].bookingMethod;
      if (method === "walk-in-queue") expect(title).toContain("No Reservations");
      else if (method === "waitlist-app") expect(title).toContain("Waitlist");
      else if (method !== "unknown") expect(title).toMatch(/ Reservation\b/);
    }
    expect(new Set(titles).size).toBe(titles.length);
    expect(venueTitle({ nameEn: "Mingles", bookingMethod: "online-international", walkIn: null })).toBe("Mingles Seoul Reservation: How to Book");
    expect(venueTitle({ nameEn: "Artist Bakery Anguk", bookingMethod: "mixed", walkIn: "Queue" })).toBe("Artist Bakery Anguk: Reservation and Walk-In Guide");
  });

  it("every record is sourced, dated and never guesses", () => {
    for (const v of SEOUL_BOOK_VENUES) {
      expect(METHODS, v.slug).toContain(v.bookingMethod);
      expect(v.sourceUrls.length, v.slug).toBeGreaterThan(0);
      for (const u of v.sourceUrls) expect(u, v.slug).toMatch(/^https:\/\//);
      if (v.bookingUrl) expect(v.bookingUrl, v.slug).toMatch(/^https:\/\//);
      expect(v.checkedAt, v.slug).toMatch(/^20\d{2}-\d{2}-\d{2}$/);
      expect(v.nameKo, v.slug).toMatch(/[\uac00-\ud7a3]/);
      // An international online path with "Korean phone needed" contradicts itself.
      if (v.bookingMethod === "online-international") expect(v.koreanPhoneRequired, v.slug).not.toBe("yes");
      const text = [v.why, ...v.tips, v.walkIn ?? "", v.releaseRule ?? "", v.deposit ?? ""].join(" ").toLowerCase();
      expect(bannedPhrases(text), v.slug).toEqual([]);
    }
  });
});

describe("Seoul booking checker helpers", () => {
  const base = SEOUL_BOOK_VENUES[0];
  it("sends only the Korean-needed cases to the concierge", () => {
    expect(conciergeHelps({ bookingMethod: "walk-in-queue", koreanPhoneRequired: "unknown" })).toBe(false);
    expect(conciergeHelps({ bookingMethod: "online-international", koreanPhoneRequired: "no" })).toBe(false);
    expect(conciergeHelps({ bookingMethod: "phone-only", koreanPhoneRequired: "yes" })).toBe(true);
    expect(conciergeHelps({ bookingMethod: "online-korean-only", koreanPhoneRequired: "yes" })).toBe(true);
    expect(conciergeHelps({ bookingMethod: "waitlist-app", koreanPhoneRequired: "unknown" })).toBe(false);
    expect(methodTone("online-international")).toBe("easy");
    expect(methodTone("phone-only")).toBe("hard");
  });

  it("a typed name finds a venue only when it takes no table bookings", () => {
    for (const v of SEOUL_BOOK_VENUES) {
      for (const name of [v.nameEn, v.nameKo, ` ${v.nameEn.toUpperCase()}, Seoul`]) {
        expect(queueOnlyVenue(name)?.slug ?? null, name).toBe(takesTableBookings(v) ? null : v.slug);
      }
    }
    expect(queueOnlyVenue("Gold Pig")?.slug).toBe(queueOnlyVenue("Geumdwaeji Sikdang")?.slug);
    for (const other of ["", "!!", "Seoul", "Some Bistro", "London Bagel Museum Dosan"]) expect(queueOnlyVenue(other), other).toBeNull();
  });

  it("FAQ only states facts the record holds", () => {
    const faq = venueFaq({ ...base, koreanPhoneRequired: "unknown", releaseRule: null, walkIn: null });
    expect(faq).toHaveLength(1);
    expect(faq[0].answer).toBe(verdict({ ...base, koreanPhoneRequired: "unknown" }));
    const full = venueFaq({ ...base, koreanPhoneRequired: "no", releaseRule: "1st of the month", walkIn: "Queue at 11:00" });
    expect(full.map((f) => f.question).join("|")).toMatch(/without a Korean phone number.*open.*walk in/);
  });

  it("search text holds the Korean name and aliases in lower case", () => {
    const t = searchText(base);
    expect(t).toContain(base.nameKo.toLowerCase());
    expect(t).toBe(t.toLowerCase());
    expect(venueBySlug(base.slug)).toBe(base);
    expect(venueBySlug("no-such-venue")).toBeNull();
  });
});

describe("Seoul booking checker wiring", () => {
  it("serves the checker and every venue as a static asset", () => {
    // Same set on both sides: a hidden record (closed or stale) has no page and no static route.
    expect(seoulBookSlugs().sort()).toEqual(SEOUL_BOOK_VENUES.map((v) => v.slug).sort());
    const hidden = (data.venues as { slug: string; hidden?: string }[]).filter((v) => v.hidden).map((v) => v.slug);
    for (const slug of hidden) expect(venueBySlug(slug), slug).toBeNull();
    expect(STATIC_PUBLIC_PAGES["/seoul/book"]).toBe("seoul/book.html");
    for (const v of SEOUL_BOOK_VENUES) expect(STATIC_PUBLIC_PAGES[`/seoul/book/${v.slug}`]).toBe(`seoul/book/${v.slug}.html`);
  });

  it("lists the checker and every venue in the guides sitemap, not twice", () => {
    const locs = [...pageEntries(), ...guideEntries()].map((e) => e.loc);
    expect(locs).toContain("https://www.localley.io/seoul/book");
    for (const v of SEOUL_BOOK_VENUES) expect(locs.filter((l) => l.endsWith(`/seoul/book/${v.slug}`))).toHaveLength(1);
  });
});
