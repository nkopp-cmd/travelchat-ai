import { gygCityGoHref, type GygGoSource } from "@/lib/booking/gyg";

/**
 * Push GC1: blog readers had no booking link at all. One GetYourGuide city search (tours, food tours, day trips),
 * plain link in the static HTML; the click goes through /go/gyg, which adds our partner id.
 * Push PJ1: a server component (no client chunk, no hydration). The probe counts the /go/gyg 302s from the Worker log
 * by src, so clicks before hydration or with JS blocked are counted too.
 */
export function PostToursLink({ city, placement = "blog" }: { city?: string; placement?: GygGoSource }) {
  if (!city) return null;
  const title = `Tours and day trips in ${city}`;
  return (
    <section aria-labelledby="post-tours" className="mt-10 rounded-2xl bg-surface p-5 shadow-surface">
      <h2 id="post-tours" className="text-xl font-semibold text-foreground">Book a tour in {city}</h2>
      <a
        href={gygCityGoHref(city, placement)}
        target="_blank"
        rel="sponsored nofollow noopener noreferrer"
        data-testid="post-gyg-link"
        className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-raised p-4 text-foreground transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="min-w-0">
          <span className="block font-semibold leading-snug">{title}</span>
          <span className="block text-sm text-muted-foreground">Food tours, guided walks and tickets, compared on GetYourGuide</span>
        </span>
        <span className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground">See tours</span>
      </a>
      <p className="mt-2 text-xs text-muted-foreground">GetYourGuide is our booking partner. It sets prices and availability.</p>
    </section>
  );
}

/**
 * Push PW1: the end box sat 7-11 phone screens down, yet blog readers click it. One compact text link right after
 * the post's first section (src blog-top, counted apart in the probe). Server HTML, no client chunk.
 */
const TOP_LINK_TEST_ID = {
  "blog-top": "post-gyg-top-link",
  "trending-top": "trending-gyg-top-link",
  "city-top": "hub-gyg-top-link",
  "spot-top": "spot-gyg-top-link",
  "az-top": "az-gyg-top-link",
  "help-top": "help-gyg-top-link",
  "beauty-top": "beauty-gyg-top-link",
} as const;

export function PostToursInline({ city, source = "blog-top" }: { city?: string; source?: keyof typeof TOP_LINK_TEST_ID }) {
  if (!city) return null;
  return (
    <p className="mt-4 text-base text-foreground">
      <a
        href={gygCityGoHref(city, source)}
        target="_blank"
        rel="sponsored nofollow noopener noreferrer"
        data-testid={TOP_LINK_TEST_ID[source]}
        className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {source === "beauty-top" ? `Compare ${city} beauty tours →` : `Compare ${city} tours and day trips →`}
      </a>
      <span className="ml-1 text-muted-foreground">On GetYourGuide, our booking partner.</span>
    </p>
  );
}
