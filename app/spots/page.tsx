import { PricingLineLink } from "@/components/seo/pricing-line";
import { cityHubDescription, singaporeHubSnippet, SPOTS_INDEX_DESCRIPTION } from "@/lib/seo/hub-meta";
import { Suspense, type ReactNode } from "react";
import { withSignupAfterSix } from "@/components/spots/signup-cell";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { IntentLink } from "@/components/navigation/intent-link";
import { PageEyebrow } from "@/components/layout/page-header";
import { SpotsExplorer } from "@/components/spots/spots-explorer";
import { SpotCard } from "@/components/spots/spot-card";
import { BeautySubFilter } from "@/components/spots/beauty-sub-filter";
import { BEAUTY_CATEGORY, BEAUTY_GROUP_SLUGS, beautyGroupOfSpot } from "@/lib/spots/beauty-category.mjs";
import { SpotCardSkeleton } from "@/components/ui/skeleton";
import { CityQuickFilters } from "@/components/spots/city-quick-filters";
import { CityConditions } from "@/components/spots/city-conditions";
import { getCityBySlug } from "@/lib/cities";
import { withHubCity } from "@/lib/spots/hub-city";
import { cityHubPath } from "@/lib/spots/hub-url";
import { plannerCities } from "@/lib/cities-catalog";
import { hubIndexable, spotsHubHeading } from "@/lib/seo/spot-indexable";
import { sitemapSpotRows } from "@/lib/seo/sitemap-spots";
import { BreadcrumbJsonLd, FAQJsonLd } from "@/components/seo/json-ld";
import { BEAUTY_LANDING_MIN, beautyLandingDescription, beautyLandingFaq, beautyLandingPath, beautyLandingTitle, hubPlanLink, isBeautyLandingRequest } from "@/lib/seo/category-landing";
import { beautySpotCount } from "@/lib/seo/category-landing-store";
import { absoluteUrl, pageMeta } from "@/lib/seo/meta";
import { spotsHubPagePath } from "@/lib/seo/spots-hub-page";
import { localMonth, seasonFor } from "@/lib/season/season-table";
import { getWeather } from "@/lib/weather/met-norway";
import { WeeklyTrendingSpots } from "@/components/spots/weekly-trending-spots";
import { CitySpotDirectory, cityAzPath } from "@/components/spots/city-spot-directory";
import { ViralSpots } from "@/components/spots/viral-spots";
import { CityJournalLinks } from "@/components/blog/city-journal-links";
import { PostToursInline } from "@/components/blog/post-tours-link";
import { BEAUTY_TOUR_CITIES } from "@/lib/booking/gyg";
import { Images, MapPin, Plus } from "@/components/ui/icons";
import { AppBackground } from "@/components/layout/app-background";
import { GradientText } from "@/components/ui/gradient-text";
import { CityImageAvatar } from "@/components/ui/city-image";
import { Button } from "@/components/ui/button";
import {
    fetchFilteredSpots,
    fetchFilterOptions,
    parseFilterParams,
    SpotsFilterParams,
} from "@/lib/spots";
import type { Metadata } from "next";
import { fetchWeeklyTrendingSpots } from "@/lib/spots/weekly-trending";
import { fetchViralSpots } from "@/lib/viral/events";
import { socialSpotSubmissionsAvailable } from "@/lib/social-submissions-availability";
import { CityTourCards } from "@/components/booking/bookable-card";
import { BookNear } from "@/components/booking/book-near";
import { resolveViatorDestinationId, viatorClient } from "@/lib/viator";
import { ConciergeLine } from "@/components/concierge/concierge-cta";

// City hubs (/spots/city/<slug>, Push FF1) are sitemap URLs: their canonical is the hub path; other filters fold to it.
function spotsHub(params: SpotsFilterParams) {
    const city = params.city ? getCityBySlug(params.city) : undefined;
    return city
        ? { city, path: cityHubPath(city.slug) }
        : { city: undefined, path: "/spots" };
}

/** Plan B7: the Beauty landing of a city with >= 5 Beauty spots (its own canonical, title, H1 and FAQ), else null. */
async function beautyLanding(params: SpotsFilterParams, city: ReturnType<typeof getCityBySlug>) {
    if (!city || !isBeautyLandingRequest(params)) return null;
    const count = await beautySpotCount(city.slug).catch(() => 0);
    return count >= BEAUTY_LANDING_MIN ? { count, title: beautyLandingTitle(city), path: beautyLandingPath(city.slug) } : null;
}

export async function generateMetadata({ searchParams }: SpotsPageProps): Promise<Metadata> {
    const params = await searchParams;
    const hub = spotsHub(params);
    const { city } = hub;
    const landing = await beautyLanding(params, city);
    if (city && landing) {
        return pageMeta({ title: landing.title, description: beautyLandingDescription(city.name, landing.count), path: landing.path, image: city.heroImage });
    }
    // Page 2+ is its own page for search engines (DA2): self canonical and its own title.
    const { path, titleSuffix: pageSuffix } = spotsHubPagePath(hub.path, params.page);
    // A hub with fewer than 5 guide spots is thin (F4): keep it live and followed, but out of the index.
    const thin = city ? !hubIndexable(await sitemapSpotRows().catch(() => []), city.name) : false;
    const snippet = city?.slug === "singapore" && !pageSuffix ? singaporeHubSnippet : undefined;
    return city
        ? {
            ...pageMeta({
                title: snippet?.title ?? `Hidden gems in ${city.name}: local spots${pageSuffix}`,
                description: snippet?.description ?? cityHubDescription(city.name, city.country),
                path,
                image: city.heroImage,
            }),
            ...(thin ? { robots: { index: false, follow: true } } : {}),
        }
        : pageMeta({
            title: `Discover hidden gems and local spots${pageSuffix}`,
            description: SPOTS_INDEX_DESCRIPTION,
            path,
            image: absoluteUrl("/share/photo-v2-spots.webp"),
            imageAlt: "Film camera and printed travel photos on a table by a window",
        });
}

// Enable dynamic rendering for URL-based filtering
export const dynamic = "force-dynamic";

async function CityTours({ city }: { city: string }) {
    const { activities } = await viatorClient.searchActivities({ destination: city, limit: 3 });
    return activities.length ? <CityTourCards city={city} activities={activities} /> : null;
}

export interface SpotsPageProps {
    searchParams: Promise<SpotsFilterParams>;
}

/**
 * Loading skeleton for spots grid
 */
function SpotsLoading() {
    return (
        <div className="space-y-6">
            {/* Filter bar skeleton */}
            <div className="rounded-2xl bg-surface p-4 shadow-surface">
                <div className="h-11 animate-pulse rounded-lg bg-white/10 mb-4" />
                <div className="flex gap-2">
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                        <div key={i} className="h-8 w-20 animate-pulse rounded-full bg-white/10" />
                    ))}
                </div>
            </div>
            {/* Grid skeleton */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {[...Array(6)].map((_, i) => (
                    <SpotCardSkeleton key={i} />
                ))}
            </div>
        </div>
    );
}

/**
 * Server component that fetches spots based on URL filters
 */
async function SpotsContent({
    searchParams,
    signup,
    landingCount,
}: {
    searchParams: SpotsFilterParams;
    signup: ReactNode;
    /** Plan B7: the city's Beauty spot count when this is a qualified Beauty landing. */
    landingCount?: number;
}) {
    const filters = parseFilterParams(searchParams);

    const city = filters.city ? getCityBySlug(filters.city) : undefined;
    // Weather comes from the edge cache or one capped MET request, in parallel with the spots.
    const [spotsResult, filterOptions, weeklyTrending, viral, weather] = await Promise.all([
        fetchFilteredSpots(filters),
        fetchFilterOptions(),
        fetchWeeklyTrendingSpots(filters.city),
        fetchViralSpots(filters.city ?? null),
        city ? getWeather({ lat: city.center.lat, lng: city.center.lng, timeZone: city.timezone }) : null,
    ]);
    const spotsData = { ...spotsResult, spots: withHubCity(spotsResult.spots, city) };
    const beauty = filters.category === BEAUTY_CATEGORY;

    return (
        <>
            {city && (
                <CityConditions cityName={city.name} timeZone={city.timezone} weather={weather}
                    season={seasonFor(city.slug, localMonth(city.timezone))} />
            )}
            <ViralSpots items={viral} />
            <WeeklyTrendingSpots items={weeklyTrending} citySlug={filters.city} priority={viral.length === 0} />
            <SpotsExplorer
                // Only the map needs the full objects; grid and list get server HTML cards (saves ~56 KB of RSC per visit).
                initialSpots={searchParams.view === "map" ? spotsData.spots : []}
                spotCount={spotsData.spots.length}
                totalCount={spotsData.total}
                currentPage={spotsData.page}
                pageSize={spotsData.pageSize}
                hasMore={spotsData.hasMore}
                filterOptions={filterOptions}
                currentFilters={filters}
                hubCityName={city?.name}
                // With a rail above, grid cards start below the fold: lazy-load them (each eager Places photo is a billed call).
                subFilter={beauty && searchParams.view !== "map" ? <BeautySubFilter spots={spotsData.spots} /> : null}
                cards={withSignupAfterSix(spotsData.spots.map((spot, index) => {
                    const card = <SpotCard key={spot.id} spot={spot}
                        priority={index < 6 && viral.length === 0 && weeklyTrending.length === 0} />;
                    // B5: the sub-filter's CSS reads the group; `contents` keeps the card a direct grid cell.
                    return beauty
                        ? <div key={spot.id} className="contents" data-beauty-group={BEAUTY_GROUP_SLUGS[beautyGroupOfSpot(spot)]}>{card}</div>
                        : card;
                }), signup)}
            />
            {/* The map view renders no cards, so the form follows the map there. */}
            {searchParams.view === "map" ? <div className="mt-10">{signup}</div> : null}
            {city && landingCount ? <BeautyLandingFaq cityName={city.name} items={beautyLandingFaq(city.name, landingCount, spotsData.spots)} /> : null}
        </>
    );
}

/** Plan B7: the landing FAQ, only facts from our own rows (counts, areas), with its FAQPage JSON-LD. */
function BeautyLandingFaq({ cityName, items }: { cityName: string; items: { question: string; answer: string }[] }) {
    return (
        <section data-testid="beauty-landing-faq" className="mt-10 rounded-2xl bg-surface p-5 shadow-surface md:p-7">
            <FAQJsonLd items={items} />
            <h2 className="mb-4 text-xl font-bold tracking-tight">Spas and beauty in {cityName}: quick answers</h2>
            <dl className="space-y-4">
                {items.map((item) => (
                    <div key={item.question}>
                        <dt className="font-semibold">{item.question}</dt>
                        <dd className="mt-1 text-[15px] leading-6 text-muted-foreground">{item.answer}</dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}

/**
 * Spots Page - Server Component with URL-based filtering
 *
 * Supports these URL parameters:
 * - city: "seoul", "tokyo", "bangkok", "singapore"
 * - category: "Food", "Cafe", "Nightlife", "Shopping", "Outdoor", "Market"
 * - score: "6", "5", "4", "3"
 * - sort: "score", "trending", "local"
 * - search: free text search
 * - page: pagination
 *
 * Example: /spots/city/seoul?category=Food&page=2 (app/spots/city/[city] passes the path city in)
 */
export default async function SpotsPage({ searchParams }: SpotsPageProps) {
    const params = await searchParams;
    const hub = spotsHub(params);
    const { city } = hub;
    // Filter options are cached (10 min) and SpotsContent needs them too, so the shell waits for no extra round trip.
    const [filterOptions, offeredPlannerCities, landing] = await Promise.all([
        fetchFilterOptions(),
        city ? plannerCities().catch(() => null) : null,
        beautyLanding(params, city),
    ]);
    // Push DD2: a hub city below the planner threshold gets the plain planner, not a plan that cannot build.
    const hubPlanCity = city && (!offeredPlannerCities || offeredPlannerCities.some((offered) => offered.name === city.name))
        ? city
        : null;
    const hubPlan = hubPlanLink(hubPlanCity?.name, params.category);
    const hubHeading = spotsHubHeading(hub.city);
    const heading = landing && city ? { title: landing.title, intro: beautyLandingDescription(city.name, landing.count) } : hubHeading;
    const totalSpots = filterOptions.cities.reduce((sum, c) => sum + c.count, 0);

    return (
        <AppBackground ambient fitParent>
            <BreadcrumbJsonLd
                items={[
                    { name: "Home", url: "/" },
                    { name: "Spots", url: "/spots" },
                    ...(hub.city ? [{ name: hub.city.name, url: hub.path }] : []),
                    ...(landing ? [{ name: "Spas & beauty", url: landing.path }] : []),
                ]}
            />
            <div className="container mx-auto px-4 pb-24 pt-6 md:pb-10 md:pt-8">
                {/* Header */}
                <div className="mb-6 space-y-4 md:mb-8">
                    <div className="relative overflow-hidden rounded-2xl bg-surface p-5 shadow-surface md:p-7">
                        <div className="absolute right-3 top-3 hidden -space-x-3 sm:flex">
                            {["Seoul", "Tokyo", "Bangkok", "Singapore"].map((city) => (
                                <CityImageAvatar
                                    key={city}
                                    city={city}
                                    className="h-14 w-14 rounded-lg "
                                    imageClassName="saturate-110"
                                    imageWidth={240}
                                    quality={90}
                                    sizes="56px"
                                />
                            ))}
                        </div>
                        <div className="relative max-w-2xl">
                            <PageEyebrow icon={MapPin} className="mb-3">Asia-First Discovery</PageEyebrow>
                            <h1 className="mb-2 text-3xl font-bold tracking-tight md:text-4xl">
                                <GradientText variant="violet">
                                    {heading.title}
                                </GradientText>
                            </h1>
                            <p className="text-[15px] leading-6 text-muted-foreground">
                                {heading.intro}
                            </p>
                            {hub.city ? <PricingLineLink pageKey={hub.city.slug} className="mt-2 text-sm leading-6 text-muted-foreground" /> : null}
                            <Button asChild className="mt-4 min-h-11">
                                <IntentLink href={hubPlan.href} data-testid="hub-plan-trip">
                                    {hubPlan.label}
                                </IntentLink>
                            </Button>
                            {hub.city && (
                                <div className="mt-2 lg:hidden">
                                    <a href="#spot-results" className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-4 hover:decoration-2">
                                        See spots in {hub.city.name}
                                    </a>
                                </div>
                            )}
                            {/* Push PX3: the hub's only booking step sat 9-22 phone screens down (Busan had none). Server HTML. */}
                            {/* Push OC2: a Seoul/Tokyo Beauty landing gets the "beauty tour" search instead (own probe bucket). */}
                            {hub.city ? <PostToursInline city={hub.city.name} source={landing && BEAUTY_TOUR_CITIES.has(hub.city.slug) ? "beauty-top" : "city-top"} /> : null}
                            {/* Push OD3: the USD 15 concierge had no link from the Seoul hub. Server HTML. */}
                            {hub.city?.slug === "seoul" && !landing ? <ConciergeLine source="hub" /> : null}
                            {socialSpotSubmissionsAvailable() && (
                                <div className="mt-4 flex flex-wrap gap-2">
                                    <Button asChild variant="secondary">
                                        <IntentLink href="/spots/submit">
                                            <Plus className="h-4 w-4" />
                                            Submit post
                                        </IntentLink>
                                    </Button>
                                    <Button asChild variant="ghost">
                                        <IntentLink href="/spots/submissions">
                                            <Images className="h-4 w-4" />
                                            Track submissions
                                        </IntentLink>
                                    </Button>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* City chips render in the first HTML: a streamed fallback of another height shifted the page (PSI mobile CLS 0.39). */}
                    <CityQuickFilters cities={filterOptions.cities} totalSpots={totalSpots} />
                    {/* Push BF2: body links to the template and viral-spot hubs (both had 0 contextual inbound links). */}
                    <p data-testid="hub-more-links" className="text-sm leading-6 text-muted-foreground">
                        Short on time?{" "}
                        <IntentLink href="/templates" className="font-semibold text-foreground underline underline-offset-2">
                            Start from a ready-made itinerary template
                        </IntentLink>
                        {" "}or{" "}
                        <IntentLink href="/trending" className="font-semibold text-foreground underline underline-offset-2">
                            see the viral spots in the news this month
                        </IntentLink>
                        . In Korea?{" "}
                        {/* Push PG2: /help/korea was "unknown to Google" with no body link from the hub. */}
                        <IntentLink href="/help/korea" className="font-semibold text-foreground underline underline-offset-2">
                            Get help with paying, menus and opening hours
                        </IntentLink>
                        .
                    </p>
                    {/* Push CL4 + DK3: the A-Z list of EVERY city chip (not only the 11 hubs) links from /spots, so each indexable
                        spot is <= 3 clicks from home (/ -> /spots -> /spots/a-z/<city> -> spot). Before, a Hanoi or Busan spot sat at
                        depth 4 behind the ?city= chip. Same list as the chips: no extra query. */}
                    {hub.city ? null : (
                        <nav aria-label="Spots A to Z by city" data-testid="hub-az-links" className="text-sm leading-6 text-muted-foreground">
                            Every spot A–Z:{" "}
                            {filterOptions.cities.map((city, i) => (
                                <span key={city.slug}>
                                    {i > 0 ? " · " : null}
                                    <IntentLink href={cityAzPath(city.slug)} className="font-semibold text-foreground underline underline-offset-2">
                                        {city.name}
                                    </IntentLink>
                                </span>
                            ))}
                        </nav>
                    )}
                </div>

                {/* Main Content: no key, so a filter change keeps the current view (and the mounted map) until new results arrive. */}
                {/* Push NS4 + NS5: the form sat on the last phone screen, then after a 12927 px grid (Singapore); it is now
                    one full-width cell after the first 6 cards. */}
                <Suspense fallback={<SpotsLoading />}>
                    <SpotsContent searchParams={params} landingCount={landing?.count}
                        signup={<LocalleySignup source={hub.city ? "city-hub" : "spots"} city={hub.city?.slug} />} />
                </Suspense>

                {hub.city ? (
                    <Suspense fallback={null}>
                        <CitySpotDirectory citySlug={hub.city.slug} cityName={hub.city.name} />
                    </Suspense>
                ) : null}

                {hub.city ? <CityJournalLinks city={hub.city} planCity={hubPlanCity?.name} /> : null}

                {/* Push BK1: stay + tours for the city; the partner ids are added at click time. */}
                {hub.city ? <BookNear city={hub.city.name} countryCode={getCityBySlug(hub.city.slug)?.countryCode} coords={getCityBySlug(hub.city.slug)?.center} source="book-city" /> : null}

                {hub.city && resolveViatorDestinationId(hub.city.slug) && (
                    <Suspense fallback={null}>
                        <CityTours city={hub.city.name} />
                    </Suspense>
                )}

            </div>
        </AppBackground>
    );
}
