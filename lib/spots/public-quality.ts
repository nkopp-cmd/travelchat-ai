import type { MultiLanguageField } from "@/types";
import {
    getSpotPlacePhotoIdentityStatus,
    normalizeStoredSpotPhotoUrls,
    summarizeSpotPhotos,
} from "@/lib/place-images";
import { getSpotCoordinateValues } from "@/lib/spots/coordinates";
import { getSpotLocationConfidence } from "@/lib/spots/location-confidence";
import { CLOSED_SPOT_NAME_PATTERNS, isClosedSpotName } from "@/lib/spots/closed-spots";
import { clinicRegisterEntry, isClinicRow } from "@/lib/spots/clinic-register.mjs";

type PublicSpotTextField = MultiLanguageField | string | null | undefined;

export interface PublicSpotQualityInput {
    name: PublicSpotTextField;
    address?: PublicSpotTextField;
    location?: unknown;
    photos?: string[] | null;
    google_place_id?: string | null;
    googlePlaceId?: string | null;
    // Beauty clinics (plan B11): pass category, subcategories and source_urls, or a clinic stays hidden.
    category?: string | null;
    subcategories?: unknown;
    source_urls?: unknown;
}

export const PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS = [
    "%Residential%",
    "%Office District%",
    "%Alley Bars%",
    "%Office Lunch%",
    "%Working District%",
    "%Station Area%",
    "%-dong Lunch%",
    "%-ga Pojangmacha%",
    "%Jewelry District%",
    "%Local Dining%",
    "%Neighborhood Walk%",
    "%Cafe Street%",
    "% Local",
    "% Local Scene%",
    "% Industry%",
    "% Industrial",
    "%Industrial Area%",
    "%Walking Route%",
    "%Day Trip%",
    "%Bar Crawl%",
    "%Market Crawl%",
    "%Various%",
    "%Multiple%",
    ...CLOSED_SPOT_NAME_PATTERNS,
] as const;

export const PUBLIC_SPOT_VISIBILITY_CACHE_VERSION = "public-spot-visibility-v9";

const PUBLIC_BROAD_SPOT_NAME_PATTERN =
    /\b(?:residential(?:\s+area)?|(?:office|working)\s+district|station\s+area|office\s+lunch|local\s+dining|local\s+scene|neighborhood\s+walk|cafe\s+street|jewelry\s+district|alley\s+bars|industrial\s+area|walking\s+route|day\s+trip|bar\s+crawl|market\s+crawl|various|multiple)\b|\b(?:[\p{L}\p{N}'-]+-)?(?:dong|ga)\s+(?:industry|lunch|pojangmacha)\b|\blocal$|\b(?:industrial|industry)$/iu;

type PublicSpotFilterBuilder<TQuery> = {
    not: (column: string, operator: string, value: string | null) => TQuery;
};

function getPublicSpotText(field: PublicSpotTextField): string {
    if (!field) return "";

    if (typeof field === "object") {
        return field.en || Object.values(field)[0] || "";
    }

    return field;
}

function getPublicSpotLocationIssue(
    spot: PublicSpotQualityInput,
    options: { allowPinnedPlacePhotoAddress?: boolean } = {}
): string | null {
    if (!("address" in spot)) return null;

    const address = getPublicSpotText(spot.address).trim();
    const { lat, lng } = getSpotCoordinateValues(spot.location);
    const confidence = getSpotLocationConfidence({ address, lat, lng });

    if (confidence.exactAddress) return null;
    if (options.allowPinnedPlacePhotoAddress && confidence.usableCoordinates) return null;

    return "inexact_location";
}

const GOOGLE_PLACE_ID_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

function hasRuntimeListingPhoto(spot: PublicSpotQualityInput): boolean {
    const placeId = (spot.google_place_id || spot.googlePlaceId || "").trim();
    return GOOGLE_PLACE_ID_PATTERN.test(placeId) && "address" in spot;
}

export function getPublicSpotQualityIssue(
    spot: PublicSpotQualityInput
): string | null {
    const name = getPublicSpotText(spot.name).trim();

    if (!name) return "missing_name";
    if (PUBLIC_BROAD_SPOT_NAME_PATTERN.test(name)) return "broad_place_name";
    // A Beauty clinic is public only with an official register entry, and it never shows photos (no patient or face
    // photos), so the photo rule does not apply to it. A caller that leaves out these fields keeps clinics hidden.
    // No visible clinic existed before this rule, so the visibility version stays v9.
    if (isClinicRow(spot)) {
        if (!clinicRegisterEntry(spot.source_urls)) return "clinic_without_register";
        return getPublicSpotLocationIssue(spot);
    }
    let allowPinnedPlacePhotoAddress = false;

    if ("photos" in spot) {
        const photos = normalizeStoredSpotPhotoUrls(spot.photos);
        const photoSummary = summarizeSpotPhotos(photos);
        if (!photoSummary.hasRealPhoto) {
            // A spot with a valid Google place ID and an exact street address shows its listing
            // photos at runtime (/api/spots/[id]/photos checks city and coordinates first), so no
            // photo reference is stored for it (Places terms). Before this rule no visible or
            // hidden spot had a place ID without photos, so the visibility version stays v9.
            // Stock or placeholder photos still hide the spot: the rule covers only spots with no
            // stored photo at all.
            if (photos.length > 0 || !hasRuntimeListingPhoto(spot)) return "missing_real_photo";
            return getPublicSpotLocationIssue(spot);
        }

        const placeIdentity = getSpotPlacePhotoIdentityStatus(
            photos,
            spot.google_place_id || spot.googlePlaceId || null,
        );
        if (placeIdentity.hasIdentityMismatch) {
            return "mismatched_place_photo_identity";
        }

        allowPinnedPlacePhotoAddress =
            photoSummary.hasGooglePlacePhoto &&
            placeIdentity.hasOwnPlacePhoto &&
            !placeIdentity.hasIdentityMismatch;
    }
    const locationIssue = getPublicSpotLocationIssue(spot, {
        allowPinnedPlacePhotoAddress,
    });
    if (locationIssue) return locationIssue;

    return null;
}

/** The spot page, its share image and photos: a closed place keeps its page, because saved trips link to it. */
export function canOpenPublicSpotPage(spot: PublicSpotQualityInput): boolean {
    return getPublicSpotQualityIssue(spot) === null;
}

/** Lists, planner, chat and recommendations: public quality, and the place is open. */
export function shouldShowPublicSpot(spot: PublicSpotQualityInput): boolean {
    return canOpenPublicSpotPage(spot) && !isClosedSpotName(getPublicSpotText(spot.name));
}

export function applyPublicSpotVisibilityFilters<
    TQuery extends PublicSpotFilterBuilder<TQuery>,
>(
    query: TQuery
): TQuery {
    let currentQuery = query;

    for (const pattern of PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS) {
        currentQuery = currentQuery.not("name->>en", "ilike", pattern);
    }

    return currentQuery
        .not("photos", "is", null)
        .not("photos", "eq", "{}");
}
