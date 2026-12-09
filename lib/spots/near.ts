import type { Spot } from "@/types";

/** "My location" on the /spots map: search radius and list size for the "Near you" sheet. */
export const NEAR_RADIUS_KM = 5;
export const NEAR_LIMIT = 12;
/** The browser gives up on a position after this; the map then shows the fallback message. */
export const LOCATE_TIMEOUT_MS = 10_000;

export type NearSpot = Spot & { distanceM: number };
export type NearSpotsResponse = { status: "ok"; spots: NearSpot[] } | { status: "unavailable"; spots: [] };

/** "350 m" below 1 km, else "1.2 km". */
export function formatDistance(meters: number): string {
    return meters < 1000 ? `${Math.max(10, Math.round(meters / 10) * 10)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export interface GeoPoint { lat: number; lng: number }

/** Great-circle distance in metres (haversine). Runs in the browser: the live position never leaves it. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Largest accuracy ring we draw; a worse fix is no help on the map. */
export const MAX_ACCURACY_M = 2_000;

/**
 * Diameter in CSS pixels of the accuracy ring for a fix of `accuracyM` metres at `zoom` (MapLibre, 512 px tiles).
 * 0 when the ring would hide behind the dot or the fix is useless.
 */
export function accuracyRingPx(accuracyM: number, lat: number, zoom: number, dotPx = 28, maxPx = 1_200): number {
    if (!Number.isFinite(accuracyM) || accuracyM <= 0 || accuracyM > MAX_ACCURACY_M) return 0;
    const metersPerPx = (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    const diameter = (2 * accuracyM) / metersPerPx;
    return diameter <= dotPx ? 0 : Math.min(maxPx, Math.round(diameter));
}
