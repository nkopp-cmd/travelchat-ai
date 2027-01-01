import { notFound } from "next/navigation";
import { communityPublic } from "@/lib/community/access";
import { DriverCardDialog, DriverCardLink } from "@/components/spots/driver-card";
import { SpotEventLink } from "@/components/spots/spot-event-link";
import { headers } from "next/headers";
import { LocalleyScale } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MapPin, Clock, Clock3, Navigation, ArrowLeft, Flame, DollarSign, Utensils, UserRound } from "@/components/ui/icons";
import Link from "next/link";
import { createSupabaseAdmin } from "@/lib/supabase";
import { dataBackend } from "@/lib/app-data/backend";
import { d1CommunitySubmission, d1RelatedSpotSources, d1SpotSource } from "@/lib/spots/d1-queries";
import { cardPhotoCredits, cardSpotPhotos, directSpotPhotos, type StoredSpotPhoto } from "@/lib/spots/own-photo";
import { SpotInteractions } from "@/components/spots/spot-interactions";
import { SpotActivities } from "@/components/spots/spot-activities";
import { gygPartnerId, gygSpotLink } from "@/lib/booking/gyg";
import { LazyReviewList } from "@/components/spots/lazy-review-list";
import { LazySpotRoom } from "@/components/spots/lazy-spot-room";
import { SpotChatButton } from "@/components/spots/spot-room-sheet";
import { VenueHeroPhoto, VenuePhotoThumbnails, VenueCardPhoto } from "@/components/spots/spot-photo-image";
import { VenuePhotoProvider, type DirectPhotoCredit } from "@/components/spots/venue-photo-provider";
import { SpotDetailMap } from "@/components/spots/spot-detail-map";
import { SpotJsonLd, BreadcrumbJsonLd, FAQJsonLd } from "@/components/seo/json-ld";
import { pageMeta, shareImage } from "@/lib/seo/meta";
import { spotMetaDescription, spotPageTitle } from "@/lib/seo/spot-card";
import { spotSearchSnippet } from "@/lib/seo/spot-search-snippets";
import { normalizeSpotPhotos } from "@/lib/spots/transform";
import { spotPlanLink } from "@/lib/spots/plan-link";
import { summarizeSpotPhotos } from "@/lib/place-images";
import {
  inferSpotContextCity,
  inferSpotContextCitySlug,
} from "@/lib/spots/city-context";
import { getSpotCoordinateValues } from "@/lib/spots/coordinates";
import {
  buildSpotDirectionsUrl,
  getSpotDirectionsSearchText,
  isKoreanLocation,
} from "@/lib/spots/map-links";
import { countRealDisplaySpotPhotos } from "@/lib/spots/display-images";
import {
  compareRelatedSpotCandidates,
  formatRelatedSpotDistance,
  getSpotDistanceKm,
} from "@/lib/spots/proximity";
import {
  applyPublicSpotVisibilityFilters,
  canOpenPublicSpotPage,
  shouldShowPublicSpot,
} from "@/lib/spots/public-quality";
import {
  getSpotBestTime,
  getTrustedSpotGooglePlaceId,
  normalizeLocalleyScore,
  normalizeLocalPercentage,
  normalizeSpotTips,
} from "@/lib/spots/detail-normalization";
import { mergeSpotSources, normalizeSourceUrls, publicTips } from "@/lib/spots/guide";
import { splitDescriptionLinks } from "@/lib/spots/description-links";
import { readSpotGuide } from "@/lib/spots/guide-store";
import { hasSearchDemand, isSpotIndexable } from "@/lib/seo/spot-indexable";
import { cityDirectory } from "@/lib/spots/city-directory-store";
import { beautyLandingLink } from "@/lib/seo/category-landing";
import { logRenderTimings, timed } from "@/lib/render-timing";
import { nearestEntries, nextInDirectory } from "@/lib/spots/city-directory";
import { indexableSpotTest } from "@/lib/seo/sitemap-spots";
import { spotIntro } from "@/lib/seo/spot-intro";
import { cache } from "react";
import { fetchSpotViralMentions } from "@/lib/viral/events";
import { viralMentionMonth } from "@/lib/viral/feed";
import type { Metadata } from "next";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { ConciergeCta } from "@/components/concierge/concierge-cta";
import { conciergeFits } from "@/lib/concierge/request";
import { PricingLineLink } from "@/components/seo/pricing-line";
import { PreviewSaveSpotButton } from "@/components/spots/preview-save-spot-button";
import { previewSavedSpotActor } from "@/lib/app-data/preview-saved-spot-actor";
import { previewSpotPageData } from "@/lib/app-data/preview-spot-page";
import { plannerCities } from "@/lib/cities-catalog";
import { getCityBySlug } from "@/lib/cities";
import { BookNear } from "@/components/booking/book-near";
import { SpotJournalLinks } from "@/components/blog/spot-journal-links";
import { PostToursInline } from "@/components/blog/post-tours-link";
import { CLINIC_PAGE_NOTE, isClinicRow } from "@/lib/spots/clinic-register.mjs";

const LIQUID_CARD =
  "rounded-lg bg-surface/[0.86] backdrop-blur-xl";

interface RelatedSpot {
  id: string;
  name: string;
  address: string;
  category: string;
  localleyScore: LocalleyScale;
  localPercentage: number;
  distanceKm: number | null;
  distanceLabel: string;
  directPhotos: string[];
  photoCredits: DirectPhotoCredit[];
}

// Helper to parse multi-language fields
function getName(
  field: string | Record<string, string> | null | undefined,
): string {
  if (typeof field === "object" && field !== null) {
    return field.en || Object.values(field)[0] || "";
  }
  return field || "";
}


function getSpotContextCity(
  spot: NonNullable<Awaited<ReturnType<typeof getSpot>>>,
): string {
  const inferredCity = inferSpotCity(spot);
  if (inferredCity) return inferredCity;

  const addressParts = spot.location.address
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  return addressParts.at(-1) || spot.location.address;
}


function inferSpotCity(
  spot: NonNullable<Awaited<ReturnType<typeof getSpot>>>,
): string | null {
  return inferSpotContextCity({
    name: spot.name,
    address: spot.location.address,
    lat: spot.location.lat,
    lng: spot.location.lng,
  });
}

function inferSpotCitySlug(
  spot: NonNullable<Awaited<ReturnType<typeof getSpot>>>,
): string | null {
  return inferSpotContextCitySlug({
    name: spot.name,
    address: spot.location.address,
    lat: spot.location.lat,
    lng: spot.location.lng,
  });
}


function getPrimaryArea(address: string, city: string): string {
  const parts = address
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  const district = parts.find(
    (part) =>
      /\b(gu|ku|dong|machi|cho|ward|district|neighborhood|neighbourhood|bukit|soi|road|street|lane)\b/i.test(
        part,
      ) || /[가-힣]+(구|동|로|길)$/.test(part),
  );

  if (district && !/^\d/.test(district)) return district;

  const namedArea = parts.find(
    (part) => part.toLowerCase() !== city.toLowerCase() && !/^\d/.test(part),
  );

  return namedArea || city;
}


/** The one directions button on the page (content-first item 1): Kakao Map in Korea, Google Maps elsewhere. */
function GetDirectionsButton({
  spot,
}: {
  spot: NonNullable<Awaited<ReturnType<typeof getSpot>>>;
}) {
  const directionsUrl = buildSpotDirectionsUrl({
    name: spot.name,
    address: spot.location.address,
    lat: spot.location.lat,
    lng: spot.location.lng,
    googlePlaceId: spot.googlePlaceId,
  });
  const isKorea = isKoreanLocation(spot.location.address);
  // The accessible name starts with the visible text (WCAG 2.5.3 label in name).
  const directionsLabel = isKorea ? "Directions in Kakao Map" : "Directions in Google Maps";

  return (
    <Button asChild className="h-12 w-full rounded-xl text-base shadow-lg" size="lg">
      <SpotEventLink
        spotId={spot.id}
        event="directions"
        data-testid="spot-directions-link"
        href={directionsUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${directionsLabel} to ${spot.name}`}
      >
        <Navigation className="mr-2 h-5 w-5" />
        {directionsLabel}
      </SpotEventLink>
    </Button>
  );
}

function formatUpdated(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function FactRow({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg bg-raised p-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="text-sm leading-6 text-foreground">{value}</p>
      </div>
    </div>
  );
}

async function previewSpotPageCandidate(searchParams: Promise<{ data_candidate?: string }>) {
  const [query, requestHeaders] = await Promise.all([searchParams, headers()]);
  return query.data_candidate === "d1"
    && requestHeaders.get("host") === "localley-next-preview.nkopp.workers.dev"
    && process.env.AUTH_MAIL_MODE === "outbox"
    && process.env.SUPABASE_READ_ONLY === "true";
}

async function getSpotSourceSupabase(id: string) {
  const supabase = createSupabaseAdmin();

  const { data: spot, error } = await supabase
    .from("spots")
    .select("*")
    .eq("id", id)
    .single();

  if (error && error.code !== "PGRST116") {
    throw new Error(`Could not load spot: ${error.message}`);
  }

  if (!spot) {
    return { spot: null, communitySubmission: null };
  }

  const { data: primaryCommunitySubmission, error: primaryCommunityError } = await supabase
    .from("social_spot_submissions")
    .select("contributor_credit, platform, status, created_at, research_summary, canonical_url, research")
    .eq("spot_id", id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (primaryCommunityError) {
    console.error("[spot-detail] Primary community provenance unavailable:", primaryCommunityError.message);
  }

  let communitySubmission = primaryCommunitySubmission;
  if (!communitySubmission) {
    const { data: candidateCommunitySubmission, error: candidateCommunityError } = await supabase
      .from("social_spot_submissions")
      .select("contributor_credit, platform, status, created_at, research_summary, canonical_url, research")
      .contains("research", { createdCandidates: [{ spotId: id }] })
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (candidateCommunityError) {
      console.error("[spot-detail] Candidate community provenance unavailable:", candidateCommunityError.message);
    }

    communitySubmission = candidateCommunitySubmission;
  }

  return { spot, communitySubmission };
}

async function getSpotSourceD1(id: string) {
  const [spot, communitySubmission] = await Promise.all([timed("d1spot", d1SpotSource(id)), timed("d1sub", d1CommunitySubmission(id))]);
  return { spot, communitySubmission };
}

// Keep the existing Supabase page for all normal preview and www requests.
// Every spot id is a UUID (D1 check 2026-11-15: 3399/3399). Any other path segment is a missing spot (404),
// not a database error (Supabase throws "invalid input syntax for type uuid" -> 500).
const SPOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readSpot(id: string, candidate = false) {
  return timed("spot", readSpotSource(id, candidate));
}

async function readSpotSource(id: string, candidate = false) {
  if (!candidate && !SPOT_ID.test(id)) return null;
  if (candidate) {
    const row = await previewSpotPageData(id);
    if (!row) return null;
    const photos = normalizeSpotPhotos(row.photos, row.category, 1600);
    const photoSummary = summarizeSpotPhotos(photos);
    return {
      id: row.id, name: row.name, description: row.description,
      location: { lat: row.lat ?? 0, lng: row.lng ?? 0, address: row.address },
      category: row.category, subcategories: [] as string[],
      localleyScore: normalizeLocalleyScore(row.score), localPercentage: 50,
      bestTime: "Not verified", photos, hasRealPhoto: photoSummary.hasRealPhoto,
      realPhotoCount: countRealDisplaySpotPhotos(photos), googlePlaceId: null, hasIndexPhoto: false,
      tips: [] as string[], verified: false, trending: false, communitySubmission: null,
      sourceUrls: [] as { title: string; url: string }[], updatedAt: null as string | null,
      reviewCount: 0, averageRating: 0,
    };
  }
  const { spot, communitySubmission } = dataBackend() === "d1"
    ? await getSpotSourceD1(id)
    : await getSpotSourceSupabase(id);
  if (!spot) {
    return null;
  }

  const { lat, lng } = getSpotCoordinateValues(spot.location);
  const address = getName(spot.address);

  if (
    !canOpenPublicSpotPage({
      name: spot.name,
      address: spot.address,
      location: spot.location,
      photos: spot.photos,
      google_place_id: spot.google_place_id,
      // B11: clinics pass on their register entry, never on a photo.
      category: spot.category,
      subcategories: spot.subcategories,
      source_urls: spot.source_urls,
    })
  ) {
    return null;
  }

  const normalizedPhotos = normalizeSpotPhotos(
    spot.photos,
    spot.category,
    1600,
  );
  const photoSummary = summarizeSpotPhotos(normalizedPhotos);
  const storedPhotos: StoredSpotPhoto[] = Array.isArray(spot.stored_photos) ? spot.stored_photos as StoredSpotPhoto[] : [];
  const communityCandidate = communitySubmission && Array.isArray(
    communitySubmission.research?.createdCandidates,
  )
    ? communitySubmission.research.createdCandidates.find(
        (candidate: { spotId?: string | null }) => candidate.spotId === id,
      )
    : null;

  return {
    id: spot.id,
    name: getName(spot.name),
    // Raw multilingual name for the show-to-driver card (local script).
    nameField: spot.name as unknown,
    description: getName(spot.description),
    location: { lat, lng, address },
    category: spot.category || "Local spot",
    subcategories: spot.subcategories || [],
    localleyScore: normalizeLocalleyScore(spot.localley_score),
    localPercentage: normalizeLocalPercentage(spot.local_percentage),
    bestTime: getSpotBestTime(spot.best_times, spot.best_time),
    photos: normalizedPhotos,
    ownPhoto: typeof spot.own_photo === "string" ? spot.own_photo : null,
    ownPhotos: storedPhotos.map((photo) => photo.src),
    photoCredits: storedPhotos.filter((photo) => photo.label),
    hasRealPhoto: photoSummary.hasRealPhoto,
    // Same photo test as the sitemap query (d1SitemapSpots), so the sitemap never lists a noindex page.
    hasIndexPhoto: storedPhotos.length > 0 || (typeof spot.google_place_id === "string" && spot.google_place_id !== "")
      || (Array.isArray(spot.photos) && spot.photos.length > 0),
    realPhotoCount: countRealDisplaySpotPhotos(normalizedPhotos),
    googlePlaceId: getTrustedSpotGooglePlaceId({
      photos: normalizedPhotos,
      storedGooglePlaceId: spot.google_place_id,
    }),
    tips: normalizeSpotTips(spot.tips),
    sourceUrls: normalizeSourceUrls(spot.source_urls),
    updatedAt: typeof spot.updated_at === "string" ? spot.updated_at : typeof spot.created_at === "string" ? spot.created_at : null,
    verified: Boolean(spot.verified),
    trending: spot.trending_score > 0.8,
    // Visible reviews by our own users (d1SpotSource counts spot_reviews; the Supabase row keeps updateSpotStats' value).
    reviewCount: Number(spot.review_count) || 0,
    averageRating: Number(spot.average_rating) || 0,
    communitySubmission: communitySubmission
      ? {
          contributorCredit: communitySubmission.contributor_credit as string,
          platform: communitySubmission.platform as string,
          status: (communityCandidate?.status || communitySubmission.status) as string,
          researchSummary: communitySubmission.research_summary as string | null,
          sourceUrl: communitySubmission.canonical_url as string,
        }
      : null,
  };
}

async function getRelatedSpotSourcesSupabase(city: string, excludeId: string, minimumScore: number, limit: number) {
  const supabase = createSupabaseAdmin();

  let relatedQuery = supabase
    .from("spots")
    .select(
      "id, name, address, category, location, localley_score, local_percentage, photos, google_place_id",
    )
    .ilike("address->>en", `%${city}%`)
    .neq("id", excludeId)
    .order("localley_score", { ascending: false })
    .order("local_percentage", { ascending: false })
    .limit(limit);

  relatedQuery = relatedQuery.gte(
    "localley_score",
    minimumScore,
  );
  relatedQuery = applyPublicSpotVisibilityFilters(relatedQuery);

  const { data, error } = await relatedQuery;
  return error || !data ? null : data;
}

async function getRelatedSpots(
  currentSpot: NonNullable<Awaited<ReturnType<typeof getSpot>>>,
  city: string,
  limit = 3,
): Promise<RelatedSpot[]> {
  const minimumScore = Math.max(3, currentSpot.localleyScore - 1);
  const data = dataBackend() === "d1"
    ? await d1RelatedSpotSources(city, currentSpot.id, minimumScore, limit * 8).catch(() => null)
    : await getRelatedSpotSourcesSupabase(city, currentSpot.id, minimumScore, limit * 8);
  if (!data) return [];

  return data
    .filter((spot) =>
      shouldShowPublicSpot({
        name: spot.name,
        address: spot.address,
        location: spot.location,
        photos: spot.photos,
        google_place_id: spot.google_place_id,
      }),
    )
    .map((spot) => {
      const name = getName(spot.name);
      const address = getName(spot.address);
      const category = spot.category || "Local spot";
      const { lat, lng } = getSpotCoordinateValues(spot.location);
      const distanceKm = getSpotDistanceKm(
        {
          lat: currentSpot.location.lat,
          lng: currentSpot.location.lng,
          category: currentSpot.category,
          localleyScore: currentSpot.localleyScore,
          localPercentage: currentSpot.localPercentage,
        },
        {
          lat,
          lng,
          category,
          localleyScore: normalizeLocalleyScore(spot.localley_score),
          localPercentage: normalizeLocalPercentage(spot.local_percentage),
        },
      );

      return {
        id: spot.id,
        directPhotos: cardSpotPhotos({ ownPhoto: "own_photo" in spot ? spot.own_photo : null, googlePlaceId: spot.google_place_id, photos: normalizeSpotPhotos(spot.photos, category, 900) }),
        photoCredits: cardPhotoCredits({ ownPhoto: "own_photo" in spot ? spot.own_photo : null, ownPhotoCredit: "own_photo_credit" in spot ? spot.own_photo_credit : null }),
        name,
        address,
        category,
        localleyScore: normalizeLocalleyScore(spot.localley_score),
        localPercentage: normalizeLocalPercentage(spot.local_percentage),
        distanceKm,
        distanceLabel: formatRelatedSpotDistance(distanceKm),
        lat,
        lng,
      };
    })
    .sort((a, b) =>
      compareRelatedSpotCandidates(
        {
          lat: currentSpot.location.lat,
          lng: currentSpot.location.lng,
          category: currentSpot.category,
          localleyScore: currentSpot.localleyScore,
          localPercentage: currentSpot.localPercentage,
        },
        a,
        b,
      ),
    )
    .slice(0, limit)
    .map((spot) => ({
      id: spot.id,
      name: spot.name,
      address: spot.address,
      category: spot.category,
      localleyScore: spot.localleyScore,
      localPercentage: spot.localPercentage,
      distanceKm: spot.distanceKm,
      distanceLabel: spot.distanceLabel,
      directPhotos: spot.directPhotos,
      photoCredits: spot.photoCredits,
    }));
}


// Generate metadata for SEO
// generateMetadata (noindex decision) and the page read the same guide once per request.
const spotGuide = cache((id: string) => timed("guide", readSpotGuide(id)));
// Push EM1: generateMetadata blocks the first byte and the page then read the same spot again (2x D1, in series).
// react cache() shares one read per request; the id-only reads start at once, next to the spot read, so the page's
// Promise.all finds them done instead of waiting a second round trip (miss render was 217-310 ms).
const getSpot = cache(readSpot);
const spotViralMentions = cache((id: string) => timed("viral", fetchSpotViralMentions(id).catch(() => [])));
const indexTest = cache(() => timed("index", indexableSpotTest().catch(() => () => false)));
const plannerCityNames = cache(() => timed("planner", plannerCities().then((list) => new Set(list.map((c) => c.name)), () => null)));

function prefetchSpotReads(id: string) {
  void spotGuide(id);
  void spotViralMentions(id);
  void indexTest();
  void plannerCityNames();
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ data_candidate?: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const candidate = await previewSpotPageCandidate(searchParams);
  if (!candidate && SPOT_ID.test(id)) prefetchSpotReads(id);
  const spot = await getSpot(id, candidate);

  // Metadata blocks the response (htmlLimitedBots /.*/), so notFound() here runs before the first byte:
  // a missing spot answers HTTP 404 with noindex instead of a 200 "Spot Not Found" page.
  if (!spot) notFound();

  const city = inferSpotCity(spot);
  const snippet = spotSearchSnippet(spot.id);
  const description = snippet?.description ?? spotMetaDescription({
    name: spot.name, category: spot.category, city, text: splitDescriptionLinks(spot.description).text,
  });
  const keywords = [
    spot.name,
    spot.category,
    ...spot.subcategories,
    spot.location.address.split(",")[0].trim(),
    "local spots",
    "hidden gems",
    "travel guide",
  ].join(", ");

  return {
    ...pageMeta({
      // pageMeta adds " | Localley" (11 chars); keep the full title within 65 chars (Push CC1: city, no tier).
      title: snippet?.title ?? spotPageTitle(spot.name, city, spot.category),
      socialTitle: spot.name,
      description,
      path: `/spots/${id}`,
      // No own photo: the per-spot card (app/spots/[id]/og), never the one shared default card.
      image: shareImage([...directSpotPhotos(spot), `/spots/${spot.id}/og`]),
    }),
    keywords,
    ...(candidate
      ? { robots: { index: false, follow: false } }
      : isSpotIndexable({
          hasGuide: Boolean(await spotGuide(spot.id)),
          hasOwnPhoto: (spot.ownPhotos?.length ?? 0) > 0,
          hasSearchDemand: hasSearchDemand(spot.id),
        })
        ? {}
        : { robots: { index: false, follow: true } }),
  };
}


export default async function SpotPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ data_candidate?: string }>;
}) {
  const { id } = await params;
  const candidate = await previewSpotPageCandidate(searchParams);
  const spot = await getSpot(id, candidate);

  if (!spot) {
    notFound();
  }

  // Use city-level context for related activities; the first address segment is often a district.
  const city = getSpotContextCity(spot);
  const citySlug = inferSpotCitySlug(spot);
  const knownCity = citySlug ? city : null; // address fallback is not a planner city
  const cityHub = citySlug ? `/spots/city/${encodeURIComponent(citySlug)}` : null;
  const primaryArea = getPrimaryArea(spot.location.address, city);
  // SEO refresh FAQ: one visible answer per Search Console query (shared/seo/ARTICLE.md); never on a candidate preview.
  const faq = candidate ? undefined : spotSearchSnippet(spot.id)?.faq;
  const [relatedSpots, guide, viralMentions, directory, isIndexed, offeredPlannerCities] = await Promise.all([
    candidate ? Promise.resolve([] as RelatedSpot[]) : timed("related", getRelatedSpots(spot, city)),
    candidate ? Promise.resolve(null) : spotGuide(spot.id),
    candidate ? Promise.resolve([]) : spotViralMentions(spot.id),
    candidate ? Promise.resolve([]) : timed("directory", cityDirectory(citySlug)),
    candidate ? Promise.resolve(() => false) : indexTest(),
    // Push DD2: the plan button opens only a city whose free plan builds (cached list; null = not known).
    plannerCityNames(),
  ]);
  // Six closest spots of the same city hub as plain links: every spot page links its neighbours, so no spot is an
  // orphan even outside the hub's first page (weekend sprint L3).
  const nearbyLinks = nearestEntries(directory, spot.location, [spot.id, ...relatedSpots.map((related) => related.id)], 6);
  // Ring link: nearest-6 never reaches an outlier spot (graph: 5 orphans in Busan/Hanoi), the A-Z successor always does.
  // Indexable spots ring over sitemap spots only, so each gets a link from an indexable page (BF3b attempt 2).
  const nextSpot = nextInDirectory(directory, spot.id, new Set(directory.filter((entry) => isIndexed(entry.id)).map((entry) => entry.id.toLowerCase())));
  // Own-data lead (sprint-2 L8): score, hub rank and the closest neighbours make each spot page's opening unique.
  const intro = candidate ? null : spotIntro({
    id: spot.id, name: spot.name, category: spot.category, score: spot.localleyScore, area: primaryArea, city,
    directory, nearby: nearestEntries(directory, spot.location, [spot.id], 6),
    clinic: isClinicRow({ category: spot.category, subcategories: spot.subcategories }),
  });
  if (!candidate) logRenderTimings("spot", spot.id);
  let saveActor: string | null = null;
  if (candidate) {
    try { saveActor = await previewSavedSpotActor(); }
    catch { /* Candidate owner lookup failures never fall back to source writes. */ }
  }
  const exactMapQuery = getSpotDirectionsSearchText({
    name: spot.name,
    address: spot.location.address,
  });

  // Guidance first (content-first rules 1-2): the stored guide, else the description without its links.
  const description = splitDescriptionLinks(spot.description);
  const bestTime = guide?.bestTime ?? (spot.bestTime && spot.bestTime !== "Not verified" ? spot.bestTime : null);
  const tips = guide?.tips.length ? guide.tips : publicTips(spot.tips).slice(0, 4);
  const sources = mergeSpotSources(
    guide?.sources ?? [],
    description.links,
    viralMentions.flatMap((mention) => mention.sources),
    spot.sourceUrls,
    spot.communitySubmission?.sourceUrl ? [{ title: `${spot.communitySubmission.platform} post`, url: spot.communitySubmission.sourceUrl }] : [],
  );
  const updated = formatUpdated(guide?.updatedAt ?? spot.updatedAt);
  const facts = [
    bestTime ? { icon: Clock, label: "Best time", value: bestTime } : null,
    guide?.price ? { icon: DollarSign, label: "Price", value: guide.price } : null,
    guide?.duration ? { icon: Clock3, label: "How long", value: guide.duration } : null,
  ].filter((fact): fact is { icon: typeof Clock; label: string; value: string } => Boolean(fact));

  // No stored photo, place id or photo list: the photos API can only answer "unavailable", so skip the request and the
  // hero placeholder (it collapsed after load: CLS 0.31 on mobile PSI, weekend sprint L4 follow-up).
  const photosPossible = !candidate && spot.hasIndexPhoto;

  // B11: a clinic page carries one risk note and no booking or partner link.
  const clinic = isClinicRow({ category: spot.category, subcategories: spot.subcategories });
  // The display name can be shorter than the catalog name (Ho Chi Minh vs Ho Chi Minh City).
  const plannerCity = citySlug ? getCityBySlug(citySlug)?.name ?? null : null;
  const plan = spotPlanLink({ id: spot.id, name: spot.name, plannerCity, lat: spot.location.lat, lng: spot.location.lng, clinic }, offeredPlannerCities);
  const gygLink = gygSpotLink({ name: spot.name, category: spot.category, city, subcategories: spot.subcategories }, gygPartnerId());
  const beautyLink = candidate ? null : beautyLandingLink(spot, citySlug && knownCity ? { slug: citySlug, name: knownCity } : null, directory);

  return (
    <VenuePhotoProvider key={spot.id} spotId={spot.id} allowFetch={photosPossible} directPhotos={directSpotPhotos(spot)}
      photoCredits={"photoCredits" in spot ? spot.photoCredits ?? [] : []}>
      {/* JSON-LD Structured Data */}
      <SpotJsonLd
        name={spot.name}
        description={description.text}
        category={spot.category}
        address={spot.location.address}
        lat={spot.location.lat}
        lng={spot.location.lng}
        imageUrl={directSpotPhotos(spot).find((photo) => photo.startsWith("https://"))}
        url={`/spots/${id}`}
        localleyScore={spot.localleyScore}
        reviewCount={spot.reviewCount}
        averageRating={spot.averageRating}
      />
      {faq && <FAQJsonLd items={faq} />}
      <BreadcrumbJsonLd
        items={[
          { name: "Home", url: "/" },
          { name: "Spots", url: "/spots" },
          ...(knownCity && cityHub ? [{ name: knownCity, url: cityHub }] : []),
          { name: spot.name, url: `/spots/${id}` },
        ]}
      />

      <div className="mx-auto max-w-5xl space-y-5 pb-4 animate-in fade-in duration-500 md:space-y-6">
        <Link
          href={cityHub ?? "/spots"}
          prefetch={false}
          className="inline-flex min-h-11 items-center rounded-full bg-raised px-3 text-sm text-foreground transition-colors hover:bg-overlay"
        >
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          {knownCity ? `Browse ${knownCity} spots` : "Browse all spots"}
        </Link>

        {/* Push UC3: outside arrivals land on spot pages but none started a plan; on phones the free-plan lead sits
            above the hero photo, so it is in the first screen at 390 px. Desktop keeps it in the aside. */}
        {!candidate && (
          <div data-testid="spot-plan-lead-mobile" className="lg:hidden">
            <PlanTripButton spotId={spot.id} spotName={spot.name} href={plan.href} testId="spot-plan-trip-top" label={plan.label} />
            {gygLink && !clinic && knownCity && <PostToursInline city={knownCity} source="spot-top" />}
          </div>
        )}

        <VenueHeroPhoto name={spot.name} category={spot.category} />

        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{spot.category}</Badge>
              <span className="text-sm text-muted-foreground">{primaryArea}</span>
            </div>
            <h1 className="text-2xl font-bold leading-tight text-foreground sm:text-4xl">{spot.name}</h1>
          </div>
          <div className="shrink-0">
            {!candidate && <SpotInteractions spotId={spot.id} spotName={spot.name} />}
            {candidate && saveActor && <PreviewSaveSpotButton spotId={spot.id} spotName={spot.name} actorId={saveActor} />}
          </div>
        </header>

        {viralMentions.length > 0 && (
          <section data-testid="spot-trending" className={`${LIQUID_CARD} space-y-2 p-4`} aria-label="Why it is trending">
            {viralMentions.map((mention) => {
              const month = viralMentionMonth(mention.label, mention.month);
              return (
              <div key={mention.slug} className="flex items-start gap-3">
                <Flame className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <p className="text-sm leading-6 text-foreground">
                  <Link href={`/trending/${mention.slug}`} className="font-semibold underline-offset-2 hover:underline">
                    {mention.label}
                  </Link>{" "}
                  {month ? <span className="text-muted-foreground">· {month}</span> : null}
                  {mention.note ? <span className="block">{mention.note}</span> : null}
                </p>
              </div>
              );
            })}
          </section>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 lg:gap-6">
          <div className="space-y-5 lg:col-span-2">
            {intro && <p data-testid="spot-intro" className="text-base font-medium leading-7 text-foreground">{intro}</p>}
            {!candidate && !clinic && <PricingLineLink pageKey={spot.id} />}
            {(guide?.guide || description.text) && (
              <section data-testid="spot-guide" className={`${LIQUID_CARD} space-y-3 p-4 sm:p-6`}>
                {(guide?.guide || description.text).split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index} className="text-base leading-7 text-foreground">{paragraph}</p>
                ))}
              </section>
            )}
            {clinic && <p data-testid="clinic-note" className="text-sm leading-6 text-muted-foreground">{CLINIC_PAGE_NOTE}</p>}

            {guide && guide.orderOrDo.length > 0 && (
              <section className={`${LIQUID_CARD} space-y-3 p-4 sm:p-6`}>
                <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                  <Utensils className="h-5 w-5 text-primary" aria-hidden="true" />
                  What to get
                </h2>
                <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-foreground">
                  {guide.orderOrDo.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>
            )}

            {facts.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-3">
                {facts.map((fact) => <FactRow key={fact.label} {...fact} />)}
              </div>
            )}

            {/* Push PV1: on mobile the booking step follows the practical facts, before tips, map and photos (was 3.2 screens down). */}
            {!candidate && !clinic && (
              <div className="lg:hidden">
                <SpotActivities spotId={spot.id} city={city} spotName={spot.name} category={spot.category} gygLink={gygLink} />
              </div>
            )}

            {tips.length > 0 && (
              <section className={`${LIQUID_CARD} space-y-3 p-4 sm:p-6`}>
                <h2 className="text-lg font-semibold text-foreground">Tips</h2>
                <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-foreground">
                  {tips.map((tip) => <li key={tip}>{tip}</li>)}
                </ul>
              </section>
            )}
          </div>

          <aside className="space-y-3 lg:sticky lg:top-24 lg:self-start">
            <GetDirectionsButton spot={spot} />
            {!candidate && (
              <PlanTripButton spotId={spot.id} spotName={spot.name} href={plan.href} testId="spot-plan-trip" label={plan.shortLabel} />
            )}
            {/* Push PV2: on desktop the booking step sits in the aside under the plan button (main column put it at 2.2 screens). */}
            {!candidate && !clinic && (
              <div className="hidden lg:block">
                <SpotActivities spotId={spot.id} city={city} spotName={spot.name} category={spot.category} gygLink={gygLink} />
              </div>
            )}
            <DriverCardLink spotId={spot.id} />
            {!candidate && conciergeFits(citySlug, spot.category) && <ConciergeCta venue={spot.name} spotId={spot.id} />}
            <div className={`${LIQUID_CARD} overflow-hidden`}>
              <SpotDetailMap lat={spot.location.lat} lng={spot.location.lng} name={spot.name} category={spot.category} photos={spot.photos}
                searchUrl={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(exactMapQuery)}`} />
              <p className="flex items-start gap-2 p-3 text-sm leading-6 text-foreground">
                <MapPin className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span data-testid="spot-detail-address">{spot.location.address}</span>
              </p>
            </div>
          </aside>
        </div>

        <VenuePhotoThumbnails name={spot.name} />

        {/* Push BK1: stay + tours near this spot; /go/book and /go/gyg add the partner ids at click time. */}
        {!candidate && !clinic && knownCity ? (
          <BookNear city={knownCity} countryCode={citySlug ? getCityBySlug(citySlug)?.countryCode : null}
            coords={{ lat: spot.location.lat, lng: spot.location.lng }} area={primaryArea} spotId={spot.id} source="book-spot" />
        ) : null}

        {/* Push NS3: the form sat on the last phone screen (4958 of 5714 px); it now follows the booking step, before Nearby. */}
        {!candidate && <LocalleySignup source="spot" city={citySlug ?? undefined} heading={knownCity ? `More ${knownCity} picks by email` : "The Localley newsletter"} />}

        {beautyLink && (
          <p data-testid="beauty-landing-link">
            <Link href={beautyLink.href} prefetch={false} className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-4 hover:text-primary">
              {beautyLink.label}
            </Link>
          </p>
        )}

        {(relatedSpots.length > 0 || nearbyLinks.length > 0 || nextSpot) && (
          <section className="space-y-3" aria-label="Nearby">
            <div className="flex items-end justify-between gap-3">
              <h2 className="text-xl font-bold text-foreground">Nearby</h2>
              {cityHub ? (
                <Link href={cityHub} prefetch={false} className="text-sm font-semibold text-foreground hover:underline">
                  More in {city}
                </Link>
              ) : null}
            </div>
            {/* Push HN2: the walkable list leads; the photo cards are a city-wide pick of similar score. */}
            {nearbyLinks.length > 0 ? (
              <div>
                <h3 className="text-sm font-semibold text-foreground">Close by</h3>
                <ul className="mt-2 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
                  {nearbyLinks.map((entry) => (
                    <li key={entry.id} className="flex min-w-0 items-baseline justify-between gap-2">
                      <Link href={`/spots/${entry.id}`} prefetch={false} className="truncate text-foreground underline-offset-2 hover:underline">{entry.name}</Link>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatRelatedSpotDistance(entry.distanceKm)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {relatedSpots.length > 0 ? <div>
              <h3 className="text-sm font-semibold text-foreground">{knownCity ? `Similar in ${knownCity}` : "Similar spots"}</h3>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
              {relatedSpots.map((related) => (
                <div key={related.id} className="group relative overflow-hidden rounded-lg bg-raised transition-all duration-300 hover:-translate-y-0.5">
                  <VenueCardPhoto spotId={related.id} name={related.name} directPhotos={related.directPhotos} photoCredits={related.photoCredits} frameClassName="aspect-[4/3] w-full" category={related.category} />
                  <div className="space-y-1 p-3">
                    <h3 className="line-clamp-1 font-semibold text-foreground">
                      <Link href={`/spots/${related.id}`} prefetch={false} className="after:absolute after:inset-0 after:z-[1] focus-visible:outline focus-visible:outline-2">{related.name}</Link>
                    </h3>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {related.category} · {related.distanceLabel}
                    </p>
                  </div>
                </div>
              ))}
              </div>
            </div> : null}
            {nextSpot && knownCity ? (
              <p className="text-sm text-muted-foreground" data-testid="spot-next-in-city">
                Next in the {knownCity} A-Z list:{" "}
                <Link href={`/spots/${nextSpot.id}`} prefetch={false} className="text-foreground underline underline-offset-2">{nextSpot.name}</Link>
              </p>
            ) : null}
          </section>
        )}

        {!candidate && (
          <SpotJournalLinks
            spotId={spot.id}
            city={knownCity && citySlug ? { name: knownCity, slug: citySlug } : null}
            planHref={plannerCity && offeredPlannerCities?.has(plannerCity) ? plan.href : undefined}
          />
        )}

        {!candidate && (
          <div className="mx-auto w-full max-w-md">
            <PlanTripButton spotId={spot.id} spotName={spot.name} href={plan.href} testId="spot-plan-trip-nearby" label={plan.label} />
            <p className="mt-2 text-center text-sm text-muted-foreground">First plan free · no sign-up</p>
          </div>
        )}

        {faq && (
          <section data-testid="spot-faq" className="space-y-4">
            <h2 className="text-xl font-bold">Questions travellers ask</h2>
            {faq.map((f) => (
              <div key={f.question}>
                <h3 className="font-semibold">{f.question}</h3>
                <p className="mt-1 text-base leading-7 text-muted-foreground">{f.answer}</p>
              </div>
            ))}
          </section>
        )}


        {/* #chat: old links land here; the room loads as the anchor scrolls into view. */}
        {!candidate && communityPublic() && <div id="chat" className="scroll-mt-24"><LazySpotRoom spotId={spot.id} /></div>}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold">Reviews</h2>
            {!candidate && communityPublic() && (
              <Link
                href={`/spots/${spot.id}/tips`}
                rel="nofollow"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary/10 px-3 text-sm font-semibold text-foreground transition-colors hover:bg-primary/15"
              >
                Traveller tips and photos
              </Link>
            )}
          </div>
          <LazyReviewList spotId={spot.id} />
        </section>

        <footer data-testid="spot-sources" className="mt-2 space-y-1 pt-6 text-xs leading-5 text-muted-foreground">
          {spot.communitySubmission && (
            <p className="flex items-center gap-1.5">
              <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
              {spot.communitySubmission.status === "spot_reused" ? "Matched" : "Shared"} by {spot.communitySubmission.contributorCredit}
            </p>
          )}
          {sources.length > 0 && (
            <p>
              Sources:{" "}
              {sources.map((source, index) => (
                <span key={source.url}>
                  {index > 0 ? " · " : null}
                  <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">{source.title}</a>
                </span>
              ))}
            </p>
          )}
          {"photoCredits" in spot && (spot.photoCredits?.length ?? 0) > 0 && (
            <p data-testid="spot-photo-credits"><Link href="/credits" prefetch={false} className="underline-offset-2 hover:underline">Photo credits</Link></p>
          )}
          {updated && <p>Last updated {updated}</p>}
        </footer>
      </div>
      {/* Round chat button: the same room as a sheet over the page, so nobody scrolls away or changes page.
          Push NX1: outside the animate-in wrapper. Inside it, the wrapper's enter transform made this fixed button
          sit against the wrapper, then jump into the viewport when the animation ended (phone CLS 0.084). */}
      {!candidate && communityPublic() && <SpotChatButton spotId={spot.id} spotName={spot.name} />}
      <DriverCardDialog spotId={spot.id} name={spot.name} nameField={spot.nameField} address={spot.location.address} />
    </VenuePhotoProvider>
  );
}

// Planner entry (revenue push L1): plain link, add_to_trip event; the first plan is free and needs no account.
function PlanTripButton({ spotId, spotName, href, testId, label }: { spotId: string; spotName: string; href: string; testId: string; label: string }) {
  return (
    <Button asChild className="h-auto min-h-12 w-full rounded-xl py-3 text-base font-semibold shadow-sm" size="lg">
      <SpotEventLink spotId={spotId} event="add_to_trip" handoffName={spotName} prefetch={false} data-testid={testId} href={href}>
        <span className="text-balance text-center leading-snug">{label}</span>
      </SpotEventLink>
    </Button>
  );
}
