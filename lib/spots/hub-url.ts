/**
 * Push FF1: city hubs live at a path (/spots/city/<slug>), not a query (/spots?city=<slug>). Google indexed the
 * /spots/a-z/<city> paths within a week but left all 9 ?city= hubs "discovered/unknown" for a month: it treats the
 * query as a facet of /spots. The old query URL 301s here (middleware.ts spotsCityRedirect).
 */
export const CITY_HUB_PREFIX = "/spots/city/";
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HUB_PATH = /^\/spots\/city\/([a-z0-9][a-z0-9-]{0,63})\/?$/;

/** Path of one city hub. */
export function cityHubPath(slug: string): string {
    return `${CITY_HUB_PREFIX}${encodeURIComponent(slug)}`;
}

/** The hub city slug of a pathname (/spots/city/seoul -> "seoul"), else null. */
export function hubCityFromPath(pathname: string | null | undefined): string | null {
    return pathname ? HUB_PATH.exec(pathname)?.[1] ?? null : null;
}

/**
 * The listing filters of the current URL, with the city of a path hub folded in as `city`, so client code that
 * edits filters keeps working on both /spots?... and /spots/city/<slug>?...
 */
export function listingParams(pathname: string | null | undefined, search: string): URLSearchParams {
    const params = new URLSearchParams(search);
    const city = hubCityFromPath(pathname);
    if (city && !params.has("city")) params.set("city", city);
    return params;
}

/** The listing URL for a set of filters: a valid `city` moves into the path; everything else stays a query. */
export function spotsListingHref(params: URLSearchParams | string): string {
    const rest = new URLSearchParams(params);
    const city = rest.get("city");
    rest.delete("city");
    const base = city && SLUG.test(city) ? cityHubPath(city) : "/spots";
    if (city && !SLUG.test(city)) rest.set("city", city);
    const query = rest.toString();
    return query ? `${base}?${query}` : base;
}
