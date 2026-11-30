import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SpotsExplorer } from "@/components/spots/spots-explorer";
import type { FilterOptions, SpotsFilterState } from "@/lib/spots/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/spots/city/penang",
  useSearchParams: () => new URLSearchParams(),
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
  it("shows the next step, not a filter hint, when the hub city has no spots", () => {
    render(explorer(0, filters(), "Penang"));
    expect(screen.getByRole("heading", { level: 2, name: "Plan your days in Penang" })).toBeTruthy();
    expect(screen.queryByText("No spots found")).toBeNull();
    expect(screen.queryByText(/adjusting your filters/)).toBeNull();
    expect(screen.getByRole("link", { name: "Plan a free trip" }).getAttribute("href")).toBe("/itineraries/new");
    expect(screen.getByRole("link", { name: "Browse all spots" }).getAttribute("href")).toBe("/spots");
  });
  it("keeps the filter hint when another filter emptied the list", () => {
    render(explorer(0, filters({ category: "Food" }), "Penang"));
    expect(screen.getAllByText("No spots found").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("empty-hub-next-step")).toBeNull();
  });
  it("says 1 spot, not 1 spots", () => {
    render(explorer(1, filters(), "Nara"));
    expect(screen.getByRole("heading", { level: 2, name: "1 spot" })).toBeTruthy();
  });
});
