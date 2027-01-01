import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import SpotsMap, { nextSnap, sheetInset } from "@/components/spots/spots-map";
import { SpotsExplorer } from "@/components/spots/spots-explorer";
import { encodePinIndex } from "@/lib/spots/pin-index";
import type { Spot } from "@/types";

const state = vi.hoisted(() => ({ query: "", push: vi.fn(), replace: vi.fn(), map: vi.fn() }));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: state.push, replace: state.replace }),
    usePathname: () => "/spots",
    useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock("next/dynamic", async () => {
    const { lazy, Suspense } = await import("react");
    return { default: (loader: Parameters<typeof lazy>[0]) => {
        const Component = lazy(loader);
        return function Dynamic(props: Record<string, unknown>) {
            return <Suspense fallback={<p>Loading</p>}><Component {...props} /></Suspense>;
        };
    } };
});
// The real pin layer needs Leaflet and ResizeObserver; this stub keeps the pin -> card contract.
vi.mock("@/components/spots/spot-pin-map", () => ({
    default: (props: { spots: Spot[]; selectedId?: string | null; onSelect?: (id: string | null) => void }) => {
        state.map(props);
        return <div data-testid="map">{props.spots.map((pin, index) => (
            <button key={pin.id} onClick={() => props.onSelect?.(pin.id)}>Marker {index + 1}</button>
        ))}</div>;
    },
}));
const plotted = () => (state.map.mock.lastCall?.[0] as { spots: Spot[] }).spots
    .map((pin) => ({ lat: pin.location.lat, lng: pin.location.lng }));
vi.mock("@/components/spots/spot-card", () => ({
    SpotCard: ({ spot, priority }: { spot: Spot; priority?: boolean }) =>
        <article data-testid="spot-card" data-priority={priority ? "" : undefined}><a href={`/spots/${spot.id}`}>{spot.name}</a></article>,
}));
vi.mock("@/components/spots/spots-filter-bar", () => ({
    SpotsFilterBar: ({ onFilterChange, onClearFilters }: {
        onFilterChange: (key: string, value: string) => void; onClearFilters: () => void;
    }) => <><button onClick={() => onFilterChange("category", "Cafe")}>Filter cafe</button>
        <button onClick={onClearFilters}>Clear filters</button></>,
}));
vi.mock("@/components/spots/spots-pagination", () => ({
    SpotsPagination: ({ onPageChange }: { onPageChange: (page: number) => void }) =>
        <button onClick={() => onPageChange(3)}>Page 3</button>,
}));

function spot(id: string, lat = 37.57, lng = 126.98): Spot {
    return {
        id, name: `Spot ${id}`, description: "Source description", location: { lat, lng, address: "Seoul area" },
        category: "Cafe", subcategories: [], localleyScore: 4, localPercentage: 70,
        bestTime: "Morning", photos: [], tips: [], verified: false, trending: false,
    };
}
const props: ComponentProps<typeof SpotsExplorer> = {
    initialSpots: [spot("a"), spot("b", 37.58, 127)], totalCount: 48, currentPage: 2,
    pageSize: 24, hasMore: false, filterOptions: { cities: [], categories: [], scores: [] },
    currentFilters: { city: "seoul", category: null, score: null, sortBy: "score", search: "", page: 2, limit: 24 },
    cards: null,
};

beforeEach(() => {
    vi.clearAllMocks();
    state.query = "";
    window.localStorage.clear();
});

describe("bounded discovery map", () => {
    it("plots only usable coordinates and lists every spot in the sheet", async () => {
        const spots = [spot("missing", 0, 0), spot("a"), spot("invalid", NaN, 127), spot("b", 35, 139), spot("range", 91, 0)];
        render(<SpotsMap spots={spots} city="seoul" currentPage={2} />);
        await screen.findByTestId("map");
        expect(plotted()).toEqual([{ lat: 37.57, lng: 126.98 }, { lat: 35, lng: 139 }]);
        expect(screen.getByText("5 spots")).toBeTruthy();
        expect(screen.getByText("3 without coordinates are listed but not on the map")).toBeTruthy();
        expect(screen.getAllByTestId("spot-card").map((card) => card.textContent))
            .toEqual(["Spot missing", "Spot a", "Spot invalid", "Spot b", "Spot range"]);
        expect(screen.getByRole("link", { name: "Spot b" }).getAttribute("href")).toBe("/spots/b");
    });

    it("lowers the sheet to the map when a pin is chosen and marks that spot in the list", async () => {
        const { container } = render(<SpotsMap spots={[spot("a"), spot("b", 35, 139)]} currentPage={1} />);
        await screen.findByTestId("map");
        const sheet = container.querySelector("[data-snap]")!;
        // Phones open on the map: the sheet does not cover half of it at load.
        expect(sheet.getAttribute("data-snap")).toBe("map");
        fireEvent.click(screen.getByRole("button", { name: "Marker 2" }));
        expect(sheet.getAttribute("data-snap")).toBe("map");
        expect(screen.getByRole("link", { name: "Spot b" }).closest("li")?.getAttribute("aria-current")).toBe("true");
        fireEvent.click(screen.getByRole("button", { name: "Show the list" }));
        expect(sheet.getAttribute("data-snap")).toBe("list");
        fireEvent.click(screen.getByRole("button", { name: "Show the map" }));
        expect(sheet.getAttribute("data-snap")).toBe("half");
    });

    it.each(["seoul", "tokyo", undefined])("does not invent a center when no pins exist (%s)", (city) => {
        render(<SpotsMap spots={[spot("missing", 0, 0)]} city={city} currentPage={1} />);
        expect(state.map).not.toHaveBeenCalled();
        expect(screen.getByRole("status").textContent).toContain("No map pins are available");
        expect(screen.getByTestId("spot-card").textContent).toBe("Spot missing");
    });

    it("snaps a drag to the nearest position and a flick one position on", () => {
        expect(nextSnap("half", 0.1, 0)).toBe("list");
        expect(nextSnap("half", 0.55, 0)).toBe("half");
        expect(nextSnap("half", 0.9, 0)).toBe("map");
        expect(nextSnap("list", 0.2, 0.8)).toBe("half");
        expect(nextSnap("map", 0.8, -0.8)).toBe("half");
        expect(nextSnap("map", 1, 0.9)).toBe("map");
        expect(nextSnap("list", 0, -0.9)).toBe("list");
        expect(nextSnap("list", 0.9, 0.8)).toBe("map");
        expect(nextSnap("half", 0.52, 0.8)).toBe("map");
        expect(nextSnap("half", 0.48, -0.8)).toBe("list");
    });

    it("uses real coordinates outside Seoul rather than a fallback city", async () => {
        render(<SpotsMap spots={[spot("tokyo", 35.68, 139.76)]} city="tokyo" currentPage={1} />);
        await screen.findByTestId("map");
        expect(plotted()).toEqual([{ lat: 35.68, lng: 139.76 }]);
    });

    it("does not mount the map in grid/list or for unknown URL views", () => {
        const { rerender } = render(<SpotsExplorer {...props} />);
        for (const view of ["list", "invalid"]) {
            state.query = `view=${view}`;
            rerender(<SpotsExplorer {...props} />);
        }
        expect(state.map).not.toHaveBeenCalled();
        expect(screen.getByRole("button", { name: "Grid view" }).getAttribute("aria-pressed")).toBe("true");
    });

    it("preserves filters and page when switching views", async () => {
        state.query = "city=seoul&category=Food&score=4&sort=local&search=tea&page=2";
        const { rerender } = render(<SpotsExplorer {...props} />);
        fireEvent.click(screen.getByRole("button", { name: "Map view" }));
        expect(state.push).toHaveBeenLastCalledWith(`/spots?${state.query}&view=map`, { scroll: false });
        state.query += "&view=map";
        rerender(<SpotsExplorer {...props} />);
        await screen.findByTestId("map");
        fireEvent.click(screen.getByRole("button", { name: "List view" }));
        expect(state.push).toHaveBeenLastCalledWith(`/spots?${state.query.replace("view=map", "view=list")}`, { scroll: false });
    });

    it("loads shared map URLs and preserves map view through filters, pagination, and clearing", async () => {
        state.query = "city=seoul&view=map&page=2";
        render(<SpotsExplorer {...props} />);
        await screen.findByTestId("map");
        expect(screen.getByRole("button", { name: "Map view" }).getAttribute("aria-pressed")).toBe("true");
        expect(document.querySelector(".spot-nav-slot")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Filter cafe" }));
        expect(state.push).toHaveBeenLastCalledWith("/spots/city/seoul?view=map&category=Cafe", { scroll: false });
        vi.useFakeTimers();
        fireEvent.click(screen.getByRole("button", { name: "Page 3" }));
        expect(state.push).toHaveBeenLastCalledWith("/spots/city/seoul?view=map&page=3", { scroll: false });
        vi.clearAllTimers();
        vi.useRealTimers();
        fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
        expect(state.push).toHaveBeenLastCalledWith("/spots?view=map", { scroll: false });
    });

    it("drops the previous selection when the filtered page changes", async () => {
        state.query = "view=map&page=2";
        const { rerender } = render(<SpotsExplorer {...props} />);
        await screen.findByTestId("map");
        fireEvent.click(screen.getByRole("button", { name: "Marker 2" }));
        state.query = "view=map&page=3";
        rerender(<SpotsExplorer {...props} initialSpots={[spot("c")]} currentPage={3} />);
        await waitFor(() => expect(screen.getAllByTestId("spot-card").map((card) => card.textContent)).toEqual(["Spot c"]));
        expect(screen.getByRole("link", { name: "Spot c" }).closest("li")?.getAttribute("aria-current")).toBeNull();
    });

    it("shows the existing honest empty state without mounting a map", () => {
        state.query = "city=seoul&view=map";
        render(<SpotsExplorer {...props} initialSpots={[]} totalCount={0} />);
        expect(screen.getByRole("heading", { name: "No spots found" })).toBeTruthy();
        expect(state.map).not.toHaveBeenCalled();
    });

    it("shows the server cards in grid view when the map data is left out", () => {
        render(<SpotsExplorer {...props} initialSpots={[]} spotCount={2} cards={<p>server cards</p>} />);
        expect(screen.getByText("server cards")).toBeTruthy();
        expect(screen.queryByRole("heading", { name: "No spots found" })).toBeNull();
        expect(state.map).not.toHaveBeenCalled();
    });

    it("loads only the first sheet card photo with priority (map-view LCP)", async () => {
        render(<SpotsMap spots={[spot("a"), spot("b", 37.58, 127), spot("c", 37.59, 127.01)]} currentPage={1} />);
        await screen.findByTestId("map");
        const cards = screen.getAllByTestId("spot-card");
        expect(cards.map((card) => card.hasAttribute("data-priority"))).toEqual([true, false, false]);
    });
});

describe("map fit under the phone sheet", () => {
    it("measures the visible sheet at each snap position", () => {
        // 776px map section on a 390x844 phone; the sheet starts 12px below the section top and always peeks PEEK_PX (128).
        expect(sheetInset(776, "list")).toBe(764);
        expect(sheetInset(776, "half")).toBe(446);
        expect(sheetInset(776, "map")).toBe(128);
        // Under a 100px floating search bar the sheet starts 112px down; it still peeks 128px.
        expect(sheetInset(776, "list", 112)).toBe(664);
        expect(sheetInset(776, "map", 112)).toBe(128);
    });

    it("pads the first fit by the sheet, but keeps a usable box on a short map", async () => {
        vi.doUnmock("@/components/spots/spot-pin-map");
        vi.doMock("maplibre-gl", () => ({ default: {} }));
        vi.doMock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
        const { fitPadding } = await vi.importActual<typeof import("@/components/spots/spot-pin-map")>("@/components/spots/spot-pin-map");
        expect(fitPadding(776, 420)).toEqual({ top: 48, right: 48, bottom: 468, left: 48 });
        expect(fitPadding(776, 0)).toEqual({ top: 48, right: 48, bottom: 48, left: 48 });
        // 300px map with a 280px overlay: the fit box stays 120px tall.
        expect(fitPadding(300, 280)).toEqual({ top: 48, right: 48, bottom: 132, left: 48 });
        // Pins stay out from under the floating search pill + chips (100px), capped at a third of the map.
        expect(fitPadding(776, 0, 100)).toEqual({ top: 148, right: 48, bottom: 48, left: 48 });
        expect(fitPadding(300, 0, 200)).toEqual({ top: 148, right: 48, bottom: 48, left: 48 });
    });

    it("remembers the map view and reopens a bare /spots in it", async () => {
        state.query = "view=map";
        const first = render(<SpotsExplorer {...props} initialSpots={[spot("a")]} />);
        expect(window.localStorage.getItem("localley:spots-view")).toBe("map");
        first.unmount();
        state.query = "";
        render(<SpotsExplorer {...props} />);
        expect(state.replace).toHaveBeenCalledWith("/spots?view=map", { scroll: false });
    });

    it("keeps Map in the phone bar until the map view opens", () => {
        render(<SpotsExplorer {...props} spotCount={3} />);
        const button = screen.getByRole("button", { name: "Map" });
        expect(button.closest(".spot-nav-slot")).not.toBeNull();
        expect(button.querySelector("use")?.getAttribute("href")).toContain("#MapTrifold-fill");
        fireEvent.click(button);
        expect(state.push).toHaveBeenCalledWith("/spots?view=map", { scroll: false });
        expect(window.localStorage.getItem("localley:spots-view")).toBe("map");
    });

    it("pins every spot of the filter from the index, keeps listed spots and loads a card on tap", async () => {
        const listedId = "aaaaaaaa-0000-4000-8000-000000000001";
        const index = encodePinIndex([
            { id: listedId, lat: 37.57, lng: 126.98, category: "Cafe", score: 4 },
            { id: "bbbbbbbb-0000-4000-8000-000000000002", lat: 35.68, lng: 139.76, category: "Food", score: 8 },
            { id: "cccccccc-0000-4000-8000-000000000003", lat: 13.75, lng: 100.5, category: null, score: null },
        ]);
        const card = { ...spot("bbbbbbbb-0000-4000-8000-000000000002", 35.68, 139.76), name: "Tokyo ramen" };
        const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
            url.startsWith("/api/spots/pins/") ? { spot: card } : index,
        ), { status: 200, headers: { "content-type": "application/json" } }));
        vi.stubGlobal("fetch", fetchMock);
        try {
            render(<SpotsMap spots={[spot(listedId)]} pinQuery="?city=seoul" currentPage={1} />);
            expect(await screen.findByText("3 spots on the map")).toBeTruthy();
            expect(fetchMock).toHaveBeenCalledWith("/api/spots/pins?city=seoul", expect.anything());
            const pins = () => (state.map.mock.lastCall?.[0] as { spots: Array<Spot & { href?: string | null }> }).spots;
            expect(pins()).toHaveLength(3);
            const listed = pins().find((pin) => pin.href === `/spots/${listedId}`);
            expect(listed?.name).toBe(`Spot ${listedId}`);
            const stub = pins().find((pin) => pin.id === "bbbbbbbb")!;
            expect(stub.href).toBeNull();
            fireEvent.click(screen.getByRole("button", { name: `Marker ${pins().indexOf(stub) + 1}` }));
            await waitFor(() => expect(pins().find((pin) => pin.id === "bbbbbbbb")?.name).toBe("Tokyo ramen"));
            expect(fetchMock).toHaveBeenCalledWith("/api/spots/pins/bbbbbbbb");
            expect(pins().find((pin) => pin.id === "bbbbbbbb")?.href).toBe("/spots/bbbbbbbb-0000-4000-8000-000000000002");
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
