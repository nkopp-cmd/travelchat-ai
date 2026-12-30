// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ reserve: vi.fn(), key: vi.fn(), fetch: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/places-quota", () => ({ reservePlacesCall: mocks.reserve }));
vi.mock("@/lib/place-images", () => ({ getGooglePlacesApiKey: mocks.key }));
import { hasRealPlacePhoto } from "@/lib/place-real-photo";

const found = () => Response.json({ places: [{ id: "ChIJ-1" }] });
beforeEach(() => {
  mocks.reserve.mockReset().mockResolvedValue(true);
  mocks.key.mockReset().mockReturnValue("test-key");
  mocks.fetch.mockReset();
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("hasRealPlacePhoto", () => {
  it("says yes for a place with a photo, with the two cheap field masks inside the caps", async () => {
    mocks.fetch.mockResolvedValueOnce(found()).mockResolvedValueOnce(Response.json({ id: "ChIJ-1", photos: [{ name: "places/ChIJ-1/photos/a" }] }));
    expect(await hasRealPlacePhoto("Gyeongbokgung", "Seoul")).toBe("yes");
    expect(mocks.reserve.mock.calls).toEqual([["search"], ["details"]]);
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).textQuery).toBe("Gyeongbokgung, Seoul");
    expect(mocks.fetch.mock.calls.map(([, init]) => init.headers["X-Goog-FieldMask"])).toEqual(["places.id", "id,photos"]);
  });
  it("says no for an unknown place, a place without photos and a missing key", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({}));
    expect(await hasRealPlacePhoto("Nowhere", "Seoul")).toBe("no");
    mocks.fetch.mockResolvedValueOnce(found()).mockResolvedValueOnce(Response.json({ id: "ChIJ-1" }));
    expect(await hasRealPlacePhoto("Plain", "Seoul")).toBe("no");
    mocks.key.mockReturnValue(undefined);
    expect(await hasRealPlacePhoto("Any", "Seoul")).toBe("no");
  });
  it("says unknown when the cap is reached or a call fails, and makes no call past the cap", async () => {
    mocks.reserve.mockResolvedValueOnce(false);
    expect(await hasRealPlacePhoto("A", "Seoul")).toBe("unknown");
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.fetch.mockResolvedValueOnce(new Response("", { status: 500 }));
    expect(await hasRealPlacePhoto("A", "Seoul")).toBe("unknown");
    mocks.fetch.mockRejectedValueOnce(new Error("timeout"));
    expect(await hasRealPlacePhoto("A", "Seoul")).toBe("unknown");
  });
});
