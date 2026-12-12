/**
 * Spot data transformation utilities
 * Converts raw Supabase data to application types
 */

import { addressDisplayGeography } from "./display-geography";
import { Spot, MultiLanguageField, OwnPhotoCredit } from "@/types";
import {
    normalizeStoredSpotPhotoUrls,
    summarizeSpotPhotos,
} from "@/lib/place-images";
import { getSpotCoordinateValues } from "@/lib/spots/coordinates";
import {
    getSpotBestTime,
    getTrustedSpotGooglePlaceId,
    normalizeLocalleyScore,
    normalizeLocalPercentage,
    normalizeSpotTips,
} from "@/lib/spots/detail-normalization";

/**
 * Category-based placeholder images for better UX when real images unavailable
 * These provide contextual visual hints rather than a generic placeholder
 */
const CATEGORY_PLACEHOLDERS: Record<string, string> = {
    "Food": "/images/placeholders/food.svg",
    "Cafe": "/images/placeholders/cafe.svg",
    "Nightlife": "/images/placeholders/nightlife.svg",
    "Shopping": "/images/placeholders/shopping.svg",
    "Outdoor": "/images/placeholders/outdoor.svg",
    "Market": "/images/placeholders/market.svg",
    "Culture": "/images/placeholders/culture.svg",
    "Entertainment": "/images/placeholders/entertainment.svg",
    "Beauty": "/images/placeholders/beauty.svg",
};
const DEFAULT_PLACEHOLDER = "/images/placeholders/default.svg";

/**
 * Get appropriate placeholder image for a category
 */
function getCategoryPlaceholder(category: string | null): string {
    if (!category) return DEFAULT_PLACEHOLDER;
    return CATEGORY_PLACEHOLDERS[category] || DEFAULT_PLACEHOLDER;
}

function isPlaceholderPhoto(photo: string): boolean {
    return photo.includes("/images/placeholders/") || photo.includes("placeholder");
}

function isUsablePhotoUrl(photo: string): boolean {
    if (!photo) return false;
    if (photo.startsWith("/")) return !isPlaceholderPhoto(photo);

    try {
        const url = new URL(photo);
        return !(
            url.hostname === "places.googleapis.com" &&
            url.pathname.includes("/photos/")
        );
    } catch {
        return true;
    }
}

export function normalizeSpotPhotos(
    photos: string[] | null | undefined,
    category: string | null,
    width = 1200
): string[] {
    const normalized = normalizeStoredSpotPhotoUrls(photos, width)
        .filter(isUsablePhotoUrl);

    const uniquePhotos = Array.from(new Set(normalized));
    return uniquePhotos.length ? uniquePhotos : [getCategoryPlaceholder(category)];
}

// Raw spot type from Supabase
export interface RawSpot {
    destination?: { name?: MultiLanguageField; slug?: string } | null;
    localArea?: { name?: MultiLanguageField } | null;
    id: string;
    name: MultiLanguageField;
    description: MultiLanguageField;
    address: MultiLanguageField;
    category: string | null;
    subcategories: string[] | null;
    location: unknown;
    localley_score: number | null;
    local_percentage: number | null;
    best_time?: string | null;
    best_times?: MultiLanguageField | null;
    photos: string[] | null;
    google_place_id?: string | null;
    /** /media/spot/... path of the spot's own R2 photo (D1 spot_photos), shown before any Places photo. */
    own_photo?: string | null;
    /** Licence credit of own_photo (source label, author, source page); null when none is needed. */
    own_photo_credit?: OwnPhotoCredit | null;
    tips: unknown;
    verified: boolean | null;
    trending_score: number;
}

/**
 * Parse multi-language field to string
 * Prioritizes English, then falls back to first available language
 */
export function getLocalizedText(field: MultiLanguageField): string {
    if (typeof field === "object" && field !== null) {
        return field.en || Object.values(field)[0] || "";
    }
    return field || "";
}

/**
 * Transform raw Supabase spot to application Spot type
 */
export function transformSpot(spot: RawSpot): Spot {
    const { lat, lng } = getSpotCoordinateValues(spot.location);

    const photos = normalizeSpotPhotos(spot.photos, spot.category);
    const photoSummary = summarizeSpotPhotos(photos);

    const trustedGooglePlaceId = getTrustedSpotGooglePlaceId({
        photos,
        storedGooglePlaceId: spot.google_place_id,
    });

    const address = getLocalizedText(spot.address);
    const displayGeography = addressDisplayGeography(address);
    const joinedCity = getLocalizedText(spot.destination?.name);

    return {
        id: spot.id,
        name: getLocalizedText(spot.name),
        description: getLocalizedText(spot.description),
        cityName: joinedCity || displayGeography.cityName,
        citySlug: spot.destination?.slug || (!joinedCity ? displayGeography.citySlug : undefined),
        areaName: getLocalizedText(spot.localArea?.name) || ((!joinedCity || joinedCity === displayGeography.cityName) ? displayGeography.areaName : undefined),
        category: spot.category || "Uncategorized",
        subcategories: spot.subcategories || [],
        location: {
            lat,
            lng,
            address,
        },
        localleyScore: normalizeLocalleyScore(spot.localley_score),
        localPercentage: normalizeLocalPercentage(spot.local_percentage),
        bestTime: getSpotBestTime(spot.best_times, spot.best_time),
        photos,
        hasRealPhoto: photoSummary.hasRealPhoto,
        googlePlaceId: trustedGooglePlaceId,
        ownPhoto: spot.own_photo ?? null,
        ownPhotoCredit: spot.own_photo_credit ?? null,
        tips: normalizeSpotTips(spot.tips),
        verified: spot.verified || false,
        trending: spot.trending_score > 0.7,
    };
}

/**
 * Transform an array of raw spots
 */
export function transformSpots(spots: RawSpot[]): Spot[] {
    return spots.map(transformSpot);
}
