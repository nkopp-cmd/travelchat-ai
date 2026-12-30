import type { ImgHTMLAttributes } from "react";
import type { PhotoGalleryResponse } from "@/lib/spots/photo-contract";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePlacePhoto } from "@/hooks/use-place-photo";
import { ItineraryActivityCard } from "@/components/activities/itinerary-activity-card";

vi.mock("next/image", () => ({ default: ({ src, alt, onLoad, onError, unoptimized }: ImgHTMLAttributes<HTMLImageElement> & { unoptimized?: boolean }) =>
 // eslint-disable-next-line @next/next/no-img-element
 <img src={src} alt={alt} onLoad={onLoad} onError={onError} data-unoptimized={String(Boolean(unoptimized))} /> }));
const galleryMock = vi.hoisted(() => ({ use: vi.fn(), result: { ref: { current: null }, data: { status: "available", photos: [{ id: "fresh", url: "/api/places/photo?name=places/owned/photos/fresh", sourceLabel: "Google listing photo", attributions: [{ displayName: "Owned author" }] }] } as PhotoGalleryResponse | null, loading: false } }));
vi.mock("@/components/spots/venue-photo-provider", () => ({ useVenuePhotos: (...args: unknown[]) => { galleryMock.use(...args); return galleryMock.result; } }));
const placePhotoMock = vi.hoisted(() => ({
  result: {
    photoUrl: null,
    rating: null,
    totalRatings: null,
    phone: null,
    placeId: "ChIJ-ladrio",
    formattedAddress:
      "1-chome-3-3 Kanda Jinbocho, Chiyoda City, Tokyo 101-0051, Japan",
    lat: 35.695,
    lng: 139.758,
    isLoading: false,
  },
}));

vi.mock("@/hooks/use-place-photo", () => ({
  usePlacePhoto: vi.fn(() => placePhotoMock.result),
}));

vi.mock("@/components/ui/city-image", () => ({
  CityImageAvatar: ({ city, className }: { city: string; className?: string }) => (
    <span className={className} data-testid="city-image">
      {city}
    </span>
  ),
}));

describe("ItineraryActivityCard", () => {
  it("shows the real place photo before a stored AI picture, and the AI picture when there is no photo", () => {
    const before = placePhotoMock.result;
    const ai = "/media/activity/abc123.png";
    placePhotoMock.result = { ...before, photoUrl: "/api/places/photo?name=places/real/photos/1" as unknown as null };
    const { unmount } = render(<ItineraryActivityCard activity={{ name: "Gyeongbokgung", image: ai }} city="Seoul" />);
    expect(screen.getByRole("img", { name: "Gyeongbokgung" }).getAttribute("src")).toContain("places/real");
    expect(vi.mocked(usePlacePhoto)).toHaveBeenLastCalledWith("Gyeongbokgung", "Seoul", expect.objectContaining({ existingImage: undefined }));
    unmount();
    placePhotoMock.result = before;
    render(<ItineraryActivityCard activity={{ name: "Gyeongbokgung", image: ai, aiGenerated: true }} city="Seoul" />);
    expect(screen.getByRole("img", { name: "Gyeongbokgung" }).getAttribute("src")).toBe(ai);
  });
  it("resolves a fresh attributed image by grounded spot ID without rendering the expired URL", () => {
    const old = "/api/places/photo?name=places/owned/photos/expired";
    render(<ItineraryActivityCard activity={{ name: "Owned venue", spotId: "550e8400-e29b-41d4-a716-446655440000", image: old }} city="Seoul" />);
    expect(galleryMock.use).toHaveBeenCalledWith("550e8400-e29b-41d4-a716-446655440000", false, [], true);
    const image = screen.getByRole("img", { name: "Owned venue" });
    expect(image.getAttribute("src")).toContain("fresh"); expect(image.getAttribute("src")).not.toContain("expired");
    expect(screen.queryByText("Owned author")).toBeNull(); // no caption on small photos (Nils 2026-11-16)
  });
  it("does not request legacy expired images without a grounded identity", () => {
    galleryMock.result = { ...galleryMock.result, data: null };
    render(<ItineraryActivityCard activity={{ name: "Legacy venue", image: "/api/places/photo?name=places/other/photos/expired" }} city="Seoul" />);
    expect(galleryMock.use).toHaveBeenCalledWith("", false, [], false);
    expect(screen.getByTestId("photo-placeholder").dataset.state).toBe("unavailable"); expect(screen.queryByRole("img", { name: "Legacy venue" })).toBeNull();
  });
  it("loads our own stop photo directly as the small copy, not through the image optimizer", () => {
    const own = `/media/spot/550e8400-e29b-41d4-a716-446655440000/${"a".repeat(64)}`;
    render(<ItineraryActivityCard activity={{ name: "Grand Palace", image: `${own}.webp` }} city="Bangkok" />);
    const image = screen.getByRole("img", { name: "Grand Palace" });
    expect(image.getAttribute("src")).toBe(`${own}-w480.webp`);
    expect(image.dataset.unoptimized).toBe("true");
  });
  it("keeps the optimizer for other stored photos", () => {
    render(<ItineraryActivityCard activity={{ name: "Old photo", image: "https://images.pexels.com/photos/1/a.jpeg" }} city="Bangkok" />);
    const image = screen.getByRole("img", { name: "Old photo" });
    expect(image.getAttribute("src")).toBe("https://images.pexels.com/photos/1/a.jpeg");
    expect(image.dataset.unoptimized).toBe("false");
  });
  it("shows a matched exact address when the stored itinerary address is area-level", () => {
    render(
      <ItineraryActivityCard
        activity={{
          name: "LADRIO",
          address: "Kanda Jinbocho, Tokyo",
          description: "A tiny kissaten stop.",
        }}
        city="Tokyo"
        userTier="pro"
      />,
    );

    expect(
      screen.getByText(
        "1-chome-3-3 Kanda Jinbocho, Chiyoda City, Tokyo 101-0051, Japan",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Kanda Jinbocho, Tokyo")).toBeNull();
    expect(screen.queryByText(/\bpin\b|place data|street address|check the place/i)).toBeNull();
    expect(screen.getByText("Open map")).toBeTruthy();
  });

  it("asks to check the place when no matched place is available", () => {
    placePhotoMock.result = {
      photoUrl: null,
      rating: null,
      totalRatings: null,
      phone: null,
      placeId: null,
      formattedAddress: null,
      lat: null,
      lng: null,
      isLoading: false,
    };

    render(
      <ItineraryActivityCard
        activity={{
          name: "Ikseon teahouse",
          address: "Ikseon-dong, Jongno-gu, Seoul",
          description: "Order seasonal tea.",
        }}
        city="Seoul"
        userTier="pro"
      />,
    );

    expect(screen.getByText("Check the place")).toBeTruthy();
    expect(screen.getByText("We know the area only. Check the place on the map before you go.")).toBeTruthy();
    expect(screen.getByText("Check on map")).toBeTruthy();
  });

  it("shows plain text without source links and keeps the time off the photo", () => {
    render(<ItineraryActivityCard city="Hong Kong" activity={{
      name: "Peak Tram", time: "02:00 PM", image: "/media/spot/a/b.webp", address: "33 Garden Road, Central, Hong Kong",
      description: "Ride up from [Central](https://example.com/c) on a clear day. [Hong Kong Tourism Board](https://www.discoverhongkong.com/eng/peak.html)",
    }} />);
    expect(screen.getByText("Ride up from Central on a clear day.")).toBeTruthy();
    expect(screen.getByText("02:00 PM").parentElement?.querySelector("h3")?.textContent).toBe("Peak Tram");
  });
});
