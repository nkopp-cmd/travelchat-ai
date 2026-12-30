import "server-only";
import { reservePlacesCall } from "@/lib/places-quota";
import { getGooglePlacesApiKey } from "@/lib/place-images";

export type RealPhotoAnswer = "yes" | "no" | "unknown";

const TIMEOUT_MS = 5000;

/**
 * Does Google have a real photo of this stop? Asked before a paid AI picture, with the same query as the trip card
 * (/api/places/photos), so a "yes" here is a photo the card can show. Cheapest field masks, and both calls count
 * against the Places caps. Nothing is stored: the terms allow place IDs only, and the card gets a fresh photo itself.
 * "unknown" = paused quota or a failed call. "no" also covers a missing key: then no card can show a Google photo.
 */
export async function hasRealPlacePhoto(name: string, city: string): Promise<RealPhotoAnswer> {
  const apiKey = getGooglePlacesApiKey();
  if (!apiKey) return "no";
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    if (!(await reservePlacesCall("search"))) return "unknown";
    const search = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "places.id" },
      body: JSON.stringify({ textQuery: city ? `${name}, ${city}` : name, pageSize: 1 }),
    });
    if (!search.ok) return "unknown";
    const placeId: unknown = (await search.json())?.places?.[0]?.id;
    if (typeof placeId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(placeId)) return "no";

    if (!(await reservePlacesCall("details"))) return "unknown";
    const details = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, {
      signal,
      headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "id,photos" },
    });
    if (!details.ok) return "unknown";
    return (await details.json())?.photos?.[0]?.name ? "yes" : "no";
  } catch {
    return "unknown";
  }
}
