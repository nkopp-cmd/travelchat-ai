import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { PostToursInline, PostToursLink } from "@/components/blog/post-tours-link";
import { FreePlanLink } from "@/components/help/help-plan-link";
import { PageHeader } from "@/components/layout/page-header";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { SpotCard } from "@/components/spots/spot-card";
import { SpotCardEvents } from "@/components/spots/spot-card-events";
import { Flame, Newspaper } from "@/components/ui/icons";
import { fetchViralEvent } from "@/lib/viral/events";
import { getCityBySlug } from "@/lib/cities";
import { pageMeta, shareImage } from "@/lib/seo/meta";
import { isOwnSpotPhotoPath } from "@/lib/spots/own-photo";

// Live public data, edge-cached for 5 minutes (cloudflare/opennext/edge-html-cache.ts).
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

const findEvent = cache(fetchViralEvent);

const dateFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function formatDate(date: string | null) {
  const parsed = date ? new Date(`${date}T00:00:00Z`) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? dateFormat.format(parsed) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const data = await findEvent((await params).slug);
  if (!data) return { title: "Viral spots", robots: { index: false } };
  const { event, spots } = data;
  const description = `See ${spots.length} ${spots.length === 1 ? "place" : "places"} from ${event.articleCount} news ${event.articleCount === 1 ? "report" : "reports"}, read the sources, and add places to your trip.`;
  // Reuse a stored photo or the city hub photo to keep share crawlers off the Places photo route.
  const photo = spots.map(({ spot }) => spot.ownPhoto).find((src) => src && isOwnSpotPhotoPath(src));
  const image = shareImage([photo, getCityBySlug(event.citySlug)?.heroImage]);
  return pageMeta({ title: event.label, description, path: `/trending/${event.slug}`, image });
}

export default async function ViralEventPage({ params }: Props) {
  const data = await findEvent((await params).slug);
  if (!data || !data.spots.length) notFound();
  const { event, spots } = data;
  // Push NU1: the planner opens on the event city when it is a live planner city.
  const planCity = getCityBySlug(event.citySlug)?.isEnabled ? getCityBySlug(event.citySlug)?.name : undefined;
  const planHref = planCity ? `/itineraries/new?${new URLSearchParams({ city: planCity })}` : "/itineraries/new";
  const jsonLd = {
    "@context": "https://schema.org", "@type": "ItemList", name: event.label,
    itemListElement: spots.map(({ spot }, index) => ({ "@type": "ListItem", position: index + 1, url: `https://www.localley.io/spots/${spot.id}`, name: spot.name })),
  };

  return (
    <div className="container mx-auto px-4 pb-24 pt-6 md:pb-10 md:pt-8">
      <SpotCardEvents />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <PageHeader eyebrow="Viral spots" eyebrowIcon={Flame} title={event.label}
        lede={event.summary || `The places named in the news about ${event.person} in ${event.city}.`} />
      {/* Push NU1: the only plan path was "Add to trip" on the first card at y=931 on phones; this puts it in the first screen. */}
      <div className="max-w-3xl">
        <FreePlanLink href={planHref} label={planCity ? `Plan a free ${planCity} trip` : "Plan a free trip"} testId="trending-event-plan-trip" />
      </div>
      <section aria-labelledby="viral-spots-heading" className="mt-8">
        <h2 id="viral-spots-heading" className="mb-4 text-[22px] font-semibold tracking-tight">
          {spots.length} {spots.length === 1 ? "spot" : "spots"} in {event.city}
        </h2>
        <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {spots.map(({ spot, note }, index) => (
            <li key={spot.id} className="flex min-w-0 flex-col gap-2">
              {note && <p className="text-sm text-muted-foreground">{note}</p>}
              <SpotCard spot={spot} priority={index === 0} />
              {/* Push PW2: booking step under the first card's plan button (the end box sat 1.5-6.8 phone screens down). */}
              {index === 0 && <PostToursInline city={event.city || undefined} source="trending-top" />}
            </li>
          ))}
        </ul>
      </section>
      {/* Push NW1: the form sat in the last phone screen (y 2219 of 2543); it now follows the spot grid. */}
      <LocalleySignup source="trending-event" city={event.citySlug || undefined}
        heading={`More ${event.city} picks by email`} className="mt-10 max-w-3xl" />
      <section aria-labelledby="viral-sources-heading" className="mt-10 max-w-3xl">
        <h2 id="viral-sources-heading" className="mb-3 flex items-center gap-2 text-lg font-semibold">
          <Newspaper className="h-5 w-5" aria-hidden="true" /> Sources
        </h2>
        <p className="mb-3 text-sm text-muted-foreground">
          We found these places in {event.articleCount} news {event.articleCount === 1 ? "report" : "reports"}. Read the originals:
        </p>
        <ul className="space-y-2">
          {event.sources.map((source) => (
            <li key={source.url} className="text-sm">
              <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary underline-offset-2 hover:underline">
                {source.title}
              </a>
              <span className="text-muted-foreground"> · {source.publisher}{formatDate(source.date) ? ` · ${formatDate(source.date)}` : ""}</span>
            </li>
          ))}
        </ul>
      </section>
      {/* Push TG1: one GetYourGuide city search; /go/gyg adds the partner id at click time. */}
      <div className="max-w-3xl"><PostToursLink city={event.city || undefined} placement="trending" /></div>
    </div>
  );
}
