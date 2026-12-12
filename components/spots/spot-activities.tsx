"use client";

import { useEffect, useState } from "react";
import { BookableCard, BookableSection, trackClick, viatorToBookable, type BookableItem } from "@/components/booking/bookable-card";
import { gygSpotPlacement } from "@/lib/booking/track-click";
import { ExternalLink } from "@/components/ui/icons";
import { isFreeStop, matchStop } from "@/lib/booking/match";
import type { ViatorActivity } from "@/types/viator";
import type { GygSpotLinkKind } from "@/lib/booking/gyg";
import { useAuth } from "@/lib/auth/client";

interface SpotActivitiesProps {
    spotId: string;
    city: string;
    spotName?: string;
    category?: string;
    /** Server-built GetYourGuide link with our partner id (Push DR1 landmark search, GC2 city food tour); null hides it. */
    gygLink?: { url: string; kind: GygSpotLinkKind } | null;
}

/** How many city products the matcher sees for one spot. */
export const SPOT_BOOKING_SEARCH_LIMIT = 30;

/** Push SB1: the place is where the tour goes, not who sells it ("Book a tour with <spot>" read as the seller). */
export function getSpotActivitiesCopy(spotName?: string) {
    return { heading: spotName ? `Visit ${spotName} with a guide` : "Visit this stop with a guide" };
}

/**
 * Push PV2: the spot page renders this block twice (main column on mobile, aside on desktop; CSS shows one).
 * Both share one request per city, so a page still makes one /api/viator/search call.
 */
const citySearches = new Map<string, Promise<ViatorActivity[] | null>>();
/** Tests: forget shared searches between cases. */
export function clearCitySearches() { citySearches.clear(); }
export function searchCityActivities(city: string): Promise<ViatorActivity[] | null> {
    let search = citySearches.get(city);
    if (!search) {
        search = fetch("/api/viator/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ destination: city, limit: SPOT_BOOKING_SEARCH_LIMIT }),
        })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => (data?.success ? (data.data?.activities ?? []) as ViatorActivity[] : null))
            .catch(() => null)
            .finally(() => { setTimeout(() => citySearches.delete(city), 0); });
        citySearches.set(city, search);
    }
    return search;
}

/** The one partner product that fits this spot, or null (booking plan B5). */
export function pickSpotProduct(activities: ViatorActivity[], spot: { name?: string; category?: string }): BookableItem | null {
    const renderable = activities.filter((a) => viatorToBookable(a) !== null);
    const match = matchStop({ name: spot.name, category: spot.category?.toLowerCase() }, renderable);
    return match ? viatorToBookable(match as ViatorActivity) : null;
}

/**
 * Booking plan B5: the spot page shows at most one matched card (same named place or a tour
 * that fits the spot category), never a list of city tours. Free places show nothing.
 */
export function SpotActivities({ spotId, city, spotName, category, gygLink }: SpotActivitiesProps) {
    const [item, setItem] = useState<BookableItem | null>(null);
    const { isLoaded, isSignedIn } = useAuth();
    const free = isFreeStop({ name: spotName, category: category?.toLowerCase() });
    // Beauty plan B9: a Beauty spot never gets a matched city product (a name match could pair a clinic or a salon
    // with an unrelated tour); its only booking step is the proven spa search link.
    const beauty = category?.trim().toLowerCase() === "beauty";

    useEffect(() => {
        // /api/viator/search requires a session; a free place needs no booking.
        if (!isLoaded || !isSignedIn || free || beauty || !city) return;
        let live = true;
        searchCityActivities(city)
            .then((activities) => { if (live) setItem(activities ? pickSpotProduct(activities, { name: spotName, category }) : null); })
            .catch(() => undefined);
        return () => { live = false; };
    }, [city, spotName, category, free, beauty, isLoaded, isSignedIn]);

    // Push TG2: a shop is a free stop, but its city shopping-tour link is the one bookable step.
    if (free && gygLink?.kind !== "shopping") return null;
    if (!item || !isSignedIn) {
        return gygLink ? <GygSpotLink spotId={spotId} spotName={spotName} city={city} url={gygLink.url} kind={gygLink.kind} /> : null;
    }
    return (
        <BookableSection title={getSpotActivitiesCopy(spotName).heading}>
            <div className="max-w-md">
                <BookableCard item={item} placement="spot" />
            </div>
        </BookableSection>
    );
}

/** Copy for the GetYourGuide box: tickets for a landmark (DR1), or a city food tour for an eating place (GC2). */
export function gygSpotLinkCopy(kind: GygSpotLinkKind, spotName?: string, city?: string) {
    if (kind === "night") {
        return {
            heading: `${city || "The city"} after dark`,
            title: `Nightlife tours${city ? ` in ${city}` : ""}`,
            detail: "Pub crawls, night markets and evening walks with a guide, compared on GetYourGuide",
        };
    }
    if (kind === "outdoor") {
        return {
            heading: `Get out of ${city || "the city"}`,
            title: `Day trips from ${city || "the city"}`,
            detail: "Hikes, islands and countryside trips with transport included, compared on GetYourGuide",
        };
    }
    if (kind === "shopping") {
        return {
            heading: `Shop ${city || "the city"} with a local`,
            title: `Shopping tours${city ? ` in ${city}` : ""}`,
            detail: "Market walks, fashion streets and design shops with a local guide, compared on GetYourGuide",
        };
    }
    if (kind === "boat") {
        return {
            heading: `See ${city || "the city"} from the water`,
            title: `Boat tours${city ? ` in ${city}` : ""}`,
            detail: "River cruises, harbour trips and island ferries with a guide, compared on GetYourGuide",
        };
    }
    if (kind === "transport") {
        return {
            heading: `Just arrived in ${city || "the city"}?`,
            title: `City tours${city ? ` in ${city}` : ""}`,
            detail: "Guided walks and hop-on hop-off buses that cover the main sights in one day, compared on GetYourGuide",
        };
    }
    if (kind === "spa") {
        return {
            heading: `Spa time in ${city || "the city"}`,
            title: `Spa and massage${city ? ` in ${city}` : ""}`,
            detail: "Massage, spa and bath sessions you can book ahead, compared on GetYourGuide",
        };
    }
    if (kind === "beauty") {
        return {
            heading: `Beauty time in ${city || "the city"}`,
            title: `Beauty tours${city ? ` in ${city}` : ""}`,
            detail: "Guided skincare, makeup and personal color tours you can book ahead, compared on GetYourGuide",
        };
    }
    if (kind === "food") {
        const where = city ? ` in ${city}` : "";
        return {
            heading: `Eat your way through ${city || "the city"}`,
            title: `Food tours${where}`,
            detail: "Street food walks, market tastings and cooking classes, compared on GetYourGuide",
        };
    }
    return {
        heading: getSpotActivitiesCopy(spotName).heading,
        title: spotName ? `Tickets and tours for ${spotName}` : "Tickets and tours for this stop",
        detail: "Entry tickets, guided visits and tours, compared on GetYourGuide",
    };
}

/**
 * Push DR1/GC2: one GetYourGuide search link, in the cached HTML for every visitor. Shown when no matched
 * Viator card exists (signed out, or no product fits).
 */
export function GygSpotLink({ spotId, spotName, city, url, kind = "spot" }: { spotId: string; spotName?: string; city?: string; url: string; kind?: GygSpotLinkKind }) {
    const copy = gygSpotLinkCopy(kind, spotName, city);
    const placement = gygSpotPlacement(kind);
    return (
        <BookableSection
            title={copy.heading}
            partnerNote="Tours from GetYourGuide, our booking partner. Prices and availability are set by GetYourGuide."
        >
            <a
                href={url}
                target="_blank"
                rel="sponsored nofollow noopener noreferrer"
                data-bookable-card="getyourguide"
                data-testid="spot-gyg-link"
                data-placement={placement}
                onClick={() => trackClick({ partner: "getyourguide", productCode: spotId, title: copy.title }, placement)}
                className="flex max-w-md items-center justify-between gap-3 rounded-2xl bg-raised p-4 text-foreground transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
                <span className="min-w-0">
                    <span className="block font-semibold leading-snug">{copy.title}</span>
                    <span className="block text-sm text-muted-foreground">{copy.detail}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">
                    See options
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </span>
            </a>
        </BookableSection>
    );
}
