import { describe, expect, it, vi } from "vitest";

const ownPhoto = `/media/spot/01234567-89ab-cdef-0123-456789abcdef/${"a".repeat(64)}.webp`;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/viral/events", () => ({
  fetchViralEvent: vi.fn(async (slug: string) => {
    if (slug !== "bieber-seoul-2026-10" && slug !== "seoul-event-with-photo") return null;
    const spots = Array.from({ length: 8 }, () => ({
      spot: { ownPhoto: null as string | null, photos: ["/api/places/photo?name=photo"] },
      note: null,
    }));
    if (slug === "seoul-event-with-photo") spots[1].spot.ownPhoto = ownPhoto;
    return {
      event: { slug, label: "Justin Bieber in Seoul, Oct 2026", citySlug: "seoul", city: "Seoul", person: "Justin Bieber", articleCount: 46, sources: [] },
      spots,
    };
  }),
}));
vi.mock("@/components/spots/spot-card", () => ({ SpotCard: () => null }));
vi.mock("@/components/spots/spot-card-events", () => ({ SpotCardEvents: () => null }));

const { generateMetadata, default: ViralEventPage } = await import("@/app/trending/[slug]/page");
const { renderToStaticMarkup } = await import("react-dom/server");
const { getCityBySlug } = await import("@/lib/cities");

describe("trending event metadata", () => {
  // Push NU1: the plan link sits under the header, before the spot list, and opens the event city.
  it("puts a city plan link above the spot list", async () => {
    const html = renderToStaticMarkup(await ViralEventPage({ params: Promise.resolve({ slug: "bieber-seoul-2026-10" }) }));
    const link = html.indexOf('data-testid="trending-event-plan-trip"');
    expect(link).toBeGreaterThan(-1);
    expect(link).toBeLessThan(html.indexOf('id="viral-spots-heading"'));
    expect(html).toContain('href="/itineraries/new?city=Seoul"');
    expect(html).toContain("Plan a free Seoul trip");
  });

  it("carries event title, canonical, og image and twitter tags", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: "bieber-seoul-2026-10" }) });
    expect(meta.title).toEqual({ absolute: "Justin Bieber in Seoul, Oct 2026 | Localley" });
    expect(meta.alternates?.canonical).toBe("https://www.localley.io/trending/bieber-seoul-2026-10");
    expect(meta.openGraph?.title).toBe("Justin Bieber in Seoul, Oct 2026");
    const cityPhoto = getCityBySlug("seoul")?.heroImage;
    expect(cityPhoto).toBeTruthy();
    expect(meta.openGraph?.images).toEqual([{ url: cityPhoto }]);
    expect(meta.twitter).toMatchObject({ title: "Justin Bieber in Seoul, Oct 2026", images: [cityPhoto] });
    expect(meta.description).toBe("See 8 places from 46 news reports, read the sources, and add places to your trip.");
    expect(meta.openGraph?.description).toBe(meta.description);
    expect(meta.twitter?.description).toBe(meta.description);
  });

  it("uses a stored photo from the event ahead of the city photo", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: "seoul-event-with-photo" }) });
    const url = `https://www.localley.io${ownPhoto}`;
    expect(meta.openGraph?.images).toEqual([{ url }]);
    expect(meta.twitter).toMatchObject({ images: [url] });
  });

  it("keeps an unknown event out of the index", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: "nope" }) });
    expect(meta.robots).toEqual({ index: false });
  });
});
