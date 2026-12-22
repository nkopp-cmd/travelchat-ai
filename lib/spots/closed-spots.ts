/**
 * R2b-4 (2026-12-22): places whose own sourced text says they are closed. The planner, chat, lists, hubs and sitemap
 * must not send a traveller there; the spot page stays open for saved trips and says that the place is closed.
 * Exact English names (SQL LIKE patterns, max 50 bytes on D1). Remove a temporary name when the place reopens.
 */
export const CLOSED_SPOT_NAME_PATTERNS = [
    // Closed for good
    "Shikishima Onsen",
    "NHK Studio Park",
    "Japan Football Museum",
    "Far East Cafe",
    "Somewhere Bookshop",
    "Mitsuo Aida Museum",
    "Higashi Osaka Municipal Folk Museum",
    // Closed for works, no visit possible now
    "sky100 Hong Kong Observation Deck",
    "Homi Villa",
    "Yau Ma Tei Theatre",
    "NUS Baba House", // due to reopen in 2027
    "Biwako Hall Center for the Performing Arts, Shiga",
    "Japan Crafts Museum",
    "Kwoh-ting Li's Residence",
    "Kodansha Noma Memorial Museum",
    "Vietnam National Museum of History (Trang Tien%",
    "Tenri University Sankokan Museum", // through 2027-03-16
    "Space Fantasy - The Ride",
] as const;

const EXACT = new Set<string>(CLOSED_SPOT_NAME_PATTERNS.filter((name) => !name.endsWith("%")).map((name) => name.toLowerCase()));
const PREFIXES = CLOSED_SPOT_NAME_PATTERNS.filter((name) => name.endsWith("%")).map((name) => name.slice(0, -1).toLowerCase());

export function isClosedSpotName(name: string): boolean {
    const key = name.trim().toLowerCase();
    return EXACT.has(key) || PREFIXES.some((prefix) => key.startsWith(prefix));
}
