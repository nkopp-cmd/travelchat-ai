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
