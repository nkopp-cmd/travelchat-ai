import type { Metadata } from "next";
import { BreadcrumbJsonLd } from "@/components/seo/json-ld";
import { absoluteUrl, pageMeta } from "@/lib/seo/meta";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { StarterGuideLinks } from "@/components/blog/starter-guide-links";
import { FreePlanLink } from "@/components/help/help-plan-link";
import { Flame } from "@/components/ui/icons";
import { fetchViralEvents } from "@/lib/viral/events";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Viral spots",
    description: "Find places that made the news, from where celebrities ate to where they shopped and stayed. Read the original reports.",
    path: "/trending",
    image: absoluteUrl("/share/photo-v2-trending.webp"),
    imageAlt: "Night market street with food stalls under string lights",
  }),
};

// Live public data, edge-cached for 5 minutes (cloudflare/opennext/edge-html-cache.ts).
export const dynamic = "force-dynamic";

export default async function TrendingPage() {
  const events = await fetchViralEvents();
  // Push NU3: the form sat in the last phone screen (y=2395 of 2719); it now follows the first 3 events.
  const signupAfter = Math.min(3, events.length) - 1;
  const signup = <LocalleySignup source="trending" className="my-4" />;
  return (
    <div className="container mx-auto max-w-3xl px-4 pb-24 pt-6 md:pb-10 md:pt-8">
      <BreadcrumbJsonLd items={[{ name: "Home", url: "/" }, { name: "Viral spots", url: "/trending" }]} />
      <PageHeader eyebrow="Viral spots" eyebrowIcon={Flame} title="In the news"
        lede="When a visit goes viral, we find the places and put them on the map. Each event links to its news sources." />
      {/* Push NS2: the plan link sat below the whole event list (2135 px at 390 px); now on the first screen. */}
      <FreePlanLink label="Plan a free trip" testId="trending-plan-trip" />
      {events.length ? (
        <ul className="mt-8 space-y-3">
          {events.map((event, index) => [
            <li key={event.slug} className="rounded-2xl bg-surface shadow-surface">
              <Link prefetch={false} href={`/trending/${event.slug}`} className="block min-h-11 px-5 py-4">
                <span className="block font-semibold">{event.label}</span>
                <span className="mt-1 block text-sm text-muted-foreground">
                  {event.spots.length} {event.spots.length === 1 ? "spot" : "spots"} · {event.articleCount} news {event.articleCount === 1 ? "report" : "reports"}
                </span>
              </Link>
            </li>,
            index === signupAfter ? <li key="newsletter-signup">{signup}</li> : null,
          ])}
        </ul>
      ) : (
        <p className="mt-8 text-muted-foreground">No viral events right now. Check back soon.</p>
      )}
      {events.length ? null : signup}
      <StarterGuideLinks />
    </div>
  );
}
