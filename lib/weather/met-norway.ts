// Live weather from MET Norway Locationforecast 2.0 (shared/plans/localley-landing-map-weather.md
// step 3). Free for commercial use under CC BY 4.0 with attribution; MET requires an identifying
// User-Agent and asks clients to honour Expires. Open-Meteo's free tier is non-commercial: do not
// switch to it.
//
// Cost and load safety (HYBRID RULE): at most one upstream request per ~1 km grid cell, Cloudflare
// location and refresh period (30-60 min, from MET's Expires). The copy lies in the Workers Cache API
// and in KV, so all locations share it. Nothing here reschedules itself.
//
// 10WH 2026-12-31: before, 78 % of the city pages waited for MET (532 ms median), because a copy lived
// 30-60 min in ONE location. Now a copy is served for USABLE_SECONDS and refreshed behind the page. The
// forecast is hourly for days ahead and "now" is read by the clock, so an older copy still shows this hour.

export const MET_ENDPOINT = "https://api.met.no/weatherapi/locationforecast/2.0/compact";
export const MET_USER_AGENT = "Localley/1.0 (+https://localley.io; hello@localley.io)";
export const MET_ATTRIBUTION_URL = "https://api.met.no/doc/License";
const CACHE_ORIGIN = "https://weather-cache.localley.invalid";
const MIN_TTL_SECONDS = 30 * 60;
const MAX_TTL_SECONDS = 60 * 60;
const USABLE_SECONDS = 6 * 60 * 60;
const UPSTREAM_TIMEOUT_MS = 1500;
const KV_TIMEOUT_MS = 300;
const FORECAST_DAYS = 7;

export type WeatherKind = "clear" | "partly" | "cloudy" | "fog" | "rain" | "sleet" | "snow" | "thunder";

export interface WeatherDay {
    /** Local calendar date, YYYY-MM-DD. */
    date: string;
    minC: number;
    maxC: number;
    kind: WeatherKind;
    /** Summed precipitation forecast for the local day. */
    precipMm: number;
}

export interface CityWeather {
    updatedAt: string;
    current: { tempC: number; kind: WeatherKind; isNight: boolean };
    days: WeatherDay[];
}

interface MetEntry {
    time: string;
    data: {
        instant: { details: { air_temperature?: number } };
        next_1_hours?: { summary: { symbol_code: string }; details?: { precipitation_amount?: number } };
        next_6_hours?: { summary: { symbol_code: string }; details?: { precipitation_amount?: number } };
        next_12_hours?: { summary: { symbol_code: string } };
    };
}

interface MetForecast {
    properties: { meta: { updated_at: string }; timeseries: MetEntry[] };
}

/** MET symbol codes ("lightrainshowers_day", "partlycloudy_night") -> one of our icon kinds. */
export function weatherKind(symbol: string): WeatherKind {
    const code = symbol.replace(/_(day|night|polartwilight)$/, "");
    if (code.includes("thunder")) return "thunder";
    if (code.includes("sleet")) return "sleet";
    if (code.includes("snow")) return "snow";
    if (code.includes("rain")) return "rain";
    if (code === "fog") return "fog";
    if (code === "cloudy") return "cloudy";
    if (code === "partlycloudy" || code === "fair") return "partly";
    return "clear";
}

// Daily icon: the wettest or most severe condition of the daytime hours wins.
const SEVERITY: WeatherKind[] = ["clear", "partly", "cloudy", "fog", "rain", "sleet", "snow", "thunder"];

function localDate(iso: string, timeZone: string): { date: string; hour: number } {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(iso));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

export function summarizeForecast(forecast: MetForecast, timeZone: string, now = Date.now()): CityWeather | null {
    const series = forecast.properties?.timeseries ?? [];
    // A cached forecast can be up to an hour old: "now" is the latest step that has started.
    const first = series.findLast((entry) => Date.parse(entry.time) <= now) ?? series[0];
    const firstTemp = first?.data.instant.details.air_temperature;
    if (!first || typeof firstTemp !== "number") return null;
    const firstSymbol = first.data.next_1_hours?.summary.symbol_code ?? first.data.next_6_hours?.summary.symbol_code ?? "cloudy";

    const today = localDate(new Date(now).toISOString(), timeZone).date;
    const days = new Map<string, { temps: number[]; kinds: WeatherKind[]; precip: number }>();
    for (const entry of series) {
        const { date, hour } = localDate(entry.time, timeZone);
        if (date < today) continue; // a copy from before midnight: yesterday is not "Today"
        const day = days.get(date) ?? { temps: [], kinds: [], precip: 0 };
        const temp = entry.data.instant.details.air_temperature;
        if (typeof temp === "number") day.temps.push(temp);
        // Hourly steps carry next_1_hours; the later six-hourly steps carry next_6_hours only.
        const period = entry.data.next_1_hours ?? entry.data.next_6_hours;
        if (period) {
            day.precip += period.details?.precipitation_amount ?? 0;
            if (hour >= 8 && hour <= 20) day.kinds.push(weatherKind(period.summary.symbol_code));
        }
        days.set(date, day);
    }

    const summary: WeatherDay[] = [];
    for (const [date, day] of days) {
        if (day.temps.length < 2 || day.kinds.length === 0) continue;
        summary.push({
            date,
            minC: Math.round(Math.min(...day.temps)),
            maxC: Math.round(Math.max(...day.temps)),
            kind: day.kinds.reduce((worst, kind) => (SEVERITY.indexOf(kind) > SEVERITY.indexOf(worst) ? kind : worst)),
            precipMm: Math.round(day.precip * 10) / 10,
        });
        if (summary.length === FORECAST_DAYS) break;
    }

    return {
        updatedAt: forecast.properties.meta.updated_at,
        current: { tempC: Math.round(firstTemp), kind: weatherKind(firstSymbol), isNight: /_night$/.test(firstSymbol) },
        days: summary,
    };
}

/** ~1 km cell: MET asks for at most 4 decimals; 2 decimals lets nearby requests share one entry. */
export function gridKey(lat: number, lng: number): string {
    return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

/** Cache lifetime from MET's Expires, kept between 30 and 60 minutes. */
export function cacheSeconds(expires: string | null, now = Date.now()): number {
    const until = expires ? Date.parse(expires) : Number.NaN;
    const seconds = Number.isFinite(until) ? Math.round((until - now) / 1000) : MIN_TTL_SECONDS;
    return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, seconds));
}

interface WeatherCache {
    match(request: Request): Promise<Response | undefined>;
    put(request: Request, response: Response): Promise<void>;
}

/** The part of KV this file needs. Keys: `met:1:<cell>`. */
export interface WeatherKv {
    getWithMetadata(key: string, type: "text"): Promise<{ value: string | null; metadata: unknown }>;
    put(key: string, value: string, options: { expirationTtl: number; metadata: Copy["at"] }): Promise<void>;
}

/** One MET answer. `fetched` and `freshUntil` are epoch ms. */
interface Copy { body: string; at: { fetched: number; freshUntil: number } }

interface WeatherDeps {
    cache?: WeatherCache;
    kv?: WeatherKv | null;
    fetcher?: typeof fetch;
    waitUntil?: (promise: Promise<unknown>) => void;
    now?: number;
}

function defaultCache(): WeatherCache | undefined {
    const store = (globalThis as { caches?: { default?: WeatherCache } }).caches;
    return store?.default;
}

type CloudflareContext = { env?: { SHARED_PAGE_COPIES?: WeatherKv }; ctx?: { waitUntil?: (promise: Promise<unknown>) => void } };
const cloudflare = () => (globalThis as Record<symbol, CloudflareContext | undefined>)[Symbol.for("__cloudflare-context__")];

const isCopyTime = (at: unknown): at is Copy["at"] => typeof (at as Copy["at"] | null)?.fetched === "number"
    && typeof (at as Copy["at"]).freshUntil === "number";
const usable = (copy: Copy | null, now: number): copy is Copy => !!copy && now - copy.at.fetched < USABLE_SECONDS * 1000;

async function readLocal(cache: WeatherCache | undefined, key: Request): Promise<Copy | null> {
    const hit = await cache?.match(key).catch(() => undefined);
    if (!hit) return null;
    const at = { fetched: Number(hit.headers.get("x-fetched") ?? NaN), freshUntil: Number(hit.headers.get("x-fresh-until")) };
    return at.fetched > 0 ? { body: await hit.text(), at } : null;
}

async function writeLocal(cache: WeatherCache | undefined, key: Request, copy: Copy, now: number): Promise<void> {
    const seconds = Math.floor(USABLE_SECONDS - (now - copy.at.fetched) / 1000);
    if (seconds > 0) await cache?.put(key, new Response(copy.body, {
        headers: {
            "content-type": "application/json", "cache-control": `public, max-age=${seconds}`,
            "x-fetched": String(copy.at.fetched), "x-fresh-until": String(copy.at.freshUntil),
        },
    }));
}

/** The copy of any location. A slow or failing KV is a miss. */
async function readShared(kv: WeatherKv | null | undefined, cell: string): Promise<Copy | null> {
    if (!kv) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), KV_TIMEOUT_MS); });
        const entry = await Promise.race([kv.getWithMetadata(`met:1:${cell}`, "text"), late]);
        return entry?.value && isCopyTime(entry.metadata) ? { body: entry.value, at: entry.metadata } : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function askMet(cell: string, fetcher: typeof fetch, now: number): Promise<Copy | null> {
    const [lat, lng] = cell.split(",");
    const response = await fetcher(`${MET_ENDPOINT}?lat=${lat}&lon=${lng}`, {
        headers: { "User-Agent": MET_USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = await response.text();
    return { body, at: { fetched: now, freshUntil: now + cacheSeconds(response.headers.get("expires"), now) * 1000 } };
}

/**
 * Forecast for a point: from the copy of this location, then the shared copy, then one MET request. A copy
 * past its refresh time is served at once and renewed behind the page. Returns null when there is no copy
 * and MET is slow or failing: the page renders without weather instead of waiting.
 */
export async function getWeather(
    point: { lat: number; lng: number; timeZone: string },
    deps: WeatherDeps = {},
): Promise<CityWeather | null> {
    const now = deps.now ?? Date.now();
    const cache = deps.cache ?? defaultCache();
    const kv = deps.kv === undefined ? cloudflare()?.env?.SHARED_PAGE_COPIES : deps.kv;
    const ctx = cloudflare()?.ctx;
    const waitUntil = deps.waitUntil ?? (ctx?.waitUntil ? (promise: Promise<unknown>) => ctx.waitUntil!(promise) : undefined);
    const cell = gridKey(point.lat, point.lng);
    const key = new Request(`${CACHE_ORIGIN}/v2/${cell}`);
    const read = (copy: Copy) => summarizeForecast(JSON.parse(copy.body), point.timeZone, now);
    const later = async (work: Promise<unknown>) => {
        const quiet = work.catch(() => undefined);
        if (waitUntil) waitUntil(quiet);
        else await quiet;
    };
    const renew = async (): Promise<{ weather: CityWeather; store: () => Promise<unknown> } | null> => {
        const copy = await askMet(cell, deps.fetcher ?? fetch, now);
        const weather = copy && read(copy);
        // Only an answer that we can read is kept.
        return copy && weather ? {
            weather, store: () => Promise.allSettled([
                writeLocal(cache, key, copy, now),
                kv?.put(`met:1:${cell}`, copy.body, { expirationTtl: USABLE_SECONDS, metadata: copy.at }),
            ]),
        } : null;
    };
    try {
        const local = await readLocal(cache, key);
        if (usable(local, now)) {
            const weather = read(local);
            if (now >= local.at.freshUntil) await later((async () => {
                const shared = await readShared(kv, cell);
                if (shared && now < shared.at.freshUntil) await writeLocal(cache, key, shared, now);
                else await (await renew())?.store();
            })());
            return weather;
        }
        const shared = await readShared(kv, cell);
        if (usable(shared, now)) {
            const weather = read(shared);
            await later(now < shared.at.freshUntil ? writeLocal(cache, key, shared, now) : renew().then((fresh) => fresh?.store()));
            return weather;
        }
        const fresh = await renew();
        if (fresh) await later(fresh.store());
        return fresh?.weather ?? null;
    } catch {
        return null;
    }
}
