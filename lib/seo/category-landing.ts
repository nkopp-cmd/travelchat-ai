import { BEAUTY_CATEGORY, BEAUTY_GROUPS, DEFAULT_BEAUTY_GROUPS, beautyGroup } from "@/lib/spots/beauty-category.mjs";
import { cityHubPath } from "@/lib/spots/hub-url";
import type { SpotsFilterParams } from "@/lib/spots/types";

/**
 * Plan B7 (localley-beauty-spots.md): a city hub filtered to Beauty is its own search page ("spas in Seoul") once
 * the city has enough Beauty spots. Below the minimum it keeps the hub canonical (thin page, F4 rule).
 */
export const BEAUTY_LANDING_MIN = 5;

const KOREAN = new Set(["KR"]);

/** True for /spots/city/<slug>?category=Beauty with at most the view key and page 1: the one landing URL per city. */
export function isBeautyLandingRequest(params: SpotsFilterParams): boolean {
  if (!params.city || params.category !== BEAUTY_CATEGORY) return false;
  if (params.score || params.sort || params.search) return false;
  return !params.page || params.page === "1";
}

export function beautyLandingPath(citySlug: string): string {
  return `${cityHubPath(citySlug)}?category=${BEAUTY_CATEGORY}`;
}

export function beautyLandingTitle(city: { name: string; countryCode?: string }): string {
  return KOREAN.has(city.countryCode ?? "")
    ? `Spas, massage & K-beauty shopping in ${city.name}`
    : `Spas, massage & beauty shops in ${city.name}`;
}

/** Push NZ2: also the meta description, so it stays within the 50-170 char seo-check window for every city. */
export function beautyLandingDescription(cityName: string, count: number): string {
  return `${count} spas, bathhouses, massage and beauty spots in ${cityName}, picked by locals: what each is good for `
    + "and how to fit it into a trip. No medical clinics.";
}

/** Push OD1: Clinics rows do not count; the landing lists the default Beauty view and its copy says "No medical clinics". */
export function countBeautyEntries(entries: readonly { category: string | null; clinic?: boolean }[]): number {
  return entries.filter((entry) => entry.category === BEAUTY_CATEGORY && !entry.clinic).length;
}

/**
 * Push OA1: a Beauty spot page links its city's Beauty landing, but only when that landing qualifies
 * (>= BEAUTY_LANDING_MIN in the same hourly directory the landing counts), so the link never lands on the plain hub.
 */
export function beautyLandingLink(
  spot: { category?: string | null },
  city: { slug: string; name: string } | null,
  directory: readonly { category: string | null }[],
): { href: string; label: string } | null {
  if (!city || spot.category !== BEAUTY_CATEGORY) return null;
  if (countBeautyEntries(directory) < BEAUTY_LANDING_MIN) return null;
  return { href: beautyLandingPath(city.slug), label: `More spas & beauty in ${city.name}` };
}

type LandingSpot = { name: string; category?: string | null; subcategories?: readonly string[] | null; areaName?: string | null };

/** The public Beauty group of a listed spot: its tagged group, else the keyword match, else "Beauty services". */
export function landingBeautyGroup(spot: LandingSpot): string {
  const tags = spot.subcategories ?? [];
  const tagged = tags.find((tag) => (BEAUTY_GROUPS as readonly string[]).includes(tag));
  return tagged ?? beautyGroup(`${spot.name} ${tags.join(" ")}`) ?? "Beauty services";
}

const GROUP_WORDS: Record<string, string> = {
  "Spa & bath": "spas, bathhouses and massage places",
  "Beauty services": "hair, nail and beauty salons",
  Cosmetics: "cosmetics and beauty shops",
};

function list(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * FAQ for the landing, built only from our own rows: the total, the count per public group and the areas with the
 * most listed spots. A question without data is left out; clinics are never counted.
 */
export function beautyLandingFaq(cityName: string, total: number, spots: readonly LandingSpot[]): { question: string; answer: string }[] {
  const beauty = spots.filter((spot) => spot.category === BEAUTY_CATEGORY);
  const groups = new Map<string, number>();
  for (const spot of beauty) {
    const group = landingBeautyGroup(spot);
    if ((DEFAULT_BEAUTY_GROUPS as readonly string[]).includes(group)) groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  const areas = new Map<string, number>();
  for (const spot of beauty) {
    const area = spot.areaName?.trim();
    if (area && area !== cityName) areas.set(area, (areas.get(area) ?? 0) + 1);
  }
  const topAreas = [...areas.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([area]) => area);
  const faq: { question: string; answer: string }[] = [];
  const parts = DEFAULT_BEAUTY_GROUPS.filter((group) => groups.has(group)).map((group) => `${groups.get(group)} ${GROUP_WORDS[group]}`);
  faq.push({
    question: `How many spas and beauty spots does Localley list in ${cityName}?`,
    answer: parts.length && beauty.length === total
      ? `${total} right now: ${list(parts)}.`
      : `${total} right now, from spas and bathhouses to beauty salons and cosmetics shops.`,
  });
  if (topAreas.length) {
    faq.push({
      question: `Which areas of ${cityName} have the most spas and beauty spots?`,
      answer: `${list(topAreas)} have the most of the spots on this page.`,
    });
  }
  faq.push({
    question: `Does Localley list cosmetic or medical clinics in ${cityName}?`,
    answer: "No. This page lists spas, baths, massage, salons and cosmetics shops only. Medical clinics are not listed.",
  });
  return faq;
}

/** The planner interest a Beauty hub plan opens with (lib/trips/planner-query.ts ALLOWED_INTERESTS). */
export const BEAUTY_PLANNER_INTEREST = "Beauty & Spa";

/**
 * Push NZ1: the hub "Plan a free trip" button. A hub filtered to Beauty opens the planner with the Beauty & Spa
 * interest set, so the plan it builds matches the page the visitor came from. No planner city: the plain planner.
 */
export function hubPlanLink(plannerCityName: string | null | undefined, category?: string | null): { href: string; label: string } {
  if (!plannerCityName) return { href: "/itineraries/new", label: "Plan a free trip" };
  if (category === BEAUTY_CATEGORY) {
    const query = new URLSearchParams({ city: plannerCityName, interests: BEAUTY_PLANNER_INTEREST });
    return { href: `/itineraries/new?${query}`, label: `Plan a free ${plannerCityName} trip with spas & beauty` };
  }
  return { href: `/itineraries/new?${new URLSearchParams({ city: plannerCityName })}`, label: `Plan a free ${plannerCityName} trip` };
}
