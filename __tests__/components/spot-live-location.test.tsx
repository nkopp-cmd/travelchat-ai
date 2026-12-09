import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocate, LAST_POSITION_KEY } from "@/components/spots/use-locate";
import { accuracyRingPx, distanceMeters, MAX_ACCURACY_M } from "@/lib/spots/near";
import { spotDistance } from "@/components/spots/spots-map";
import { PinCard, type PinSpot } from "@/components/spots/spot-pin-map";
import type { Spot } from "@/types";

vi.mock("maplibre-gl", () => ({}));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));

// shared/plans/localley-spot-live-community.md item 2: live location, browser only.
const CITY_HALL = { lat: 37.566535, lng: 126.977969 };
const GWANGHWAMUN = { lat: 37.575929, lng: 126.976849 };

describe("distance and accuracy math", () => {
    it("matches the known City Hall -> Gwanghwamun distance (~1.05 km)", () => {
        const meters = distanceMeters(CITY_HALL, GWANGHWAMUN);
        expect(meters).toBeGreaterThan(1_030);
        expect(meters).toBeLessThan(1_070);
        expect(distanceMeters(CITY_HALL, CITY_HALL)).toBe(0);
        expect(distanceMeters(CITY_HALL, GWANGHWAMUN)).toBeCloseTo(distanceMeters(GWANGHWAMUN, CITY_HALL), 6);
    });

    it("is symmetric, never negative and never above half the earth for random points", () => {
        for (let i = 0; i < 500; i++) {
            const a = { lat: Math.random() * 170 - 85, lng: Math.random() * 360 - 180 };
            const b = { lat: Math.random() * 170 - 85, lng: Math.random() * 360 - 180 };
            const d = distanceMeters(a, b);
            expect(d).toBeGreaterThanOrEqual(0);
            expect(d).toBeLessThanOrEqual(Math.PI * 6_371_000 + 1);
            expect(Math.abs(d - distanceMeters(b, a))).toBeLessThan(1e-6);
        }
    });

    it("sizes the ring in real metres and doubles it per zoom level", () => {
        const at16 = accuracyRingPx(50, 37.5, 16);
        expect(at16).toBeGreaterThan(28);
        expect(accuracyRingPx(50, 37.5, 17)).toBeCloseTo(at16 * 2, -1);
        // Hidden when it would sit behind the dot, when the fix is useless, or when there is no accuracy.
        expect(accuracyRingPx(5, 37.5, 12)).toBe(0);
        expect(accuracyRingPx(MAX_ACCURACY_M + 1, 37.5, 16)).toBe(0);
        expect(accuracyRingPx(0, 37.5, 16)).toBe(0);
        expect(accuracyRingPx(Number.NaN, 37.5, 16)).toBe(0);
        expect(accuracyRingPx(1_500, 37.5, 22)).toBe(1_200);
    });
});

describe("spotDistance", () => {
    const spot = (lat: number, lng: number, distanceM?: number) =>
        ({ id: "s", name: "S", location: { lat, lng, address: "Seoul" }, distanceM }) as unknown as Spot & { distanceM?: number };

    it("uses the position in this browser, then the server distance, then nothing", () => {
        expect(spotDistance(spot(GWANGHWAMUN.lat, GWANGHWAMUN.lng, 40), CITY_HALL)).toBe("1.0 km");
        expect(spotDistance(spot(GWANGHWAMUN.lat, GWANGHWAMUN.lng, 40), null)).toBe("40 m");
        expect(spotDistance(spot(GWANGHWAMUN.lat, GWANGHWAMUN.lng), null)).toBeNull();
        // 0,0 is a missing coordinate, not a spot in the Gulf of Guinea.
        expect(spotDistance(spot(0, 0), CITY_HALL)).toBeNull();
    });
});

describe("PinCard", () => {
    afterEach(cleanup);
    const pin: PinSpot = { id: "p1", name: "Gwanghwamun", category: "Culture", photos: [],
        location: { ...GWANGHWAMUN, address: "161 Sajik-ro, Jongno-gu, Seoul" } };

    it("shows the distance and a Directions link to the device map app", () => {
        render(<PinCard spot={pin} point={{ x: 100, y: 300 }} titleId="t" onClose={() => undefined} user={CITY_HALL} />);
        expect(screen.getByTestId("pin-card-distance").textContent).toBe("· 1.0 km away");
        const link = screen.getByTestId("pin-card-directions");
        expect(link.getAttribute("href")).toMatch(/^https:\/\/map\.kakao\.com\/link\/to\//);
        expect(link.getAttribute("target")).toBe("_blank");
        // The link carries the spot, never the user's position.
        expect(link.getAttribute("href")).not.toContain(String(CITY_HALL.lat));
    });

    it("has Directions but no distance without a position (works without location and login)", () => {
        render(<PinCard spot={pin} point={{ x: 100, y: 300 }} titleId="t" onClose={() => undefined} />);
        expect(screen.queryByTestId("pin-card-distance")).toBeNull();
        expect(screen.getByTestId("pin-card-directions")).toBeTruthy();
    });
});

describe("useLocate: the live position stays in the browser", () => {
    let watch: ((position: GeolocationPosition) => void) | null = null;
    const clearWatch = vi.fn();
    const fix = (lat: number, lng: number, accuracy: number) =>
        ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() }) as unknown as GeolocationPosition;

    beforeEach(() => {
        watch = null;
        clearWatch.mockReset();
        sessionStorage.clear();
        Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
            getCurrentPosition: (ok: PositionCallback) => setTimeout(() => ok(fix(CITY_HALL.lat, CITY_HALL.lng, 30)), 0),
            watchPosition: (ok: PositionCallback) => { watch = ok; return 7; },
            clearWatch,
        } });
        vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "ok", spots: [] }))));
    });
    afterEach(() => { vi.unstubAllGlobals(); cleanup(); });

    it("asks nothing before the tap, then follows the walk without sending or storing it", async () => {
        const { result, unmount } = renderHook(() => useLocate());
        expect(result.current.live).toBeNull();
        expect(watch).toBeNull();

        act(() => result.current.locate());
        await waitFor(() => expect(result.current.status).toBe("empty"));
        expect(result.current.live).toEqual({ ...CITY_HALL, accuracy: 30 });
        expect(watch).not.toBeNull();

        act(() => watch!(fix(GWANGHWAMUN.lat, GWANGHWAMUN.lng, 12)));
        expect(result.current.live).toEqual({ ...GWANGHWAMUN, accuracy: 12 });

        // One request, rounded (~110 m); the exact or live position is never in it or in storage.
        const calls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
        expect(calls).toEqual(["/api/spots/near?lat=37.567&lng=126.978"]);
        const stored = sessionStorage.getItem(LAST_POSITION_KEY) ?? "";
        expect(JSON.parse(stored)).toEqual({ lat: 37.567, lng: 126.978 });
        expect(stored).not.toContain("37.5665");
        expect(stored).not.toContain(String(GWANGHWAMUN.lat));
        expect(localStorage.length).toBe(0);

        unmount();
        expect(clearWatch).toHaveBeenCalledWith(7);
    });
});
