import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SpotsExplorer } from "@/components/spots/spots-explorer";
import type { FilterOptions, SpotsFilterState } from "@/lib/spots/types";

const push = vi.fn();
const searchParams = vi.fn(() => new URLSearchParams());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/spots/city/penang",
  useSearchParams: () => searchParams(),
}));
vi.mock("@/components/spots/spots-filter-bar", () => ({ SpotsFilterBar: () => <div>Filters</div> }));
vi.mock("@/components/spots/spots-pagination", () => ({ SpotsPagination: () => null, spotsPageHref: () => "#" }));
vi.mock("@/components/error-boundary", () => ({ ErrorBoundary: ({ children }: { children: React.ReactNode }) => children }));

const filterOptions: FilterOptions = { cities: [], categories: [], scores: [] };
const filters = (extra: Partial<SpotsFilterState> = {}): SpotsFilterState =>
  ({ city: "penang", category: null, score: null, sortBy: "score", search: null, page: 1, limit: 24, ...extra });
const explorer = (totalCount: number, currentFilters: SpotsFilterState, hubCityName?: string) => (
  <SpotsExplorer initialSpots={[]} spotCount={totalCount ? 1 : 0} totalCount={totalCount} currentPage={1} pageSize={24}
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
});
