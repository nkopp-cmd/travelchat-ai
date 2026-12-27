import { cache } from "react";
import { headers } from "next/headers";
import { isPreviewItineraryListCandidate } from "@/lib/app-data/preview-itinerary-list";
import { previewItineraryPage } from "@/lib/app-data/preview-itinerary-page";
import { Button } from "@/components/ui/button";
import {
  Download,
  ArrowLeft,
  MessageSquare,
  Edit2,
} from "@/components/ui/icons";
import { createSupabaseAdmin } from "@/lib/supabase";
import { canReadSourceItinerary } from "@/lib/source-itinerary-access";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ShareDialog } from "@/components/itineraries/share-dialog";
import { PreviewCopyButton } from "@/components/itineraries/preview-copy-button";
import { OwnerEmailPreviewDialog } from "@/components/itineraries/owner-email-preview-dialog";
import { EmailDialog } from "@/components/itineraries/email-dialog";
import { StoryDialog } from "@/components/itineraries/story-dialog";
import { ItineraryMap } from "@/components/itinerary/itinerary-map";
import { ItineraryInsightsPanel } from "@/components/itinerary/itinerary-insights-panel";
import { DayRouteSection } from "@/components/itinerary/day-route-section";
import { TripBookingProvider, TripChecklist } from "@/components/booking/trip-booking";
import { HeroSection } from "@/components/itinerary/hero-section";
import { auth, getPublicSession } from "@/lib/auth/server";
import { getUserTier } from "@/lib/usage-tracking";
import { SubscriptionTier } from "@/lib/subscription";
import { validateCityForItinerary } from "@/lib/cities";
import { getDisplayCity } from "@/lib/city-images";
import { buildItineraryDisplayPayload } from "@/lib/itineraries/display-payload";
import type { Metadata } from "next";
import { SessionSeed } from "@/components/auth/session-seed";

// Type definitions for itinerary data
interface ItineraryActivity {
  name: string;
  nameKo?: string;
  description?: string;
  time?: string;
  duration?: string;
  cost?: string;
  address?: string;
  type?: string;
  category?: string;
  localleyScore?: number;
  image?: string;
}

interface DayPlan {
  day: number;
  theme?: string;
  activities: ItineraryActivity[];
  highlights?: string[];
}

/**
 * Resolve city name — handles "Unknown City" from chat-saved itineraries
 * by trying to extract city from the title using known cities list.
 */
function resolveCity(itinerary: { city: string; title: string }): string {
  if (
    itinerary.city &&
    itinerary.city.toLowerCase() !== "unknown city" &&
    itinerary.city.trim() !== ""
  ) {
    return itinerary.city;
  }
  // Try extracting from title
  const validation = validateCityForItinerary(itinerary.title);
  if (validation.valid && validation.city) return validation.city.name;
  return getDisplayCity(itinerary.city);
}

// Fetch itinerary from Supabase. cache() lets generateMetadata and the page share one query per request.
const getItinerary = cache(async (id: string) => {
  const { userId } = await auth();
  const supabase = createSupabaseAdmin();

  const { data: itinerary, error } = await supabase
    .from("itineraries")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !itinerary) {
    if (error) console.error("Itinerary lookup failed");
    return null;
  }
  if (!canReadSourceItinerary(itinerary, userId)) return null;

  return {
    id: itinerary.id,
    title: itinerary.title,
    subtitle: itinerary.subtitle,
    city: itinerary.city,
    days: itinerary.days,
    activities: itinerary.activities,
    localScore: itinerary.local_score,
    highlights: itinerary.highlights,
    estimatedCost: itinerary.estimated_cost,
    createdAt: itinerary.created_at,
    isPublic: itinerary.is_public === true,
  };
});

// Get user's subscription tier
async function getUserSubscriptionTier(): Promise<SubscriptionTier> {
  try {
    const { userId } = await auth();
    if (!userId) return "free";
    return await getUserTier(userId);
  } catch {
    return "free";
  }
}

// Generate metadata for SEO
export async function generateMetadata({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ data_candidate?: string }>;
}): Promise<Metadata> {
  if (isPreviewItineraryListCandidate((await headers()).get("host"), (await searchParams)?.data_candidate)) {
    return { title: "Your itinerary - Localley", robots: { index: false, follow: false } };
  }
  const { id } = await params;
  const itinerary = await getItinerary(id);

  if (!itinerary) {
    return {
      title: "Itinerary Not Found - Localley",
      description: "The requested itinerary could not be found.",
    };
  }

  const title = `${itinerary.title} - Localley`;
  const description =
    itinerary.highlights && itinerary.highlights.length > 0
      ? `Discover ${itinerary.city} with ${itinerary.days} ${itinerary.days === 1 ? "day" : "days"} of authentic local experiences. ${itinerary.highlights.slice(0, 3).join(" • ")}`
      : `Explore ${itinerary.city} with a ${itinerary.days}-day local itinerary curated by Alley.`;

  const keywords = [
    itinerary.city,
    "travel itinerary",
    "local guide",
    "hidden gems",
    "travel planning",
    ...(itinerary.highlights || []),
  ].join(", ");

  return {
    title,
    description,
    robots: itinerary.isPublic ? undefined : { index: false, follow: false },
    keywords,
    openGraph: {
      title: itinerary.title,
      description,
      type: "website",
      siteName: "Localley",
      images: [
        {
          url: `/api/og?title=${encodeURIComponent(itinerary.title)}&city=${encodeURIComponent(itinerary.city)}&days=${itinerary.days}`,
          width: 1200,
          height: 630,
          alt: itinerary.title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: itinerary.title,
      description,
      images: [
        `/api/og?title=${encodeURIComponent(itinerary.title)}&city=${encodeURIComponent(itinerary.city)}&days=${itinerary.days}`,
      ],
    },
  };
}

export default async function ItineraryViewPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ data_candidate?: string }>;
}) {
  const { id } = await params;
  if (isPreviewItineraryListCandidate((await headers()).get("host"), (await searchParams)?.data_candidate)) {
    const { userId } = await auth();
    let candidate;
    try { candidate = await previewItineraryPage(id, userId); }
    catch {
      return <div role="status" className="rounded-xl p-6">Your itinerary is currently unavailable.</div>;
    }
    if (!candidate || !userId) notFound();
    return <div className="mx-auto w-full max-w-5xl space-y-5 px-3 py-4 sm:px-4">
      <Link href="/itineraries?data_candidate=d1" className="inline-flex min-h-10 items-center text-foreground">
        <ArrowLeft className="mr-2 h-4 w-4" />My trips
      </Link>
      <HeroSection title={candidate.title} subtitle={candidate.subtitle ?? undefined} city={candidate.city}
        days={candidate.days} localScore={candidate.localScore ? candidate.localScore * 10 : undefined}
        highlights={candidate.highlights} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p role="status" className="text-sm text-muted-foreground">Your private itinerary. Public sharing is unavailable.</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href={`/itineraries/${candidate.id}/edit?data_candidate=d1`}>Edit itinerary</Link></Button>
          <Button asChild variant="outline">
            <a href={`/api/itineraries/${candidate.id}/export?data_candidate=d1`} target="_blank" rel="noopener">
              <Download className="mr-2 h-4 w-4" />Export trip
            </a>
          </Button>
          <PreviewCopyButton key={candidate.id} itineraryId={candidate.id} actorId={userId} title={candidate.title} />
          <OwnerEmailPreviewDialog itineraryId={candidate.id} ownerEmail={candidate.ownerEmail} />
        </div>
      </div>
      <ItineraryInsightsPanel insights={candidate.insights} title="Trip notes" />
      <div data-testid="itinerary-day-schedule" className="space-y-4">
        {candidate.dailyPlans.map((day, index) => <DayRouteSection key={day.day} dayPlan={day}
          dayIndex={index} city={candidate.city} userTier="free" />)}
        {!candidate.dailyPlans.length && <p>No activities planned yet.</p>}
      </div>
    </div>;
  }
  const [itinerary, userTier] = await Promise.all([
    getItinerary(id),
    getUserSubscriptionTier(),
  ]);

  if (!itinerary) {
    notFound();
  }

  // Resolve city name (handles "Unknown City" from chat-saved itineraries)
  const displayCity = resolveCity(itinerary);

  const { dailyPlans: dailyPlansForDisplay, insights: itineraryInsights } =
    buildItineraryDisplayPayload<DayPlan>(itinerary.activities);

  // Prepare JSON-LD structured data
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "TouristTrip",
    name: itinerary.title,
    description:
      itinerary.highlights && itinerary.highlights.length > 0
        ? itinerary.highlights.join(", ")
        : `A ${itinerary.days}-day travel itinerary for ${itinerary.city}`,
    touristType: "Local experiences",
    itinerary:
      dailyPlansForDisplay.map((day: DayPlan) => ({
        "@type": "TouristAttraction",
        name: day.theme || `Day ${day.day}`,
        description:
          day.activities?.map((a: ItineraryActivity) => a.name).join(", ") ||
          "",
      })) || [],
  };

  // Private, no-store page: hand the already validated session to the client store.
  const sessionSeed = await getPublicSession();
  return (
    <>
      <SessionSeed session={sessionSeed} />
      {/* JSON-LD Structured Data */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />

      <div className="mx-auto w-full max-w-5xl space-y-5 px-3 pb-8 pt-3 sm:px-4 sm:pb-10 md:space-y-6 md:px-0 md:pt-0">
        {/* Back Button */}
        <Link
          href="/itineraries"
          className="inline-flex min-h-10 items-center rounded-full bg-raised px-3 text-sm font-medium text-foreground transition hover:bg-overlay"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          My trips
        </Link>

        {/* Hero Section */}
        <HeroSection
          title={itinerary.title}
          subtitle={itinerary.subtitle}
          city={displayCity}
          days={itinerary.days}
          localScore={
            itinerary.localScore ? itinerary.localScore * 10 : undefined
          }
          highlights={itinerary.highlights}
          className="overflow-hidden rounded-2xl"
        />

        {/* Action Bar */}
        <div className="flex gap-2 overflow-x-auto rounded-2xl bg-surface p-2 backdrop-blur-xl md:flex-wrap md:overflow-visible">
          <Link href={`/itineraries/${itinerary.id}/edit`} className="shrink-0">
            <Button
              variant="outline"
              size="sm"
              className="h-10 shrink-0 gap-2 rounded-xl bg-raised hover:bg-raised"
            >
              <Edit2 className="h-4 w-4" />
              Edit
            </Button>
          </Link>
          <Link
            href={`/dashboard?itinerary=${itinerary.id}&title=${encodeURIComponent(itinerary.title)}&city=${encodeURIComponent(displayCity)}&days=${itinerary.days}`}
            className="shrink-0"
          >
            <Button
              size="sm"
              className="h-10 shrink-0 gap-2 whitespace-nowrap rounded-xl"
            >
              <MessageSquare className="h-4 w-4" />
              Revise with Alley
            </Button>
          </Link>
          <a
            href={`/api/itineraries/${itinerary.id}/export`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0"
          >
            <Button
              variant="outline"
              size="sm"
              className="h-10 shrink-0 gap-2 rounded-xl bg-raised hover:bg-raised"
            >
              <Download className="h-4 w-4" />
              Export
            </Button>
          </a>
          <ShareDialog
            itineraryId={itinerary.id}
            itineraryTitle={itinerary.title}
          />
          <EmailDialog
            itineraryId={itinerary.id}
            itineraryTitle={itinerary.title}
          />
          <StoryDialog
            itineraryId={itinerary.id}
            itineraryTitle={itinerary.title}
            totalDays={itinerary.days}
            city={displayCity}
            dailyPlans={dailyPlansForDisplay}
          />
        </div>

        {/* Interactive Map */}
        <div className="space-y-4">
          {dailyPlansForDisplay.length > 0 && (
            <ItineraryMap
              city={displayCity}
              dailyPlans={dailyPlansForDisplay}
              userTier={userTier}
            />
          )}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_312px] lg:items-start">
          {/* Itinerary-level Tips */}
          <aside
            className="order-2 lg:order-2 lg:sticky lg:top-24"
            data-testid="itinerary-trip-notes"
          >
            <ItineraryInsightsPanel
              insights={itineraryInsights}
              title="Trip notes"
              description="Useful local context, transport notes, and practical details for the whole trip."
              className="bg-surface"
            />
          </aside>

          {/* Daily Plans */}
          <div
            className="order-1 space-y-4 sm:space-y-5 lg:order-1"
            data-testid="itinerary-day-schedule"
          >
            <div className="flex flex-col gap-1 px-1 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Day schedule
                </p>
                <h2 className="text-xl font-bold leading-tight text-foreground sm:text-2xl">
                  Route by day
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">
                {dailyPlansForDisplay.length}{" "}
                {dailyPlansForDisplay.length === 1 ? "route day" : "route days"}
              </p>
            </div>
            {dailyPlansForDisplay.length > 1 && (
              <nav aria-label="Jump to day" data-testid="itinerary-day-jump">
                <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  {dailyPlansForDisplay.map((dayPlan: DayPlan, dayIndex: number) => (
                    <li key={dayIndex} className="shrink-0">
                      <a
                        href={`#day-${dayIndex + 1}`}
                        className="inline-flex min-h-11 items-center rounded-full bg-raised px-4 text-sm font-semibold text-foreground hover:bg-overlay focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        Day {dayPlan.day || dayIndex + 1}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
            <TripBookingProvider
              city={displayCity}
              days={dailyPlansForDisplay.map((dayPlan: DayPlan) =>
                (dayPlan.activities || []).map((a) => ({ name: a.name, category: a.category, type: a.type, cost: a.cost })),
              )}
            >
              {dailyPlansForDisplay.map((dayPlan: DayPlan, dayIndex: number) => (
                <DayRouteSection
                  key={dayIndex}
                  dayPlan={dayPlan}
                  dayIndex={dayIndex}
                  city={displayCity}
                  userTier={userTier}
                />
              ))}
              <TripChecklist itineraryId={itinerary.id} />
            </TripBookingProvider>

            {/* Fallback if no activities */}
            {dailyPlansForDisplay.length === 0 && (
              <div className="rounded-2xl bg-raised p-6 text-center text-muted-foreground backdrop-blur-xl">
                No activities planned yet. Start exploring!
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <section className="rounded-2xl bg-raised p-4 backdrop-blur-xl sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="font-semibold">Ready to use this trip?</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Share it, send it, or export a clean copy for the road.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ShareDialog
                itineraryId={itinerary.id}
                itineraryTitle={itinerary.title}
              />
              <EmailDialog
                itineraryId={itinerary.id}
                itineraryTitle={itinerary.title}
              />
              <StoryDialog
                itineraryId={itinerary.id}
                itineraryTitle={itinerary.title}
                totalDays={itinerary.days}
                city={displayCity}
                dailyPlans={dailyPlansForDisplay}
              />
              <a
                href={`/api/itineraries/${itinerary.id}/export`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button className="gap-2 rounded-xl bg-primary text-primary-foreground">
                  <Download className="h-4 w-4" />
                  Download PDF
                </Button>
              </a>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
