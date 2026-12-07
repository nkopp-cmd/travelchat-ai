// Push CD2: meta descriptions for the city hub (/spots/city/<slug>) and the A-Z list. Searchers do not know the internal
// "Localley Score"; the snippet says what the page gives and ends with the free trip planner as the next step.
export const HUB_META_TAIL = "Plan your days free with the trip planner.";

export const singaporeHubSnippet = {
  title: "Hidden gems in Singapore: Markets and Cafes",
  description: "Find markets, cafés and other local spots in Singapore. Filter by neighbourhood or see what’s open now, then use the free planner to build your day.",
};

// City-states (Singapore, Hong Kong, Macau) have the same city and country name: say it once.
export function placeName(city: string, country: string): string {
  return city.trim().toLowerCase() === country.trim().toLowerCase() ? city : `${city}, ${country}`;
}

export function cityHubDescription(city: string, country: string): string {
  return `Hidden gems in ${placeName(city, country)}: cafes, food, bars and sights locals pick. Filter by area and open now. ${HUB_META_TAIL}`;
}

export const SPOTS_INDEX_DESCRIPTION =
  `Local favorites in Seoul, Tokyo, Bangkok, Singapore and more Asian cities: cafes, food, bars and sights locals pick. ${HUB_META_TAIL}`;

// Push SD4: GSC queries for the A-Z lists are "places in <city>", "places to hang out in kl", "<city> location list"
// (positions 7-58, 0 clicks, 2026-09-07..2026-12-05). Title and snippet lead with those words.
export function cityAzTitle(city: string, count: number): string {
  return `Places in ${city}: all ${count} local spots, A–Z`;
}

export function cityAzDescription(city: string, country: string): string {
  return `Places in ${placeName(city, country)} to eat, shop and hang out: every local spot A to Z, with tips and the map. ${HUB_META_TAIL}`;
}
