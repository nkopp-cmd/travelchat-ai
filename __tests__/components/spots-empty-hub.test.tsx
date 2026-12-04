import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SpotsExplorer } from "@/components/spots/spots-explorer";
import type { FilterOptions, SpotsFilterState } from "@/lib/spots/types";

const push = vi.fn();
const searchParams = vi.fn(() => new URLSearchParams());
const pathname = vi.fn(() => "/spots/city/penang");

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => pathname(),
  useSearchParams: () => searchParams(),
}));
vi.mock("@/components/spots/spots-pagination", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/spots/spots-pagination")>(),
  SpotsPagination: () => null,
}));
vi.mock("@/components/error-boundary", () => ({ ErrorBoundary: ({ children }: { children: React.ReactNode }) => children }));

const filterOptions: FilterOptions = { cities: [], categories: [], scores: [] };
const filters = (extra: Partial<SpotsFilterState> = {}): SpotsFilterState =>
  ({ city: "penang", category: null, score: null, sortBy: "score", search: null, page: 1, limit: 24, ...extra });
const explorer = (
  totalCount: number,
  currentFilters: SpotsFilterState,
  hubCityName?: string,
  spotCount = totalCount ? 1 : 0,
) => (
  <SpotsExplorer initialSpots={[]} spotCount={spotCount} totalCount={totalCount} currentPage={currentFilters.page} pageSize={24}
    hasMore={false} filterOptions={filterOptions} currentFilters={currentFilters} hubCityName={hubCityName} cards={null} />
);

describe("empty city hub (Push FI1)", () => {
  beforeEach(() => {
    localStorage.clear();
    push.mockClear();
  });

  it("shows the next step, not a filter hint, when the hub city has no spots", () => {
    render(explorer(0, filters(), "Penang"));
    expect(screen.getByRole("heading", { level: 2, name: "Plan your days in Penang" })).toBeTruthy();
    expect(screen.queryByText("No spots found")).toBeNull();
    expect(screen.queryByTestId("spots-mobile-clear-filters")).toBeNull();
    expect(screen.queryByText(/adjusting your filters/)).toBeNull();
    expect(screen.getByRole("link", { name: "Plan a free trip" }).getAttribute("href")).toBe("/itineraries/new");
    expect(screen.getByRole("link", { name: "Browse all spots" }).getAttribute("href")).toBe("/spots");
  });
  it("clears a search with no matches and keeps the city and selected view", () => {
    searchParams.mockReturnValueOnce(new URLSearchParams("search=beach&sort=name&view=list&page=3"));
    render(explorer(0, filters({ search: "beach" }), "Penang"));
    expect(screen.getByRole("heading", { level: 2, name: "No spots found" })).toBeTruthy();
    expect(screen.getAllByText("No spots found")).toHaveLength(1);
    expect(screen.queryByTestId("empty-hub-next-step")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear Penang filters" }));
    expect(push).toHaveBeenCalledWith("/spots/city/penang?view=list", { scroll: false });
  });
  it("says 1 spot, not 1 spots", () => {
    render(explorer(1, filters(), "Nara"));
    expect(screen.getByRole("heading", { level: 2, name: "1 spot" })).toBeTruthy();
  });

  it("submits pending search text with the selected category in one navigation", () => {
    vi.useFakeTimers();
    try {
      searchParams.mockImplementation(() => new URLSearchParams("view=list&page=3"));
      render(explorer(48, filters({ page: 3 }), "Penang"));
      act(() => vi.advanceTimersByTime(0));
      fireEvent.change(screen.getByRole("textbox", { name: "Search spots" }), { target: { value: "night" } });
      fireEvent.click(screen.getByRole("button", { name: "Markets" }));
      act(() => vi.advanceTimersByTime(500));

      expect(push).toHaveBeenCalledExactlyOnceWith("/spots/city/penang?view=list&category=Market&search=night", { scroll: false });
    } finally {
      vi.useRealTimers();
      searchParams.mockReset();
    }
  });

  it.each([
    ["beach", "?category=Market&search=beach&view=list"],
    ["", "?category=Market&view=list"],
  ])("switches views with pending search %j and resets pagination", (search, query) => {
    vi.useFakeTimers();
    try {
      searchParams.mockImplementation(() => new URLSearchParams("category=Market&search=night&page=3"));
      render(explorer(48, filters({ category: "Market", search: "night", page: 3 }), "Penang"));
      act(() => vi.advanceTimersByTime(0));
      fireEvent.change(screen.getByRole("textbox", { name: "Search spots" }), { target: { value: search } });
      fireEvent.click(screen.getByRole("button", { name: "List view" }));
      act(() => vi.advanceTimersByTime(500));

      expect(push).toHaveBeenCalledExactlyOnceWith(`/spots/city/penang${query}`, { scroll: false });
    } finally {
      vi.useRealTimers();
      searchParams.mockReset();
    }
  });

  it("keeps the city, filters and view when returning from a page past the results", () => {
    searchParams.mockReturnValueOnce(new URLSearchParams("category=Cafe&sort=local&view=list&page=100"));
    render(explorer(31, filters({ category: "Cafe", sortBy: "local", page: 100 }), "Penang", 0));
    expect(screen.getByRole("heading", { level: 2, name: "31 spots" })).toBeTruthy();
    expect(screen.getByText("This page is past the end of the results.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to first page" }).getAttribute("href"))
      .toBe("/spots/city/penang?category=Cafe&sort=local&view=list");
    expect(screen.queryByRole("button", { name: "Clear Penang filters" })).toBeNull();
  });

  it.each([
    ["Clear all filters", undefined, "/spots?view=list"],
    ["Clear Penang filters", "Penang", "/spots/city/penang?view=list"],
    ["Clear filters", "Penang", "/spots/city/penang?view=list"],
    ["Remove search filter", "Penang", "/spots/city/penang?view=list"],
  ] as const)("cancels a pending search when using %s", (label, city, destination) => {
    vi.useFakeTimers();
    try {
      pathname.mockReturnValue(city ? "/spots/city/penang" : "/spots");
      searchParams.mockImplementation(() => new URLSearchParams("search=beach&view=list"));
      render(explorer(0, filters({ search: "beach", city: city ? "penang" : null }), city));
      act(() => vi.advanceTimersByTime(0));
      const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Search spots" });
      fireEvent.change(input, { target: { value: "beach cafe" } });
      expect(input.value).toBe("beach cafe");

      fireEvent.click(screen.getAllByRole("button", { name: label, exact: true }).at(-1)!);
      act(() => vi.advanceTimersByTime(500));

      expect(input.value).toBe("");
      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith(destination, { scroll: false });
    } finally {
      vi.useRealTimers();
      pathname.mockReset();
      searchParams.mockReset();
    }
  });
});
