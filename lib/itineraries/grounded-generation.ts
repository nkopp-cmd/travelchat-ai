import { getFirstRealDisplaySpotPhoto } from "@/lib/spots/display-images";
import { parseSpotCoordinates } from "@/lib/spots/coordinates";

type LocalizedText = string | { en?: string; [key: string]: unknown } | null | undefined;

export interface ItineraryGroundingSpot {
  id: string;
  name: LocalizedText;
  description: LocalizedText;
  address: LocalizedText;
  category?: string | null;
  subcategories?: string[] | null;
  localley_score: number;
  local_percentage?: number | null;
  photos?: string[] | null;
  location?: unknown;
  google_place_id?: string | null;
  verified?: boolean | null;
  trending_score?: number | null;
  best_times?: LocalizedText;
}

interface GeneratedActivity {
  spotId?: string;
  name?: string;
  description?: string;
  address?: string;
  category?: string;
  time?: string;
  type?: "morning" | "afternoon" | "evening";
  duration?: string;
  cost?: string;
  localleyScore?: number;
  image?: string;
  lat?: number;
  lng?: number;
  [key: string]: unknown;
}

interface GeneratedDayPlan {
  day?: number;
  theme?: string;
  activities?: GeneratedActivity[];
  [key: string]: unknown;
}

export interface ItineraryGroundingPreferences {
  days: number;
  interests?: string[];
  localnessLevel?: number;
  pace?: string;
}

const INTEREST_CATEGORY_TERMS: Record<string, string[]> = {
  food: ["bakery", "dessert", "food", "market", "restaurant", "street food"],
  cafe: ["cafe", "coffee", "tea"],
  nightlife: ["bar", "beer", "club", "cocktail", "drink", "nightlife", "pub", "wine"],
  shopping: ["boutique", "market", "shop", "shopping"],
  culture: ["art", "culture", "gallery", "historic", "museum", "temple"],
  outdoor: ["garden", "hike", "nature", "outdoor", "park", "trail", "view"],
  history: ["heritage", "historic", "history", "monument", "museum", "palace", "temple"],
  street_food: ["food alley", "food market", "hawker", "street food"],
  vintage: ["antique", "flea", "thrift", "vintage"],
  music: ["club", "entertainment", "live music", "music", "performance", "theater"],
  // Beauty spots always carry category "Beauty" (localley-beauty-spots.md B1); the rest catch older rows.
  beauty: ["beauty", "massage", "sauna", "bathhouse", "jjimjil", "cosmetic"],
};

const INTEREST_LABEL_GROUPS: Record<string, string> = {
  "food & dining": "food",
  "cafes & coffee": "cafe",
  "nightlife & bars": "nightlife",
  shopping: "shopping",
  "art & culture": "culture",
  "nature & parks": "outdoor",
  history: "history",
  "street food": "street_food",
  "vintage & thrift": "vintage",
  "music & entertainment": "music",
  "beauty & spa": "beauty",
};

function localizedText(value: LocalizedText): string {
  if (typeof value === "string") return value.trim();
  return typeof value?.en === "string" ? value.en.trim() : "";
}

/** rankItineraryGroundingSpots drops a spot with a shorter English description (the plan card shows it). */
export const MINIMUM_GROUNDING_DESCRIPTION_LENGTH = 60;

/** Push PT2b: the spot pool cuts to its limit AFTER this check, so short-description rows never take a pool slot. */
export function hasGroundingDescription(spot: { description?: LocalizedText }): boolean {
  return localizedText(spot.description ?? "").length >= MINIMUM_GROUNDING_DESCRIPTION_LENGTH;
}

function normalizedName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function categoryText(spot: ItineraryGroundingSpot): string {
  return [spot.category || "", ...(spot.subcategories || [])].join(" ").toLowerCase();
}

function categoryGroup(value: string): string {
  const category = value.toLowerCase();
  if (/market|bazaar/.test(category)) return "market";
  if (/beauty|massage|sauna|bathhouse|cosmetic/.test(category)) return "beauty";
  if (/bar|beer|club|cocktail|nightlife|pub|wine/.test(category)) return "nightlife";
  if (/restaurant|food|bakery|dessert/.test(category)) return "food";
  if (/cafe|coffee|tea/.test(category)) return "cafe";
  if (/shop|shopping|boutique|thrift|vintage/.test(category)) return "shopping";
  if (/park|outdoor|nature|trail|garden|view/.test(category)) return "outdoor";
  if (/culture|museum|gallery|temple|historic|art/.test(category)) return "culture";
  return category || "other";
}

// A query returns immutable rows. Reuse derived fields across the candidate checks and route repairs.
// Weak keys release the cached values with the request's rows.
function perSpot<T>(derive: (spot: ItineraryGroundingSpot) => T) {
  const values = new WeakMap<ItineraryGroundingSpot, T>();
  return (spot: ItineraryGroundingSpot): T => {
    const cached = values.get(spot);
    if (cached !== undefined) return cached;
    const value = derive(spot);
    values.set(spot, value);
    return value;
  };
}

const spotCategoryGroup = perSpot((spot) => categoryGroup(categoryText(spot)));
const spotCoordinates = perSpot((spot) => parseSpotCoordinates(spot.location));
const spotPhoto = perSpot((spot) => getFirstRealDisplaySpotPhoto(spot.photos));

function requestedInterestTerms(interests: string[] | undefined): string[] {
  const terms = new Set<string>();
  for (const group of requestedInterestGroups(interests)) {
    (INTEREST_CATEGORY_TERMS[group] || []).forEach((value) => terms.add(value));
  }
  return [...terms];
}

function requestedInterestGroups(interests: string[] | undefined): string[] {
  return [...new Set((interests || [])
    .map((interest) => INTEREST_LABEL_GROUPS[interest.toLowerCase().trim()])
    .filter((interest): interest is string => Boolean(interest)))];
}

function spotMatchesInterestGroup(spot: ItineraryGroundingSpot, group: string): boolean {
  const text = `${localizedText(spot.name)} ${categoryText(spot)}`.toLowerCase();
  return (INTEREST_CATEGORY_TERMS[group] || []).some((term) => text.includes(term));
}

function interestScore(spot: ItineraryGroundingSpot, interests: string[] | undefined): number {
  const terms = requestedInterestTerms(interests);
  if (terms.length === 0) return 0;
  const text = `${localizedText(spot.name)} ${categoryText(spot)}`.toLowerCase();
  return terms.some((term) => text.includes(term)) ? 30 : 0;
}

function minimumSpotScore(localnessLevel = 3): number {
  if (localnessLevel >= 5) return 6;
  if (localnessLevel >= 4) return 5;
  return Math.max(3, localnessLevel);
}

export function getPaceStopRange(pace = "moderate"): { min: number; max: number } {
  if (pace === "flexible") return { min: 1, max: 1 };
  if (pace === "relaxed") return { min: 2, max: 3 };
  if (pace === "active") return { min: 4, max: 5 };
  if (pace === "packed") return { min: 5, max: 6 };
  return { min: 3, max: 4 };
}

export function hasItineraryGroundingCoverage(
  spots: ItineraryGroundingSpot[],
  preferences: ItineraryGroundingPreferences,
): boolean {
  const required = preferences.days * getPaceStopRange(preferences.pace).min;
  const markets = spots.filter((spot) => spotCategoryGroup(spot) === "market").length;
  const nonMarkets = spots.length - markets;
  const usableCapacity = nonMarkets + Math.min(markets, preferences.days);
  const interestsCovered = requestedInterestGroups(preferences.interests).every(
    (interest) => spots.some((spot) => spotMatchesInterestGroup(spot, interest)),
  );
  const interestsFitSchedule = requestedInterestGroups(preferences.interests).length <=
    preferences.days * getPaceStopRange(preferences.pace).max;
  if (!(usableCapacity >= required && interestsCovered && interestsFitSchedule)) return false;
  return canGroundFillerOnlyPlan(spots, preferences);
}

/**
 * Counts alone can pass while the spots are too far apart for a feasible day route,
 * which made the route throw after the paid model call. Grounding is deterministic,
 * so a filler-only plan proves the pool can produce a valid schedule before quota
 * and generation are spent.
 */
function canGroundFillerOnlyPlan(
  spots: ItineraryGroundingSpot[],
  preferences: ItineraryGroundingPreferences,
): boolean {
  const { min, max } = getPaceStopRange(preferences.pace);
  try {
    const plans = groundGeneratedDailyPlans([], spots, preferences);
    return plans.length === preferences.days &&
      plans.every((day) => (day.activities?.length || 0) >= min && (day.activities?.length || 0) <= max);
  } catch {
    return false;
  }
}

function rankingScore(spot: ItineraryGroundingSpot, interests: string[] | undefined): number {
  return spot.localley_score * 20 +
    (spot.local_percentage || 0) / 5 +
    interestScore(spot, interests) +
    (spot.verified ? 10 : 0) +
    (spotPhoto(spot) ? 12 : 0) +
    Math.min(5, (spot.trending_score || 0) * 5);
}

export function rankItineraryGroundingSpots(
  spots: ItineraryGroundingSpot[],
  preferences: ItineraryGroundingPreferences,
): ItineraryGroundingSpot[] {
  const threshold = minimumSpotScore(preferences.localnessLevel);
  const unique = new Map<string, ItineraryGroundingSpot>();

  for (const spot of spots) {
    const name = localizedText(spot.name);
    const description = localizedText(spot.description);
    if (!name || spot.localley_score < threshold) continue;
    if (description.length < MINIMUM_GROUNDING_DESCRIPTION_LENGTH) continue;
    if (!spotPhoto(spot)) continue;
    if (!spotCoordinates(spot)) continue;
    unique.set(normalizedName(name), spot);
  }

  return [...unique.values()]
    .map((spot) => ({ spot, score: rankingScore(spot, preferences.interests) }))
    .sort((left, right) => right.score - left.score)
    .map(({ spot }) => spot);
}

const PROMPT_CANDIDATE_LIMIT = 30;

/** The model sees a list number instead of the 36-character id: it writes the number for every stop, and
 * parseAndSanitizeItinerary puts the real id back. `before` = candidates of the earlier cities of the trip. */
export function buildItinerarySpotContext(spots: ItineraryGroundingSpot[], before = 0): string {
  return spots.slice(0, PROMPT_CANDIDATE_LIMIT).map((spot, index) => {
    const coordinates = spotCoordinates(spot);
    return JSON.stringify({
      spotId: before + index + 1,
      name: localizedText(spot.name),
      category: spot.category || "Local",
      subcategories: spot.subcategories || [],
      localleyScore: spot.localley_score,
      localPercentage: spot.local_percentage || null,
      address: localizedText(spot.address),
      description: localizedText(spot.description),
      bestTimes: localizedText(spot.best_times),
      lat: coordinates?.lat || null,
      lng: coordinates?.lng || null,
    });
  }).join("\n");
}

/** Empty when the model cannot see the chosen spot in the list; ensurePinnedSpot still adds a known one. */
export function pinnedPromptLine(spots: ItineraryGroundingSpot[], pinnedId: string | undefined): string {
  const index = pinnedId ? spots.slice(0, PROMPT_CANDIDATE_LIMIT).findIndex(({ id }) => id === pinnedId) : -1;
  return index < 0 ? "" : `\n- Must include: the traveler chose spotId ${index + 1}; put it in the plan.`;
}

function chooseDescription(activity: GeneratedActivity, spot: ItineraryGroundingSpot): string {
  const authoritative = localizedText(spot.description);
  return authoritative || activity.description?.trim() || "";
}

function hydrateActivity(
  activity: GeneratedActivity,
  spot: ItineraryGroundingSpot,
): GeneratedActivity {
  const coordinates = spotCoordinates(spot);
  return {
    ...activity,
    spotId: spot.id,
    name: localizedText(spot.name),
    address: localizedText(spot.address) || activity.address,
    description: chooseDescription(activity, spot),
    category: spot.category || activity.category || "Local",
    localleyScore: spot.localley_score,
    image: spotPhoto(spot) || activity.image,
    googlePlaceId: spot.google_place_id || undefined,
    lat: coordinates?.lat ?? activity.lat,
    lng: coordinates?.lng ?? activity.lng,
  };
}

function defaultActivity(spot: ItineraryGroundingSpot, index: number): GeneratedActivity {
  const times = ["11:00 AM", "3:00 PM", "7:00 PM", "9:00 PM"];
  const types = ["morning", "afternoon", "evening", "evening"] as const;
  const timingText = `${localizedText(spot.best_times)} ${categoryText(spot)}`.toLowerCase();
  const timing = /late|night|evening|bar|club|nightlife/.test(timingText)
    ? { time: "7:00 PM", type: "evening" as const }
    : /early|morning|breakfast/.test(timingText)
      ? { time: "9:00 AM", type: "morning" as const }
      : /lunch|noon/.test(timingText)
        ? { time: "12:00 PM", type: "afternoon" as const }
        : /afternoon/.test(timingText)
          ? { time: "3:00 PM", type: "afternoon" as const }
          : {
              time: times[Math.min(index, times.length - 1)],
              type: types[Math.min(index, types.length - 1)],
            };
  return hydrateActivity({
    name: localizedText(spot.name),
    time: timing.time,
    type: timing.type,
    duration: "1-2 hours",
    cost: "Varies",
  }, spot);
}

function distanceBetweenSpots(left: ItineraryGroundingSpot, right: ItineraryGroundingSpot): number {
  const a = spotCoordinates(left);
  const b = spotCoordinates(right);
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const radians = (value: number) => value * Math.PI / 180;
  const latitudeDelta = radians(b.lat - a.lat);
  const longitudeDelta = radians(b.lng - a.lng);
  const startLatitude = radians(a.lat);
  const endLatitude = radians(b.lat);
  const value = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function bestFillerSpot(
  spots: ItineraryGroundingSpot[],
  usedSpotIds: Set<string>,
  previousSpot: ItineraryGroundingSpot | undefined,
  usedGroups: Set<string>,
  preferredInterestGroup?: string,
  reservedSpotIds: Set<string> = new Set(),
): ItineraryGroundingSpot | undefined {
  // Stable minimum by diversity, then distance. Sorting the whole pool for each slot is expensive on long trips.
  let best: ItineraryGroundingSpot | undefined;
  let bestRepeat = 2;
  let bestDistance = Infinity;
  for (const spot of spots) {
    if (usedSpotIds.has(spot.id) || reservedSpotIds.has(spot.id)) continue;
    const group = spotCategoryGroup(spot);
    const repeat = Number(usedGroups.has(group));
    if (repeat > bestRepeat || (group === "market" && repeat)) continue;
    if (preferredInterestGroup && !spotMatchesInterestGroup(spot, preferredInterestGroup)) continue;
    const distance = previousSpot ? distanceBetweenSpots(previousSpot, spot) : 0;
    if (repeat < bestRepeat || distance < bestDistance) {
      best = spot;
      bestRepeat = repeat;
      bestDistance = distance;
      if (!previousSpot && !repeat) break;
    }
  }
  return best;
}

function matchingInterestGroups(spot: ItineraryGroundingSpot, groups: string[]): string[] {
  return groups.filter((group) => spotMatchesInterestGroup(spot, group));
}

function rebuildUsedGroups(
  selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }>,
): Set<string> {
  return new Set(selected.map(({ spot }) => spotCategoryGroup(spot)));
}

function replacementIndexForInterest(
  selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }>,
  requestedGroups: string[],
): number {
  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const matches = matchingInterestGroups(selected[index].spot, requestedGroups);
    if (matches.length === 0) return index;
    const allDuplicated = matches.every((group) =>
      selected.filter(({ spot }) => spotMatchesInterestGroup(spot, group)).length > 1,
    );
    if (allDuplicated) return index;
  }
  return selected.length - 1;
}

function maximumRouteLegKm(pace = "moderate"): number {
  if (pace === "relaxed") return 12;
  if (pace === "moderate") return 18;
  return 25;
}

function spotSupportsActivityTime(spot: ItineraryGroundingSpot, activity: GeneratedActivity): boolean {
  const bestTimes = localizedText(spot.best_times).toLowerCase();
  if (!bestTimes) return true;
  const activityMinutes = activityTimeMinutes(activity);
  const isMorning = activity.type === "morning" || activityMinutes < 12 * 60;
  const isEvening = activity.type === "evening" || activityMinutes >= 17 * 60;
  if (/early|morning|breakfast/.test(bestTimes) && isEvening) return false;
  if (/late|night|evening/.test(bestTimes) && isMorning) return false;
  if (/lunch|noon/.test(bestTimes) && isEvening) return false;
  return true;
}

function repairLongRouteLegs(
  selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }>,
  rankedSpots: ItineraryGroundingSpot[],
  usedSpotIds: Set<string>,
  pace: string | undefined,
  requestedGroups: string[],
): boolean {
  // Try both swap orders on copies and keep the narrower feasible day. Swapping the later stop first can drag the day
  // into a far area (property counterexample: a far first stop with a far same-kind neighbour, then a dense area):
  // the next leg then has no fix, while swapping the far first stop would have worked.
  let best: { plan: typeof selected; used: Set<string>; spread: number } | undefined;
  for (const earlierFirst of [false, true]) {
    const plan = [...selected];
    const used = new Set(usedSpotIds);
    if (!repairLongRouteLegsInOrder(plan, rankedSpots, used, pace, requestedGroups, earlierFirst)) continue;
    const spread = daySpreadKm(plan.map(({ spot }) => spot));
    if (!best || spread < best.spread) best = { plan, used, spread };
  }
  if (!best) {
    // Property counterexample (seed 788452552): two far stops on opposite sides, so no single swap fixes the leg.
    // Anchor on the most central stop and move every stop further than half a leg from it to one near it; by the
    // triangle inequality every leg is then within the limit.
    const plan = [...selected];
    const used = new Set(usedSpotIds);
    if (anchorDayOnCentralStop(plan, rankedSpots, used, pace, requestedGroups)) {
      best = { plan, used, spread: daySpreadKm(plan.map(({ spot }) => spot)) };
    }
  }
  if (!best) return false;
  selected.splice(0, selected.length, ...best.plan);
  usedSpotIds.clear();
  best.used.forEach((id) => usedSpotIds.add(id));
  return true;
}

function anchorDayOnCentralStop(
  selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }>,
  rankedSpots: ItineraryGroundingSpot[],
  usedSpotIds: Set<string>,
  pace: string | undefined,
  requestedGroups: string[],
): boolean {
  if (selected.length < 2) return true;
  const halfLeg = maximumRouteLegKm(pace) / 2;
  const reach = (index: number) => Math.max(...selected.map(({ spot }, other) =>
    other === index ? 0 : distanceBetweenSpots(selected[index].spot, spot)));
  // Try the most central stop first, then every other stop. Property counterexample (seed -1990322448): two far
  // stops next to each other and one stop in the dense area; the most central stop is a far one with no same-kind
  // neighbours, while anchoring on the dense-area stop works.
  const anchors = selected.map((_, index) => index).sort((left, right) => reach(left) - reach(right));
  for (const anchorIndex of anchors) {
    const plan = [...selected];
    const used = new Set(usedSpotIds);
    if (!anchorDayOn(plan, anchorIndex, rankedSpots, used, halfLeg, requestedGroups)) continue;
    selected.splice(0, selected.length, ...plan);
    usedSpotIds.clear();
    used.forEach((id) => usedSpotIds.add(id));
    return true;
  }
  return false;
}

function anchorDayOn(
  selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }>,
  anchorIndex: number,
  rankedSpots: ItineraryGroundingSpot[],
  usedSpotIds: Set<string>,
  halfLeg: number,
  requestedGroups: string[],
): boolean {
  const anchor = selected[anchorIndex].spot;
  for (let slot = 0; slot < selected.length; slot += 1) {
    const old = selected[slot].spot;
    if (slot === anchorIndex || distanceBetweenSpots(anchor, old) <= halfLeg) continue;
    const group = spotCategoryGroup(old);
    const interests = matchingInterestGroups(old, requestedGroups);
    const replacement = rankedSpots.find((spot) =>
      !usedSpotIds.has(spot.id) &&
      spotCategoryGroup(spot) === group &&
      interests.every((interest) => spotMatchesInterestGroup(spot, interest)) &&
      spotSupportsActivityTime(spot, selected[slot].activity) &&
      distanceBetweenSpots(anchor, spot) <= halfLeg,
    );
    if (!replacement) return false;
    usedSpotIds.delete(old.id);
    usedSpotIds.add(replacement.id);
    selected[slot] = { spot: replacement, activity: hydrateActivity(selected[slot].activity, replacement) };
  }
  return true;
}

function repairLongRouteLegsInOrder(
  selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }>,
  rankedSpots: ItineraryGroundingSpot[],
  usedSpotIds: Set<string>,
  pace: string | undefined,
  requestedGroups: string[],
  earlierFirst: boolean,
): boolean {
  const maximumLeg = maximumRouteLegKm(pace);
  for (let index = 1; index < selected.length; index += 1) {
    const previous = selected[index - 1].spot;
    const current = selected[index].spot;
    if (distanceBetweenSpots(previous, current) <= maximumLeg) continue;
    // Swap the later stop for one near the earlier stop, or the earlier stop for one near both of its neighbours
    // (property test PT2b: a 12.8 km first stop, then two stops of one dense area).
    const swapAt = (slot: number, near: ItineraryGroundingSpot[]): boolean => {
      const old = selected[slot].spot;
      const group = spotCategoryGroup(old);
      const interests = matchingInterestGroups(old, requestedGroups);
      const replacement = rankedSpots.find((spot) =>
        !usedSpotIds.has(spot.id) &&
        spotCategoryGroup(spot) === group &&
        interests.every((interest) => spotMatchesInterestGroup(spot, interest)) &&
        spotSupportsActivityTime(spot, selected[slot].activity) &&
        near.every((other) => distanceBetweenSpots(other, spot) <= maximumLeg),
      );
      if (!replacement) return false;
      usedSpotIds.delete(old.id);
      usedSpotIds.add(replacement.id);
      selected[slot] = { spot: replacement, activity: hydrateActivity(selected[slot].activity, replacement) };
      return true;
    };
    const beforePrevious = selected[index - 2]?.spot;
    const swapLater = () => swapAt(index, [previous]);
    const swapEarlier = () => swapAt(index - 1, beforePrevious ? [beforePrevious, current] : [current]);
    if (earlierFirst ? swapEarlier() || swapLater() : swapLater() || swapEarlier()) continue;
    return false;
  }
  return true;
}

/** Push PT2: the widest distance between any two stops of one day ("Each day groups spots that are near each other"). */
export function maximumDaySpreadKm(pace = "moderate"): number {
  if (pace === "relaxed") return 6;
  if (pace === "moderate") return 9;
  return 12;
}

function daySpreadKm(spots: ItineraryGroundingSpot[]): number {
  let widest = 0;
  for (let left = 0; left < spots.length; left += 1) {
    for (let right = left + 1; right < spots.length; right += 1) {
      widest = Math.max(widest, distanceBetweenSpots(spots[left], spots[right]));
    }
  }
  return widest;
}

type DaySlot = { activity: GeneratedActivity; spot: ItineraryGroundingSpot };

/** A spot that may take slot `index` of a day: unused, unreserved, keeps the slot's requested interests and time, no
 * second market, no same-kind neighbour, no leg over the pace limit. */
function canTakeDaySlot(
  candidate: ItineraryGroundingSpot,
  plan: ItineraryGroundingSpot[],
  index: number,
  slot: DaySlot,
  taken: Set<string>,
  reservedSpotIds: Set<string>,
  requestedGroups: string[],
  legLimit: number,
): boolean {
  if (taken.has(candidate.id) || reservedSpotIds.has(candidate.id)) return false;
  const group = spotCategoryGroup(candidate);
  const others = plan.filter((_, other) => other !== index);
  if (group === "market" && others.some((spot) => spotCategoryGroup(spot) === "market")) return false;
  const neighbours = [plan[index - 1], plan[index + 1]].filter(Boolean);
  if (neighbours.some((spot) => spotCategoryGroup(spot) === group || distanceBetweenSpots(spot, candidate) > legLimit)) return false;
  if (!matchingInterestGroups(slot.spot, requestedGroups).every((interest) => spotMatchesInterestGroup(candidate, interest))) return false;
  return spotSupportsActivityTime(candidate, slot.activity);
}

/**
 * Push PT2: the leg limit (repairLongRouteLegs) let a moderate Singapore day run Pulau Ubin -> East Coast -> Holland
 * Village (21.3 km wide, live 2026-12-07). A day wider than maximumDaySpreadKm is repaired in two steps:
 * 1. Anchor: for each stop as anchor, swap every stop farther than half the limit from it for the nearest eligible
 *    spot within half the limit (same kind first). Every pair is then within the limit (triangle inequality). The
 *    anchor that needs the fewest swaps wins.
 * 2. No anchor works: swap one stop at a time for the eligible spot that narrows the day most, until nothing narrows it
 *    (at most 2 swaps per stop, so the loop always ends). Best effort: a day may stay wide when the pool has no spot.
 */
function repairWideDay(
  selected: DaySlot[],
  rankedSpots: ItineraryGroundingSpot[],
  usedSpotIds: Set<string>,
  reservedSpotIds: Set<string>,
  pace: string | undefined,
  requestedGroups: string[],
): void {
  const limit = maximumDaySpreadKm(pace);
  const legLimit = maximumRouteLegKm(pace);
  if (daySpreadKm(selected.map(({ spot }) => spot)) <= limit) return;
  const swap = (index: number, spot: ItineraryGroundingSpot) => {
    const replaced = selected[index];
    usedSpotIds.delete(replaced.spot.id);
    usedSpotIds.add(spot.id);
    const { time, type, duration, cost } = replaced.activity;
    selected[index] = { spot, activity: hydrateActivity({ name: localizedText(spot.name), time, type, duration, cost }, spot) };
  };

  const radius = limit / 2;
  let bestSwaps: Array<{ index: number; spot: ItineraryGroundingSpot }> | undefined;
  selected.forEach(({ spot: anchor }, anchorIndex) => {
    const plan = selected.map(({ spot }) => spot);
    const taken = new Set(usedSpotIds);
    const swaps: Array<{ index: number; spot: ItineraryGroundingSpot }> = [];
    for (let index = 0; index < plan.length; index += 1) {
      if (index === anchorIndex || distanceBetweenSpots(plan[index], anchor) <= radius) continue;
      const slotGroup = spotCategoryGroup(selected[index].spot);
      const replacement = rankedSpots
        .filter((candidate) => distanceBetweenSpots(candidate, anchor) <= radius)
        .filter((candidate) => canTakeDaySlot(candidate, plan, index, selected[index], taken, reservedSpotIds, requestedGroups, legLimit))
        .sort((left, right) => Number(spotCategoryGroup(right) === slotGroup) - Number(spotCategoryGroup(left) === slotGroup)
          || distanceBetweenSpots(left, anchor) - distanceBetweenSpots(right, anchor))[0];
      if (!replacement) return;
      plan[index] = replacement;
      taken.delete(selected[index].spot.id);
      taken.add(replacement.id);
      swaps.push({ index, spot: replacement });
    }
    if (!bestSwaps || swaps.length < bestSwaps.length) bestSwaps = swaps;
  });
  if (bestSwaps) {
    bestSwaps.forEach(({ index, spot }) => swap(index, spot));
    return;
  }

  for (let round = 0; round < selected.length * 2; round += 1) {
    const plan = selected.map(({ spot }) => spot);
    const current = daySpreadKm(plan);
    if (current <= limit) return;
    let best: { index: number; spot: ItineraryGroundingSpot; spread: number } | undefined;
    selected.forEach((slot, index) => {
      for (const candidate of rankedSpots) {
        if (!canTakeDaySlot(candidate, plan, index, slot, usedSpotIds, reservedSpotIds, requestedGroups, legLimit)) continue;
        const spread = daySpreadKm(plan.map((spot, other) => other === index ? candidate : spot));
        if (spread < current - 0.05 && (!best || spread < best.spread)) best = { index, spot: candidate, spread };
      }
    });
    if (!best) return;
    swap(best.index, best.spot);
  }
}

function activityTimeMinutes(activity: GeneratedActivity): number {
  const value = activity.time?.trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (!value) return Number.POSITIVE_INFINITY;
  let hours = Number(value[1]) % 12;
  if (value[3].toUpperCase() === "PM") hours += 12;
  return hours * 60 + Number(value[2]);
}

const THEME_STOP_WORDS = new Set(["day", "the", "and", "local", "explore", "discoveries", "city"]);

function themePhrases(theme: string): string[] {
  return theme
    .split(/\s*(?:,|&|\+|\/|:|;|—|–|\s-\s|\band\b|\bwith\b|\bthen\b|\bvia\b|\bto\b|\bin\b)\s*/i)
    .map((phrase) => normalizedName(phrase))
    .filter((phrase) => phrase.length >= 3 && !THEME_STOP_WORDS.has(phrase));
}

/** Push PT2b: a phrase and every run of 2+ of its words. "east coast heritage" names "east coast" (live Singapore day 3
 * kept "East Coast Heritage and Sea Breeze" after grounding moved it to Botanic Gardens / Holland Village). */
function placeParts(phrase: string): string[] {
  const words = phrase.split(" ");
  const parts = [phrase];
  for (let size = words.length - 1; size >= 2; size -= 1) {
    for (let start = 0; start + size <= words.length; start += 1) parts.push(words.slice(start, start + size).join(" "));
  }
  return parts;
}

function mentionsPhrase(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${phrase} `);
}

function spotThemeText(spot: ItineraryGroundingSpot, withDescription = false): string {
  return normalizedName([
    localizedText(spot.name),
    localizedText(spot.address),
    withDescription ? localizedText(spot.description) : "",
  ].join(" "));
}

function titleFromSpots(spots: ItineraryGroundingSpot[]): string {
  const names = spots.map((spot) => localizedText(spot.name)).filter(Boolean).slice(0, 3);
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * A model day theme like "Little India and Kampong Glam" must not name a place that grounding moved to another day
 * or dropped. A theme phrase is stale when it names a spot outside this day (another day, the unused pool, or a
 * model pick that grounding skipped) and nothing in this day. A stale theme is replaced by the day's own spot names
 * (no theme for an empty day; the UI then shows its neutral day label).
 */
function themeForGroundedDay(
  theme: string | undefined,
  daySpots: ItineraryGroundingSpot[],
  otherTexts: string[],
): string | undefined {
  if (!theme) return theme;
  const dayTexts = daySpots.map((spot) => spotThemeText(spot, true));
  const stale = themePhrases(theme).flatMap(placeParts).some((phrase) =>
    !dayTexts.some((text) => mentionsPhrase(text, phrase)) &&
    otherTexts.some((text) => mentionsPhrase(text, phrase)),
  );
  return stale ? titleFromSpots(daySpots) || undefined : theme;
}

class GroundingError extends Error {}

export function groundGeneratedDailyPlans(
  dailyPlans: GeneratedDayPlan[],
  rankedSpots: ItineraryGroundingSpot[],
  preferences: ItineraryGroundingPreferences,
): GeneratedDayPlan[] {
  if (rankedSpots.length === 0) return dailyPlans;

  const spotsById = new Map(rankedSpots.map((spot) => [spot.id, spot]));
  const spotsByName = new Map(
    rankedSpots.map((spot) => [normalizedName(localizedText(spot.name)), spot]),
  );
  const usedSpotIds = new Set<string>();
  const { min, max } = getPaceStopRange(preferences.pace);
  const requestedGroups = requestedInterestGroups(preferences.interests);

  const groundedPlans = Array.from({ length: preferences.days }, (_, dayIndex) => {
    const day = dailyPlans[dayIndex] || {
      day: dayIndex + 1,
      theme: `Local discoveries — day ${dayIndex + 1}`,
      activities: [],
    };
    const selected: Array<{ activity: GeneratedActivity; spot: ItineraryGroundingSpot }> = [];
    let usedGroups = new Set<string>();
    const requiredGroups = requestedGroups.filter((_, index) => index % preferences.days === dayIndex);
    const futureGroups = requestedGroups.filter((_, index) => index % preferences.days > dayIndex);
    const remainingDays = preferences.days - dayIndex - 1;
    const reservedSpotIds = new Set<string>();
    for (const interest of futureGroups) {
      const reserved = rankedSpots.find(
        (spot) => !usedSpotIds.has(spot.id) && spotMatchesInterestGroup(spot, interest),
      );
      if (reserved) reservedSpotIds.add(reserved.id);
    }
    const availableUnusedSpots = rankedSpots.filter((spot) => !usedSpotIds.has(spot.id));
    const availableUnusedMarkets = availableUnusedSpots.filter(
      (spot) => spotCategoryGroup(spot) === "market",
    ).length;
    const futureMarketSlots = Math.min(remainingDays, availableUnusedMarkets);
    const futureNonMarketsNeeded = Math.max(0, remainingDays * min - futureMarketSlots);
    const nonMarketReservationCandidates = availableUnusedSpots
      .filter((spot) => spotCategoryGroup(spot) !== "market")
      .filter((spot) => !reservedSpotIds.has(spot.id))
      .sort((left, right) => {
        const leftNeededNow = requiredGroups.some((interest) => spotMatchesInterestGroup(left, interest)) ? 1 : 0;
        const rightNeededNow = requiredGroups.some((interest) => spotMatchesInterestGroup(right, interest)) ? 1 : 0;
        return leftNeededNow - rightNeededNow;
      });
    nonMarketReservationCandidates
      .slice(0, futureNonMarketsNeeded)
      .forEach((spot) => reservedSpotIds.add(spot.id));
    const availableForCurrentDay = rankedSpots.length - usedSpotIds.size - remainingDays * min;
    const dayMax = Math.min(max, Math.max(min, availableForCurrentDay));

    for (const activity of day.activities || []) {
      const spot = (activity.spotId && spotsById.get(activity.spotId)) ||
        spotsByName.get(normalizedName(activity.name || ""));
      if (!spot || usedSpotIds.has(spot.id) || reservedSpotIds.has(spot.id)) continue;
      const group = spotCategoryGroup(spot);
      if (group === "market" && usedGroups.has("market")) continue;
      if (selected.at(-1) && spotCategoryGroup(selected.at(-1)!.spot) === group) continue;
      selected.push({ activity: hydrateActivity(activity, spot), spot });
      usedSpotIds.add(spot.id);
      usedGroups.add(group);
      if (selected.length === dayMax) break;
    }

    while (selected.length < min) {
      const filler = bestFillerSpot(
        rankedSpots,
        usedSpotIds,
        selected.at(-1)?.spot,
        usedGroups,
        undefined,
        reservedSpotIds,
      );
      if (!filler) break;
      selected.push({ activity: defaultActivity(filler, selected.length), spot: filler });
      usedSpotIds.add(filler.id);
      usedGroups.add(spotCategoryGroup(filler));
    }

    for (const interest of requiredGroups) {
      if (selected.some(({ spot }) => spotMatchesInterestGroup(spot, interest))) continue;
      let removedEntry: { activity: GeneratedActivity; spot: ItineraryGroundingSpot } | undefined;
      let removedIndex = -1;
      if (selected.length >= dayMax) {
        removedIndex = replacementIndexForInterest(selected, requestedGroups);
        removedEntry = selected[removedIndex];
        usedSpotIds.delete(removedEntry.spot.id);
        selected.splice(removedIndex, 1);
        usedGroups = rebuildUsedGroups(selected);
      }
      const filler = bestFillerSpot(
        rankedSpots,
        usedSpotIds,
        selected.at(-1)?.spot,
        usedGroups,
        interest,
        reservedSpotIds,
      );
      if (!filler) {
        if (removedEntry) {
          selected.splice(removedIndex, 0, removedEntry);
          usedSpotIds.add(removedEntry.spot.id);
          usedGroups = rebuildUsedGroups(selected);
        }
        continue;
      }
      selected.push({ activity: defaultActivity(filler, selected.length), spot: filler });
      usedSpotIds.add(filler.id);
      usedGroups.add(spotCategoryGroup(filler));
    }

    selected.sort((left, right) => activityTimeMinutes(left.activity) - activityTimeMinutes(right.activity));
    const routeIsFeasible = repairLongRouteLegs(
      selected,
      rankedSpots,
      usedSpotIds,
      preferences.pace,
      requestedGroups,
    );
    if (!routeIsFeasible) {
      throw new GroundingError(`Could not build a geographically feasible route for day ${dayIndex + 1}.`);
    }
    repairWideDay(selected, rankedSpots, usedSpotIds, reservedSpotIds, preferences.pace, requestedGroups);

    return {
      ...day,
      day: day.day || dayIndex + 1,
      activities: selected.map(({ activity }) => activity),
      _groundedSpots: selected.map(({ spot }) => spot),
    };
  });

  const titledPlans: GeneratedDayPlan[] = groundedPlans.map(({ _groundedSpots: daySpots, ...day }, dayIndex) => {
    if (!dailyPlans[dayIndex]) return day;
    const dayIds = new Set(daySpots.map((spot) => spot.id));
    const otherTexts = rankedSpots.filter((spot) => !dayIds.has(spot.id)).map((spot) => spotThemeText(spot));
    for (const activity of dailyPlans[dayIndex]?.activities || []) {
      if (activity.spotId && dayIds.has(activity.spotId)) continue;
      const name = normalizedName(activity.name || "");
      if (name && !daySpots.some((spot) => normalizedName(localizedText(spot.name)) === name)) otherTexts.push(name);
    }
    return { ...day, theme: themeForGroundedDay(day.theme, daySpots, otherTexts) };
  });

  for (const interest of requestedGroups) {
    const covered = titledPlans.some((day) =>
      (day.activities || []).some((activity) => {
        const spot = activity.spotId ? spotsById.get(activity.spotId) : undefined;
        return Boolean(spot && spotMatchesInterestGroup(spot, interest));
      }),
    );
    if (!covered) {
      throw new GroundingError(`Could not cover the requested ${interest} interest with verified spots.`);
    }
  }

  return titledPlans;
}

/**
 * "Add to trip" on a spot card or spot page opens the planner with ?spot=<id>. Move that spot to the top of the
 * ranked pool so it is in the model's candidate list (only the first 30 are sent). A twin row (same name, other id)
 * that won the name dedupe stands in for it. A chosen spot that the ranking dropped only for its short description or
 * localness score is pinned from the pool. Returns the pinned id, or undefined when the spot cannot ground a trip
 * (other city, hidden, no photo/coordinates).
 */
export function pinSelectedSpot(
  rankedSpots: ItineraryGroundingSpot[],
  pool: ItineraryGroundingSpot[],
  spotId: string | undefined,
): { spots: ItineraryGroundingSpot[]; pinnedId?: string } {
  if (!spotId) return { spots: rankedSpots };
  let pinned = rankedSpots.find((spot) => spot.id === spotId);
  if (!pinned) {
    const source = pool.find((spot) => spot.id === spotId);
    const name = source ? normalizedName(localizedText(source.name)) : "";
    pinned = name ? rankedSpots.find((spot) => normalizedName(localizedText(spot.name)) === name) : undefined;
    // The visitor chose this spot, so a short description or a low localness score does not drop it. It still
    // needs a real photo and coordinates to render and route the stop.
    if (!pinned && name && getFirstRealDisplaySpotPhoto(source?.photos) && parseSpotCoordinates(source?.location)) {
      pinned = source;
    }
  }
  if (!pinned) return { spots: rankedSpots };
  return { spots: [pinned, ...rankedSpots.filter((spot) => spot !== pinned)], pinnedId: pinned.id };
}

/**
 * Push DA1: the grounding pool for one request. A chosen spot far from the rest of the city pool (Min Buri Old
 * Market sits 25 km east of central Bangkok) is pinned first, so no day route can start there and the filler check
 * failed: the visitor got "cannot plan Bangkok" while the same request without the spot works. The pin may never
 * turn a plan into a failure: when the pinned pool fails and the pool without that spot passes, plan without it.
 */
export function groundItineraryPool(
  pool: ItineraryGroundingSpot[],
  preferences: ItineraryGroundingPreferences,
  spotId: string | undefined,
): { spots: ItineraryGroundingSpot[]; pinnedId?: string; covered: boolean; pinSkipped?: boolean } {
  const ranked = rankItineraryGroundingSpots(pool, preferences);
  const pinned = pinSelectedSpot(ranked, pool, spotId);
  if (hasItineraryGroundingCoverage(pinned.spots, preferences)) return { ...pinned, covered: true };
  if (pinned.pinnedId) {
    const withoutPin = ranked.filter((spot) => spot.id !== pinned.pinnedId);
    if (hasItineraryGroundingCoverage(withoutPin, preferences)) return { spots: withoutPin, covered: true, pinSkipped: true };
  }
  return { ...pinned, covered: false };
}

/**
 * The pinned spot must be in the trip the visitor asked for. If the model and the grounding left it out, it takes
 * the slot (time, type, duration) of the nearest stop whose removal keeps every requested interest covered.
 */
export function ensurePinnedSpot(
  dailyPlans: GeneratedDayPlan[],
  rankedSpots: ItineraryGroundingSpot[],
  pinnedId: string | undefined,
  preferences: ItineraryGroundingPreferences,
): GeneratedDayPlan[] {
  const pinned = pinnedId ? rankedSpots.find((spot) => spot.id === pinnedId) : undefined;
  if (!pinned) return dailyPlans;
  if (dailyPlans.some((day) => (day.activities || []).some((activity) => activity.spotId === pinned.id))) return dailyPlans;

  const spotsById = new Map(rankedSpots.map((spot) => [spot.id, spot]));
  const groups = requestedInterestGroups(preferences.interests);
  const slots = dailyPlans.flatMap((day, dayIndex) => (day.activities || []).map((activity, index) => ({ dayIndex, index, activity })));
  const covers = (skip: { dayIndex: number; index: number }) => groups.every((group) =>
    spotMatchesInterestGroup(pinned, group) || slots.some((slot) => {
      if (slot.dayIndex === skip.dayIndex && slot.index === skip.index) return false;
      const spot = slot.activity.spotId ? spotsById.get(slot.activity.spotId) : undefined;
      return Boolean(spot && spotMatchesInterestGroup(spot, group));
    }));
  const distance = (activity: GeneratedActivity) => {
    const spot = activity.spotId ? spotsById.get(activity.spotId) : undefined;
    return spot ? distanceBetweenSpots(spot, pinned) : Number.POSITIVE_INFINITY;
  };
  const target = slots.filter(covers).sort((left, right) => distance(left.activity) - distance(right.activity))[0];
  if (!target) return dailyPlans;

  const { time, type, duration, cost } = target.activity;
  return dailyPlans.map((day, dayIndex) => dayIndex !== target.dayIndex ? day : {
    ...day,
    activities: (day.activities || []).map((activity, index) => index !== target.index ? activity
      : hydrateActivity({ name: localizedText(pinned.name), time, type, duration, cost }, pinned)),
  });
}

function dayGroupsOf(ids: string[], spotsById: Map<string, ItineraryGroundingSpot>, skipId: string): string[] {
  return ids.filter((id) => id && id !== skipId)
    .map((id) => spotsById.get(id))
    .filter((spot): spot is ItineraryGroundingSpot => Boolean(spot))
    .map(spotCategoryGroup);
}

/** Push DA1: the spot page promises "a free day around X", so the pinned spot's day stays near it. */
export const PINNED_DAY_RADIUS_KM = 3;

/**
 * Push DA1: the pinned spot sat in Day 1 while the other Day-1 stops were 3-4 km away in another district (Sajik Park
 * with Mapo markets and parks). Each other stop of the pinned day farther than radiusKm from the pinned spot swaps for
 * the nearest unused verified spot inside the radius of the same kind (category group), with the same requested
 * interest cover and a fit for the stop's time. Without a same-kind spot (live 2026-12-06: Sadang Station Underground,
 * shopping, 10.1 km, and the only near shopping spot was already planned) it takes the nearest unused spot of another
 * kind with the same cover and time fit, preferring a kind the day does not have yet and never a second market.
 * Without any such spot the stop stays. Stop count, times, the other days and the interest cover never change.
 */
export function keepPinnedDayNear(
  dailyPlans: GeneratedDayPlan[],
  rankedSpots: ItineraryGroundingSpot[],
  pinnedId: string | undefined,
  preferences: ItineraryGroundingPreferences,
  radiusKm: number = PINNED_DAY_RADIUS_KM,
): GeneratedDayPlan[] {
  const pinned = pinnedId ? rankedSpots.find((spot) => spot.id === pinnedId) : undefined;
  if (!pinned) return dailyPlans;
  const dayIndex = dailyPlans.findIndex((day) => (day.activities || []).some((activity) => activity.spotId === pinned.id));
  if (dayIndex < 0) return dailyPlans;

  const spotsById = new Map(rankedSpots.map((spot) => [spot.id, spot]));
  const groups = requestedInterestGroups(preferences.interests);
  const usedSpotIds = new Set(dailyPlans.flatMap((day) =>
    (day.activities || []).map((activity) => activity.spotId).filter((id): id is string => Boolean(id))));
  const pinnedDayIds = (dailyPlans[dayIndex].activities || []).map((activity) => activity.spotId || "");
  let changed = false;
  const activities = (dailyPlans[dayIndex].activities || []).map((activity) => {
    const current = activity.spotId ? spotsById.get(activity.spotId) : undefined;
    if (!current || current.id === pinned.id || distanceBetweenSpots(current, pinned) <= radiusKm) return activity;
    const group = spotCategoryGroup(current);
    const cover = matchingInterestGroups(current, groups);
    const near = rankedSpots
      .filter((spot) => !usedSpotIds.has(spot.id))
      .filter((spot) => cover.every((interest) => spotMatchesInterestGroup(spot, interest)))
      .filter((spot) => spotSupportsActivityTime(spot, activity))
      .map((spot) => ({ spot, km: distanceBetweenSpots(spot, pinned) }))
      .filter(({ km }) => km <= radiusKm)
      .sort((left, right) => left.km - right.km);
    const dayGroups = new Set(dayGroupsOf(pinnedDayIds, spotsById, current.id));
    const replacement = near.find(({ spot }) => spotCategoryGroup(spot) === group)?.spot
      ?? near.filter(({ spot }) => spotCategoryGroup(spot) !== "market" || !dayGroups.has("market"))
        .sort((left, right) => Number(dayGroups.has(spotCategoryGroup(left.spot)))
          - Number(dayGroups.has(spotCategoryGroup(right.spot))) || left.km - right.km)[0]?.spot;
    if (!replacement) return activity;
    pinnedDayIds[pinnedDayIds.indexOf(current.id)] = replacement.id;
    usedSpotIds.delete(current.id);
    usedSpotIds.add(replacement.id);
    changed = true;
    const { time, type, duration, cost } = activity;
    return hydrateActivity({ name: localizedText(replacement.name), time, type, duration, cost }, replacement);
  });
  if (!changed) return dailyPlans;
  return dailyPlans.map((day, index) => index === dayIndex ? { ...day, activities } : day);
}

export interface CoverageSuggestion {
  days: number;
  pace: string;
  interests: string[];
}

const SUGGESTION_PACE = "relaxed";
const MAX_SUGGESTION_CHECKS = 12;

/**
 * Push CG3: a 422 told the visitor "try fewer days, a slower pace, or broader interests" without
 * saying which one works. This walks the smallest changes first (keep the trip length) and returns
 * the first mix the deterministic coverage check accepts, or null. `covers` runs the same
 * rank + pin + coverage steps as the route, so the suggestion is never a second 422.
 * At most MAX_SUGGESTION_CHECKS checks run, so a 14-day request stays cheap.
 */
export function suggestCoverageFallback(
  preferences: ItineraryGroundingPreferences,
  covers: (preferences: ItineraryGroundingPreferences) => boolean,
): CoverageSuggestion | null {
  const pace = preferences.pace || "moderate";
  const interests = preferences.interests ?? [];
  const candidates: CoverageSuggestion[] = [];
  if (interests.length > 0) candidates.push({ days: preferences.days, pace, interests: [] });
  if (pace !== SUGGESTION_PACE) candidates.push({ days: preferences.days, pace: SUGGESTION_PACE, interests });
  if (interests.length > 0 && pace !== SUGGESTION_PACE) {
    candidates.push({ days: preferences.days, pace: SUGGESTION_PACE, interests: [] });
  }
  for (let days = preferences.days - 1; days >= 1; days -= 1) {
    candidates.push({ days, pace, interests });
    if (pace !== SUGGESTION_PACE) candidates.push({ days, pace: SUGGESTION_PACE, interests: [] });
  }
  for (const candidate of candidates.slice(0, MAX_SUGGESTION_CHECKS)) {
    if (covers({ ...preferences, ...candidate })) return candidate;
  }
  return null;
}

export function describeCoverageSuggestion(suggestion: CoverageSuggestion, requestedInterests: string[] = []): string {
  const parts = [`${suggestion.days}-day`];
  if (suggestion.pace === SUGGESTION_PACE) parts.push("relaxed");
  const label = `${parts.join(" ")} plan`;
  return requestedInterests.length > 0 && suggestion.interests.length === 0 ? `${label} with all interests` : label;
}

const RELAXED_LOCALNESS_FLOOR = 3;

/**
 * Nils 2026-12-17 ("fix this hard"): "Hidden gems" (localness 5) with a few interests failed for Seoul and the
 * planner showed "Try a smaller plan". The visitor asked for a trip length, so keep it and quietly widen the mix
 * instead: lower the localness bar step by step, then keep only the interests the city pool can serve, then plan
 * at a relaxed pace. Finally try one distinct stop per day with free time. Returns the first mix that passes the same rank + pin + coverage check as the route, or null
 * (then the route offers the existing fewer-days suggestion). At most ~8 coverage checks run.
 */
export function relaxGroundingToFit(
  pool: ItineraryGroundingSpot[],
  preferences: ItineraryGroundingPreferences,
  covers: (preferences: ItineraryGroundingPreferences) => boolean,
): ItineraryGroundingPreferences | null {
  const asked = preferences.localnessLevel ?? 3;
  const interests = preferences.interests ?? [];
  const levels: number[] = [];
  for (let level = Math.min(asked, 5) - 1; level >= RELAXED_LOCALNESS_FLOOR; level -= 1) levels.push(level);
  const floor = Math.min(asked, RELAXED_LOCALNESS_FLOOR);
  const keyOf = (candidate: ItineraryGroundingPreferences) =>
    JSON.stringify([candidate.localnessLevel ?? 3, candidate.pace || "moderate", candidate.interests ?? []]);
  // The request as asked already failed in the route.
  const tried = new Set<string>([keyOf(preferences)]);
  const attempt = (candidate: ItineraryGroundingPreferences): ItineraryGroundingPreferences | null => {
    const key = keyOf(candidate);
    if (tried.has(key)) return null;
    tried.add(key);
    return covers(candidate) ? candidate : null;
  };

  for (const level of levels) {
    const found = attempt({ ...preferences, localnessLevel: level });
    if (found) return found;
  }

  // Keep the interests that at least one usable spot serves; drop only the ones the city cannot fill yet.
  const ranked = rankItineraryGroundingSpots(pool, { ...preferences, localnessLevel: floor });
  const servable = interests.filter((interest) =>
    requestedInterestGroups([interest]).every((group) => ranked.some((spot) => spotMatchesInterestGroup(spot, group))));
  const paces = [preferences.pace || "moderate", ...(preferences.pace === SUGGESTION_PACE ? [] : [SUGGESTION_PACE])];
  for (const pace of paces) {
    for (const kept of servable.length > 0 && servable.length < interests.length ? [servable, []] : [interests, []]) {
      const found = attempt({ ...preferences, localnessLevel: floor, interests: kept, pace });
      if (found) return found;
    }
  }
  // This internal pace keeps all days even when the town has too few close pairs.
  // Never reuse a spot or accept an empty day. Include a possible low-score pin in the capacity estimate.
  if (pool.length >= preferences.days) {
    for (const kept of [servable, []]) {
      const found = attempt({ ...preferences, localnessLevel: floor, interests: kept, pace: "flexible" });
      if (found) return found;
    }
  }
  return null;
}

/** Resolve each city separately. Keep the successful pool (including pin decisions) for the actual plan. */
export function fitItineraryPool(
  pool: ItineraryGroundingSpot[],
  asked: ItineraryGroundingPreferences,
  spotId?: string,
  ground = (p: ItineraryGroundingPreferences) => groundItineraryPool(pool, p, spotId),
) {
  const initial = ground(asked);
  if (initial.covered) return { ...initial, effective: asked };
  let result = initial;
  const effective = relaxGroundingToFit(pool, asked, (candidate) => {
    result = ground(candidate);
    return result.covered;
  });
  return effective ? { ...result, effective } : { ...initial, effective: asked };
}

/** A model can choose an infeasible order even when the deterministic coverage check succeeded. */
export function groundCoveredDays(
  days: GeneratedDayPlan[],
  spots: ItineraryGroundingSpot[],
  effective: ItineraryGroundingPreferences,
): GeneratedDayPlan[] {
  const { min, max } = getPaceStopRange(effective.pace);
  try {
    const plans = groundGeneratedDailyPlans(days, spots, effective);
    if (plans.length === effective.days && plans.every(({ activities }) =>
      activities && activities.length >= min && activities.length <= max)) return plans;
  } catch (error) {
    if (!(error instanceof GroundingError)) throw error;
  }
  return groundGeneratedDailyPlans([], spots, effective);
}
