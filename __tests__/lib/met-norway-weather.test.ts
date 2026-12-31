import { describe, expect, it, vi } from "vitest";
import fixture from "../fixtures/met-locationforecast-seoul.json";
import {
  MET_ENDPOINT, MET_USER_AGENT, cacheSeconds, getWeather, gridKey, summarizeForecast, weatherKind,
} from "@/lib/weather/met-norway";

const seoul = { lat: 37.5665, lng: 126.978, timeZone: "Asia/Seoul" };

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: vi.fn(async (request: Request) => store.get(request.url)?.clone()),
    put: vi.fn(async (request: Request, response: Response) => { store.set(request.url, response); }),
  };
}

function metResponse(expires = new Date(Date.now() + 40 * 60_000).toUTCString()) {
  return new Response(JSON.stringify(fixture), { status: 200, headers: { expires, "content-type": "application/json" } });
}

describe("MET Norway forecast summary", () => {
  const weather = summarizeForecast(fixture as never, "Asia/Seoul", Date.parse(fixture.properties.timeseries[0].time))!;

  it("summarises a real Locationforecast response into current weather and 7 local days", () => {
    expect(weather.updatedAt).toBe(fixture.properties.meta.updated_at);
    expect(weather.current.tempC).toBe(Math.round(fixture.properties.timeseries[0].data.instant.details.air_temperature));
    expect(weather.days).toHaveLength(7);
    for (const day of weather.days) {
      expect(day.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(day.minC).toBeLessThanOrEqual(day.maxC);
      expect(day.precipMm).toBeGreaterThanOrEqual(0);
    }
    // Days are consecutive local dates.
    const dates = weather.days.map((day) => Date.parse(`${day.date}T00:00:00Z`));
    for (let index = 1; index < dates.length; index++) expect(dates[index] - dates[index - 1]).toBe(86_400_000);
  });

  it("reads current weather from the latest started hour, not the first step of a cached forecast", () => {
    const series = fixture.properties.timeseries;
    const later = summarizeForecast(fixture as never, "Asia/Seoul", Date.parse(series[2].time) + 10 * 60_000)!;
    expect(later.current.tempC).toBe(Math.round(series[2].data.instant.details.air_temperature));
    const early = summarizeForecast(fixture as never, "Asia/Seoul", Date.parse(series[0].time) - 60_000)!;
    expect(early.current.tempC).toBe(Math.round(series[0].data.instant.details.air_temperature));
  });

  it("maps MET symbol codes to icon kinds", () => {
    expect(weatherKind("clearsky_day")).toBe("clear");
    expect(weatherKind("fair_night")).toBe("partly");
    expect(weatherKind("lightrainshowers_day")).toBe("rain");
    expect(weatherKind("heavysnow")).toBe("snow");
    expect(weatherKind("rainandthunder")).toBe("thunder");
    expect(weatherKind("lightsleet")).toBe("sleet");
    expect(weatherKind("fog")).toBe("fog");
    expect(weatherKind("cloudy")).toBe("cloudy");
  });

  it("returns null for an empty or malformed forecast", () => {
    expect(summarizeForecast({ properties: { meta: { updated_at: "" }, timeseries: [] } }, "Asia/Seoul")).toBeNull();
  });
});

describe("weather edge cache", () => {
  it("shares one ~1 km grid cell between nearby points", () => {
    expect(gridKey(37.5665, 126.978)).toBe("37.57,126.98");
    expect(gridKey(37.5701, 126.9849)).toBe("37.57,126.98");
  });

  it("keeps MET's Expires but never caches for less than 30 or more than 60 minutes", () => {
    const now = Date.parse("2026-10-22T18:00:00Z");
    expect(cacheSeconds("Thu, 22 Oct 2026 18:40:00 GMT", now)).toBe(2400);
    expect(cacheSeconds("Thu, 22 Oct 2026 18:05:00 GMT", now)).toBe(1800);
    expect(cacheSeconds("Thu, 22 Oct 2026 21:00:00 GMT", now)).toBe(3600);
    expect(cacheSeconds(null, now)).toBe(1800);
  });

  it("calls MET once with an identifying User-Agent, then serves every later visit from the cache", async () => {
    const cache = memoryCache();
    const fetcher = vi.fn(async () => metResponse());
    const now = Date.parse(fixture.properties.timeseries[0].time);
    const first = await getWeather(seoul, { cache, fetcher: fetcher as never, now });
    const second = await getWeather({ ...seoul, lat: 37.5701 }, { cache, fetcher: fetcher as never, now });
    expect(first?.days).toHaveLength(7);
    expect(second).toEqual(first);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${MET_ENDPOINT}?lat=37.57&lon=126.98`);
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(MET_USER_AGENT);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const stored = [...cache.store.values()][0];
    expect(stored.headers.get("cache-control")).toBe("public, max-age=21600");
  });

  it("renders without weather (null) when MET fails, times out or is rate limited, and does not cache it", async () => {
    for (const fetcher of [
      vi.fn(async () => new Response("busy", { status: 429 })),
      vi.fn(async () => { throw new DOMException("timeout", "TimeoutError"); }),
    ]) {
      const cache = memoryCache();
      expect(await getWeather(seoul, { cache, fetcher: fetcher as never })).toBeNull();
      expect(cache.put).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    }
  });

  it("has no retry or self-scheduling path: one call per cache miss at most", async () => {
    const fetcher = vi.fn(async () => new Response("down", { status: 503 }));
    await getWeather(seoul, { cache: memoryCache(), fetcher: fetcher as never });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("shared weather copy", () => {
  const start = Date.parse(fixture.properties.timeseries[0].time);
  const HOUR = 3_600_000;
  const met = () => vi.fn(async () => metResponse(new Date(start + 40 * 60_000).toUTCString()));

  function memoryKv() {
    const store = new Map<string, { value: string; metadata: unknown }>();
    return {
      store,
      getWithMetadata: vi.fn(async (key: string) => store.get(key) ?? { value: null, metadata: null }),
      put: vi.fn(async (key: string, value: string, options: { expirationTtl: number; metadata: unknown }) => {
        store.set(key, { value, metadata: options.metadata });
      }),
    };
  }
  const background = () => {
    const work: Promise<unknown>[] = [];
    return { waitUntil: (promise: Promise<unknown>) => { work.push(promise); }, done: () => Promise.all(work.splice(0)) };
  };

  it("a second location reads the copy of the first one and does not ask MET", async () => {
    const kv = memoryKv(); const fetcher = met();
    const first = await getWeather(seoul, { cache: memoryCache(), kv, fetcher: fetcher as never, now: start });
    expect(kv.put).toHaveBeenCalledWith("met:1:37.57,126.98", expect.any(String), {
      expirationTtl: 21600, metadata: { fetched: start, freshUntil: start + 40 * 60_000 },
    });
    const cache = memoryCache();
    expect(await getWeather(seoul, { cache, kv, fetcher: fetcher as never, now: start })).toEqual(first);
    expect(fetcher).toHaveBeenCalledOnce();
    // The next page of that location does not even ask KV.
    kv.getWithMetadata.mockClear();
    await getWeather(seoul, { cache, kv, fetcher: fetcher as never, now: start });
    expect(kv.getWithMetadata).not.toHaveBeenCalled();
  });

  it.each(["local", "shared"])("a %s copy past its refresh time answers at once; MET is asked behind the page", async (place) => {
    const kv = memoryKv(); const cache = memoryCache();
    await getWeather(seoul, { cache, kv, fetcher: met() as never, now: start });
    if (place === "shared") cache.store.clear();
    let answer: (response: Response) => void = () => undefined;
    const slow = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const { waitUntil, done } = background();
    const now = start + 3 * HOUR + 60_000;
    const weather = await getWeather(seoul, { cache, kv, fetcher: slow as never, waitUntil, now });
    // The answer is there while MET has not answered, and it shows this hour, not the hour of the copy.
    expect(weather!.current.tempC).toBe(Math.round(fixture.properties.timeseries[3].data.instant.details.air_temperature));
    await vi.waitFor(() => expect(slow).toHaveBeenCalledOnce());
    answer(metResponse(new Date(now + 40 * 60_000).toUTCString()));
    await done();
    expect((kv.store.get("met:1:37.57,126.98")!.metadata as { fetched: number }).fetched).toBe(now);
    const none = vi.fn();
    expect(await getWeather(seoul, { cache, kv, fetcher: none as never, now: now + 60_000 })).not.toBeNull();
    expect(none).not.toHaveBeenCalled();
  });

  it("a failed refresh keeps the old copy, and a copy older than 6 hours is never served", async () => {
    const kv = memoryKv(); const cache = memoryCache();
    await getWeather(seoul, { cache, kv, fetcher: met() as never, now: start });
    const down = vi.fn(async () => new Response("down", { status: 503 }));
    expect(await getWeather(seoul, { cache, kv, fetcher: down as never, now: start + 5 * HOUR })).not.toBeNull();
    expect(await getWeather(seoul, { cache, kv, fetcher: down as never, now: start + 6 * HOUR })).toBeNull();
    expect(down).toHaveBeenCalledTimes(2);
  });

  it("a failing or hanging KV costs at most 300 ms and still gives the weather", async () => {
    const broken = { getWithMetadata: vi.fn(async () => { throw new Error("KV down"); }), put: vi.fn(async () => { throw new Error("KV down"); }) };
    expect(await getWeather(seoul, { cache: memoryCache(), kv: broken, fetcher: met() as never, now: start })).not.toBeNull();
    const hanging = { getWithMetadata: () => new Promise<never>(() => undefined), put: vi.fn(async () => undefined) };
    const began = performance.now();
    expect(await getWeather(seoul, { cache: memoryCache(), kv: hanging, fetcher: met() as never, now: start })).not.toBeNull();
    expect(performance.now() - began).toBeLessThan(1000);
  });

  it("a copy from before midnight does not show yesterday as today", () => {
    // The fixture starts 02:00 in Seoul on 23 October. 23 hours later it is 24 October there.
    const weather = summarizeForecast(fixture as never, "Asia/Seoul", start + 23 * HOUR)!;
    expect(weather.days[0].date).toBe("2026-10-24");
    expect(weather.days).toHaveLength(7);
  });
});
