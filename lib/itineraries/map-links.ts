import { isKoreanCity, isKoreanCoordinates } from "@/hooks/use-map-provider";
import { isAreaLevelAddress } from "@/lib/spots/location-confidence";

export interface MapLinkActivity {
  name: string;
  nameKo?: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export type DayRouteAddressMode = "empty" | "exact" | "mixed" | "search_first";

export interface DayRouteAddressSummary {
  mode: DayRouteAddressMode;
  mappableStopCount: number;
  exactStopCount: number;
  searchFirstStopCount: number;
}

function cleanPart(value: string | undefined): string {
  return value?.trim() || "";
}

function uniqueParts(parts: string[]): string[] {
  const seen = new Set<string>();
  return parts.filter((part) => {
    const key = part.toLowerCase();
    if (!part || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function getActivitySearchText(activity: MapLinkActivity, city: string): string {
  const address = cleanPart(activity.address);
  const cityName = cleanPart(city);
  const shouldAppendCity = cityName && !address.toLowerCase().includes(cityName.toLowerCase());

  return uniqueParts([
    cleanPart(activity.name),
    address,
    shouldAppendCity ? cityName : "",
  ]).join(", ");
}

export function hasExactActivityAddress(address: string | undefined): boolean {
  const cleanedAddress = cleanPart(address);
  return Boolean(cleanedAddress) && !isAreaLevelAddress(cleanedAddress);
}

export function getDayRouteAddressSummary(
  activities: MapLinkActivity[],
): DayRouteAddressSummary {
  const mappableActivities = activities.filter((activity) => activity.address || activity.name);
  const exactStopCount = mappableActivities.filter((activity) =>
    hasExactActivityAddress(activity.address),
  ).length;
  const searchFirstStopCount = mappableActivities.length - exactStopCount;

  if (mappableActivities.length === 0) {
    return {
      mode: "empty",
      mappableStopCount: 0,
      exactStopCount: 0,
      searchFirstStopCount: 0,
    };
  }

  if (exactStopCount === mappableActivities.length) {
    return {
      mode: "exact",
      mappableStopCount: mappableActivities.length,
      exactStopCount,
      searchFirstStopCount,
    };
  }

  if (exactStopCount > 0) {
    return {
      mode: "mixed",
      mappableStopCount: mappableActivities.length,
      exactStopCount,
      searchFirstStopCount,
    };
  }

  return {
    mode: "search_first",
    mappableStopCount: mappableActivities.length,
    exactStopCount,
    searchFirstStopCount,
  };
}

export function getPreferredActivityMapAddress(
  activity: MapLinkActivity,
  matchedAddress?: string | null,
): string {
  const storedAddress = cleanPart(activity.address);
  const placeAddress = cleanPart(matchedAddress || undefined);

  if (hasExactActivityAddress(storedAddress)) return storedAddress;
  return placeAddress || storedAddress;
}

export function buildActivityMapUrl(activity: MapLinkActivity, city: string): string | null {
  const address = cleanPart(activity.address);
  const cityName = cleanPart(city);
  const name = cleanPart(activity.name);
  if (!address && !name) return null;

  if (isKoreanCity(city)) {
    const kakaoQuery = cleanPart(activity.nameKo) || uniqueParts([name, address, cityName]).join(" ");
    return `https://map.kakao.com/link/search/${encodeURIComponent(kakaoQuery)}`;
  }

  const query = getActivitySearchText(activity, city);
  if (!query) return null;

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// Kakao's documented link: /link/by/{walk|car}/name,lat,lng/... with a start, an end and up to 5 stops between.
const KAKAO_ROUTE_MAX_STOPS = 7;
const WALKABLE_LEG_KM = 5;

function legKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(x, b.lat - a.lat) * 111.2;
}

/** The day in order as one Kakao route, or null when fewer than two stops have a pin in Korea. */
function buildKakaoDayRouteUrl(activities: MapLinkActivity[]): string | null {
  const stops = activities
    .flatMap(({ name, nameKo, lat, lng }) =>
      typeof lat === "number" && typeof lng === "number" && isKoreanCoordinates(lat, lng)
        ? [{ label: (cleanPart(nameKo) || cleanPart(name) || "Stop").replace(/[,/]/g, " "), lat, lng }]
        : [])
    .slice(0, KAKAO_ROUTE_MAX_STOPS);
  if (stops.length < 2) return null;
  const mode = stops.slice(1).every((stop, i) => legKm(stops[i], stop) <= WALKABLE_LEG_KM) ? "walk" : "car";
  return `https://map.kakao.com/link/by/${mode}/${stops.map((s) => `${encodeURIComponent(s.label)},${s.lat},${s.lng}`).join("/")}`;
}

export function buildDayRouteUrl(activities: MapLinkActivity[], city: string): string {
  const mappableActivities = activities.filter((activity) => activity.address || activity.name);
  if (mappableActivities.length === 0) return "";

  if (isKoreanCity(city)) {
    const route = buildKakaoDayRouteUrl(mappableActivities);
    if (route) return route;
    const first = mappableActivities[0];
    const kakaoQuery =
      cleanPart(first.nameKo) ||
      [cleanPart(first.name), cleanPart(first.address)].filter(Boolean).join(" ");
    return `https://map.kakao.com/link/search/${encodeURIComponent(kakaoQuery)}`;
  }

  const waypoints = mappableActivities.map((activity) => getActivitySearchText(activity, city));

  if (waypoints.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(waypoints[0])}`;
  }

  const params = new URLSearchParams({
    api: "1",
    origin: waypoints[0],
    destination: waypoints[waypoints.length - 1],
    travelmode: "walking",
  });

  const middleWaypoints = waypoints.slice(1, -1);
  if (middleWaypoints.length > 0) {
    params.set("waypoints", middleWaypoints.join("|"));
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
