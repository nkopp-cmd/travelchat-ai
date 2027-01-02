import { readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import SpotsLayout from "@/app/spots/layout";
import { MainContentShell } from "@/components/layout/main-content-shell";
import { SpotsExplorer } from "@/components/spots/spots-explorer";
import type { Spot } from "@/types";
import type { FilterOptions, SpotsFilterState } from "@/lib/spots/types";

const { routerPush } = vi.hoisted(() => ({
  routerPush: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
  usePathname: () => "/spots",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/layout/sidebar", () => ({
  Sidebar: () => <aside>Sidebar</aside>,
}));

vi.mock("@/components/layout/app-background", () => ({
  AppBackground: ({
    children,
    className,
    contentClassName,
  }: {
    children: React.ReactNode;
    className?: string;
    contentClassName?: string;
  }) => (
    <div className={className}>
      <div className={contentClassName}>{children}</div>
    </div>
  ),
}));

vi.mock("@/components/spots/spot-card", () => ({
  SpotCard: () => <article>Spot</article>,
}));

vi.mock("@/components/spots/spots-pagination", () => ({
  SpotsPagination: ({ onPageChange }: { onPageChange: (page: number) => void }) => (
    <button type="button" onClick={() => onPageChange(2)}>
      Page 2
    </button>
  ),
}));

vi.mock("@/components/error-boundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

const filterOptions: FilterOptions = {
  cities: [],
  categories: [],
  scores: [],
};

const currentFilters: SpotsFilterState = {
  city: null,
  category: null,
  score: null,
  sortBy: "score",
  search: "",
  page: 1,
  limit: 24,
};

describe("spots scroll layout", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("links from the city header to the server-rendered results before the city filters", () => {
    const hub = readFileSync("app/spots/page.tsx", "utf8");
    const header = hub.slice(hub.indexOf('data-testid="hub-plan-trip"'), hub.indexOf("<CityQuickFilters "));
    const target = header.match(/<a href="(#[\w-]+)"[^>]*>\s*See spots in \{hub.city.name\}/)?.[1];
    expect(target).toBe("#spot-results");
    const html = renderToString(
      <SpotsExplorer initialSpots={[]} spotCount={1} totalCount={1} currentPage={1} pageSize={24}
        hasMore={false} filterOptions={filterOptions} currentFilters={currentFilters} cards={null} />,
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.querySelectorAll(target!)).toHaveLength(1);
    expect(container.querySelector(target!)?.textContent).toContain("1 spot");
  });

  it("enables search, filters and view controls only after hydration", () => {
    const explorer = (
      <SpotsExplorer
        initialSpots={[]}
        spotCount={1}
        totalCount={1}
        currentPage={1}
        pageSize={24}
        hasMore={false}
        filterOptions={filterOptions}
        currentFilters={currentFilters}
        cards={<a href="/spot/example">Example spot</a>}
      />
    );
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(explorer);

    const spots = within(container);
    const search = spots.getByRole("textbox", { name: "Search spots" });
    const markets = spots.getByRole("button", { name: "Markets" });
    const list = spots.getByRole("button", { name: "List view" });
    expect(search.matches(":disabled")).toBe(true);
    expect(markets.matches(":disabled")).toBe(true);
    expect(list.matches(":disabled")).toBe(true);
    expect(spots.getByRole("link", { name: "Example spot" }).getAttribute("href")).toBe("/spot/example");

    render(explorer, { container, hydrate: true });
    expect(search.matches(":disabled")).toBe(false);
    expect(markets.matches(":disabled")).toBe(false);
    expect(list.matches(":disabled")).toBe(false);
  });

  it("keeps one main landmark and lets the document scroll", () => {
    render(
      <MainContentShell>
        <SpotsLayout>
          <p>Spots content</p>
        </SpotsLayout>
      </MainContentShell>,
    );

    const mainLandmarks = screen.getAllByRole("main");
    const main = mainLandmarks[0];

    expect(screen.queryByRole("complementary")).toBeNull();
    expect(mainLandmarks).toHaveLength(1);
    expect(main.id).toBe("main-content");
    expect(main.hasAttribute("data-main-scroll-host")).toBe(false);
    expect(main.className).not.toContain("overflow-y-auto");
    expect(main.className).toContain("pb-[var(--ll-nav-clearance)]");
    expect(screen.getByText("Spots content").parentElement?.className).not.toContain(
      "overflow-y-auto",
    );
  });

  it.each([
    { reducedMotion: false, behavior: "smooth" },
    { reducedMotion: true, behavior: "instant" },
  ])("scrolls pagination on the results header's actual host with $behavior motion", ({ reducedMotion, behavior }) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" && reducedMotion,
    }));
    const host = document.createElement("main");
    const container = document.createElement("div");
    const scrollTo = vi.fn();
    host.setAttribute("data-main-scroll-host", "");
    host.scrollTop = 100;
    host.scrollTo = scrollTo;
    host.getBoundingClientRect = () =>
      ({ top: 50, right: 500, bottom: 650, left: 0, width: 500, height: 600, x: 0, y: 50, toJSON: () => ({}) });
    host.appendChild(container);
    document.body.appendChild(host);

    const explorer = (page: number) => (
      <SpotsExplorer
        initialSpots={[{ id: "spot-1" } as Spot]}
        totalCount={48}
        currentPage={page}
        pageSize={24}
        hasMore
        filterOptions={filterOptions}
        currentFilters={{ ...currentFilters, page }}
        cards={null}
      />
    );
    const { rerender } = render(explorer(1), { container });

    // Card titles are h3: the result count is the h2 above them (Push AI4, axe heading-order).
    expect(screen.getByRole("heading", { level: 2, name: "48 spots" })).toBeTruthy();
    const resultsHeader = screen.getByText("48 spots").closest("#spot-results") as HTMLElement;
    resultsHeader.getBoundingClientRect = () =>
      ({ top: 300, right: 500, bottom: 340, left: 0, width: 500, height: 40, x: 0, y: 300, toJSON: () => ({}) });

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    expect(routerPush).toHaveBeenCalledWith("/spots?page=2", { scroll: false });
    expect(scrollTo).not.toHaveBeenCalled();

    rerender(explorer(2));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 334, behavior });

    rerender(explorer(1));
    expect(scrollTo).toHaveBeenCalledTimes(1);

    host.remove();
  });
});
