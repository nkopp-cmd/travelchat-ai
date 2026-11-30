import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HelpOpenPage from "@/app/help/[country]/open/page";

function nearbyResult(city: string) {
  return Response.json({
    status: "ok",
    spots: [{
      id: city.toLowerCase(),
      name: city + " result",
      distanceM: 120,
      google: "https://maps.google.com/",
    }],
  });
}

describe("Open nearby search selection", () => {
  beforeEach(async () => {
    document.body.innerHTML = renderToStaticMarkup(
      await HelpOpenPage({ params: Promise.resolve({ country: "korea" }) }),
    );
    const script = document.querySelector("script:not([type='application/ld+json'])");
    expect(script?.textContent).toContain("open-nearby");
    new Function(script?.textContent ?? "")();
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it("ignores results from a city selected before the current city", async () => {
    let resolveSeoul!: (result: Response) => void;
    const seoul = new Promise<Response>((resolve) => { resolveSeoul = resolve; });
    const fetcher = vi.fn().mockReturnValueOnce(seoul).mockResolvedValueOnce(nearbyResult("Busan"));
    vi.stubGlobal("fetch", fetcher);

    fireEvent.click(screen.getByRole("button", { name: "Seoul" }));
    fireEvent.click(screen.getByRole("button", { name: "Busan" }));
    await screen.findByRole("link", { name: "Busan result" });

    resolveSeoul(nearbyResult("Seoul"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByRole("status").textContent).toContain("1 spot near Busan centre");
    expect(screen.queryByRole("link", { name: "Seoul result" })).toBeNull();
  });

  it("ignores a location callback after a city is selected", async () => {
    let reportPosition!: PositionCallback;
    let reportError!: PositionErrorCallback;
    const geolocation = {
      getCurrentPosition: (success: PositionCallback, error: PositionErrorCallback) => {
        reportPosition = success;
        reportError = error;
      },
    };
    vi.stubGlobal("navigator", { geolocation });
    const fetcher = vi.fn().mockResolvedValue(nearbyResult("Busan"));
    vi.stubGlobal("fetch", fetcher);

    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    fireEvent.click(screen.getByRole("button", { name: "Busan" }));
    reportPosition({ coords: { latitude: 37.5, longitude: 127 } } as GeolocationPosition);
    reportError({} as GeolocationPositionError);

    expect(screen.getByRole("status").textContent).toContain("Busan");
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    await screen.findByRole("link", { name: "Busan result" });
  });
});
