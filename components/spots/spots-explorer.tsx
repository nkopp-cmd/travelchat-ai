"use client";

import { useRef, useCallback, useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useDebouncedCallback } from "use-debounce";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { SpotCardEvents } from "@/components/spots/spot-card-events";
import type { ReactNode } from "react";
import { SpotsFilterBar } from "./spots-filter-bar";
import { SpotsPagination, spotsPageHref } from "./spots-pagination";
import { Spot } from "@/types";
import { SpotsFilterState, FilterOptions } from "@/lib/spots/types";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { Loader2, Search, Grid3X3, List, Map } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { pinIndexQuery } from "@/lib/spots/pin-index";
import { listingParams, spotsListingHref } from "@/lib/spots/hub-url";

/** Last chosen view, so the map stays one tap away for people who use it (shared/plans/localley-full-map.md item 3). */
const VIEW_STORAGE_KEY = "localley:spots-view";
type SpotsView = "grid" | "list" | "map";

const subscribeToClient = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function storeView(view: SpotsView) {
    try { window.localStorage.setItem(VIEW_STORAGE_KEY, view); } catch { /* private mode or storage off */ }
}
function storedView(): SpotsView | null {
    try {
        const view = window.localStorage.getItem(VIEW_STORAGE_KEY);
        return view === "grid" || view === "list" || view === "map" ? view : null;
    } catch {
        return null;
    }
}

const SpotsMap = dynamic(() => import("./spots-map"), {
    ssr: false,
    // Same desktop height as the map section, so the content below does not jump when the map loads (CLS).
    loading: () => <p role="status" className="grid place-items-center py-12 text-center text-muted-foreground lg:h-[calc(100dvh-var(--ll-topbar-height)-2rem)] lg:py-0">Loading map view...</p>,
});

interface SpotsExplorerProps {
    /** Full spot objects for the map view only; the server sends [] for grid and list (the cards are HTML). */
    initialSpots: Spot[];
    /** Spots on this page (defaults to initialSpots.length). */
    spotCount?: number;
    totalCount: number;
    currentPage: number;
    pageSize: number;
    hasMore: boolean;
    filterOptions: FilterOptions;
    currentFilters: SpotsFilterState;
    /** Server-rendered <SpotCard /> list for the grid and list views (the cards never hydrate). */
    cards: ReactNode;
    /** Hub city name: with no spots and no other filter, the empty state shows the next step, not a filter hint. */
    hubCityName?: string;
    /** Server HTML row under the filter bar (the Beauty sub-filter, B5); hidden over the map. */
    subFilter?: ReactNode;
}

/**
 * Client component for interactive spots exploration
 * Manages filter UI and URL state synchronization
 */
export function SpotsExplorer({
    initialSpots,
    spotCount = initialSpots.length,
    totalCount,
    currentPage,
    pageSize,
    filterOptions,
    currentFilters,
    cards,
    hubCityName,
    subFilter,
}: SpotsExplorerProps) {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const controlsReady = useSyncExternalStore(subscribeToClient, getClientSnapshot, getServerSnapshot);
    const [isPending, startTransition] = useTransition();
    const [searchValue, setSearchValue] = useState(currentFilters.search || "");

    useEffect(() => {
        const timeoutId = window.setTimeout(() => setSearchValue(currentFilters.search || ""), 0);
        return () => window.clearTimeout(timeoutId);
    }, [currentFilters.search]);

    const pendingResultsPage = useRef<number | null>(null);
    const requestedView = searchParams.get("view");
    const viewMode = requestedView === "map" || requestedView === "list" ? requestedView : "grid";
    // A bare /spots opens in the last chosen view; an explicit ?view= always wins (and is remembered).
    useEffect(() => {
        if (requestedView) {
            if (requestedView === "map" || requestedView === "list") storeView(requestedView);
            return;
        }
        const remembered = storedView();
        if (remembered && remembered !== "grid") {
            const params = new URLSearchParams(searchParams.toString());
            params.set("view", remembered);
            router.replace(`${pathname}?${params}`, { scroll: false });
        }
        // Only on the first render of this page: later changes go through setViewMode.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const resultsTopRef = useRef<HTMLDivElement | null>(null);
    const filtersRef = useRef<HTMLFieldSetElement | null>(null);

    useEffect(() => {
        if (pendingResultsPage.current !== currentPage) return;
        pendingResultsPage.current = null;
        const target = resultsTopRef.current;
        if (!target) return;

        const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
        const scrollHost = target.closest<HTMLElement>("[data-main-scroll-host]");
        if (scrollHost instanceof HTMLElement) {
            const targetTop =
                scrollHost.scrollTop +
                target.getBoundingClientRect().top -
                scrollHost.getBoundingClientRect().top;

            scrollHost.scrollTo({
                top: Math.max(targetTop - 16, 0),
                behavior,
            });
            return;
        }

        target.scrollIntoView({ behavior, block: "start" });
    }, [currentPage]);

    /**
     * Update URL with new filter values
     * Uses startTransition for non-blocking navigation
     */
    const updateFilters = useCallback(
        (updates: Partial<SpotsFilterState>) => {
            pendingResultsPage.current = updates.page ?? null;
            // Push FF1: the city of a hub lives in the path; a city change moves to that hub path (or back to /spots).
            const params = listingParams(pathname, searchParams.toString());

            // Update each filter param
            Object.entries(updates).forEach(([key, value]) => {
                if (value === null || value === undefined || value === "" || value === "All") {
                    params.delete(key);
                } else if (key === "page" && value === 1) {
                    params.delete("page");
                } else if (key === "sortBy" && value === "score") {
                    // Don't include default sort in URL
                    params.delete("sort");
                } else if (key === "sortBy") {
                    params.set("sort", String(value));
                } else {
                    params.set(key, String(value));
                }
            });

            // Reset to page 1 when filters change (except for page changes)
            if (!("page" in updates)) {
                params.delete("page");
            }

            startTransition(() => {
                router.push(spotsListingHref(params), { scroll: false });
            });
        },
        [router, pathname, searchParams]
    );

    const debouncedSearch = useDebouncedCallback((value: string) => {
        updateFilters({ search: value || null });
    }, 300);
    // Send pending text with a navigation so the two URL updates cannot replace each other.
    const takePendingSearch = useCallback(() => {
        if (!debouncedSearch.isPending()) return undefined;
        debouncedSearch.cancel();
        return searchValue || null;
    }, [debouncedSearch, searchValue]);

    const setViewMode = (view: SpotsView) => {
        pendingResultsPage.current = null;
        storeView(view);
        const params = new URLSearchParams(searchParams.toString());
        if (view === "grid") params.delete("view");
        else params.set("view", view);

        const search = takePendingSearch();
        if (search !== undefined) {
            if (search === null) params.delete("search");
            else params.set("search", search);
            params.delete("page");
        }

        startTransition(() => {
            router.push(params.size ? `${pathname}?${params}` : pathname, { scroll: false });
        });
    };
    const resetSearch = useCallback(() => {
        debouncedSearch.cancel();
        setSearchValue("");
    }, [debouncedSearch]);

    const handleFilterChange = useCallback(
        (key: keyof SpotsFilterState, value: string | number | null) => {
            if (key === "search" && value === null) resetSearch();
            const updates: Partial<SpotsFilterState> = { [key]: value };
            const search = takePendingSearch();
            if (search !== undefined) updates.search = search;
            updateFilters(updates);
        },
        [resetSearch, takePendingSearch, updateFilters]
    );

    /**
     * Handle pagination
     */
    const handlePageChange = useCallback(
        (page: number) => {
            updateFilters({ page });
        },
        [updateFilters]
    );

    const pageHref = useCallback(
        (page: number) => spotsPageHref(pathname, searchParams.toString(), page),
        [pathname, searchParams]
    );

    /**
     * Clear all filters
     */
    const clearFilters = useCallback(() => {
        resetSearch();
        pendingResultsPage.current = null;
        if (hubCityName) {
            updateFilters({ category: null, score: null, search: null, sortBy: "score" });
            return;
        }
        startTransition(() => {
            router.push(viewMode === "grid" ? "/spots" : `/spots?view=${viewMode}`, { scroll: false });
        });
    }, [hubCityName, resetSearch, router, updateFilters, viewMode]);

    const hasActiveFilters =
        currentFilters.city ||
        currentFilters.category ||
        currentFilters.score ||
        currentFilters.search;


    // Only the hub city is set: an empty result means the city has no spots yet, not a filter that is too narrow.
    const emptyHub = Boolean(hubCityName) && totalCount === 0
        && !currentFilters.category && !currentFilters.score && !currentFilters.search;

    const mapOverlay = viewMode === "map" && initialSpots.length > 0;
    const hasSpots = spotCount > 0 || initialSpots.length > 0;
    const pageOutOfRange = totalCount > 0 && currentPage > Math.ceil(totalCount / pageSize);
    useMapFiltersHeight(filtersRef, mapOverlay);

    return (
        <>
            <SpotCardEvents />
            {/* Filter Bar: floats over the full-screen phone map (no band), so search and filters stay in reach. */}
            <fieldset ref={filtersRef} disabled={!controlsReady} aria-label="Spot filters" data-map-overlay={mapOverlay ? "" : undefined}
                className={cn("min-w-0", mapOverlay && "max-lg:pointer-events-none max-lg:fixed max-lg:inset-x-0 max-lg:top-[var(--ll-topbar-height)] max-lg:z-[41] max-lg:px-3 max-lg:pt-2 max-lg:[&_button]:pointer-events-auto max-lg:[&_input]:pointer-events-auto max-lg:[&_select]:pointer-events-auto max-lg:[&_[role=group]]:pointer-events-auto max-lg:[&>*]:mb-2")}>
                <SpotsFilterBar
                    overMap={mapOverlay}
                    cityIsScope={Boolean(hubCityName)}
                    filterOptions={filterOptions}
                    currentFilters={currentFilters}
                    searchValue={searchValue}
                    onSearchChange={(value) => {
                        setSearchValue(value);
                        debouncedSearch(value);
                    }}
                    onFilterChange={handleFilterChange}
                    onClearFilters={clearFilters}
                    isPending={isPending}
                />
            </fieldset>

            {mapOverlay ? null : subFilter}

            {/* Results Header */}
            <div id="spot-results" ref={resultsTopRef} className="mb-4 flex min-w-0 flex-wrap justify-between items-center gap-2 scroll-mt-4 sm:gap-3">
                <div
                    className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"
                    aria-live="polite"
                >
                    {isPending && (
                        <Loader2
                            className="h-4 w-4 animate-spin text-violet-500"
                            aria-hidden="true"
                        />
                    )}
                    {/* h2: the client card titles are h3, so the list needs a level-2 heading above them (axe heading-order). */}
                    <h2 className="min-w-0 text-sm font-normal tracking-normal">
                        {isPending
                            ? "Loading..."
                            : totalCount > 0
                                ? `${totalCount.toLocaleString("en-US")} ${totalCount === 1 ? "spot" : "spots"}`
                                : emptyHub ? `Plan your days in ${hubCityName}` : "No spots found"}
                    </h2>
                </div>

                {/* View Mode Toggle */}
                <div
                    className="flex shrink-0 overflow-hidden rounded-xl bg-raised p-0.5"
                    role="group"
                    aria-label="View mode"
                >
                    <Button
                        variant={viewMode === "grid" ? "secondary" : "ghost"}
                        className="h-11 min-w-11 gap-1.5 rounded-lg px-3 sm:px-3.5"
                        disabled={!controlsReady}
                        onClick={() => setViewMode("grid")}
                        aria-label="Grid view"
                        aria-pressed={viewMode === "grid"}
                    >
                        <Grid3X3 className="h-4 w-4" />
                        <span className="hidden text-sm font-semibold sm:inline">Grid</span>
                    </Button>
                    <Button
                        variant={viewMode === "list" ? "secondary" : "ghost"}
                        className="h-11 min-w-11 gap-1.5 rounded-lg px-3 sm:px-3.5"
                        disabled={!controlsReady}
                        onClick={() => setViewMode("list")}
                        aria-label="List view"
                        aria-pressed={viewMode === "list"}
                    >
                        <List className="h-4 w-4" />
                        <span className="hidden text-sm font-semibold sm:inline">List</span>
                    </Button>
                    <Button
                        variant={viewMode === "map" ? "secondary" : "ghost"}
                        className="h-11 min-w-11 gap-1.5 rounded-lg px-3 sm:px-3.5"
                        disabled={!controlsReady}
                        onClick={() => setViewMode("map")}
                        aria-label="Map view"
                        aria-pressed={viewMode === "map"}
                    >
                        <Map className="h-4 w-4" aria-hidden="true" />
                        <span className="hidden text-sm font-semibold sm:inline">Map</span>
                    </Button>
                </div>
            </div>

            {/* Keep Map available when the view switch scrolls away. */}
            {viewMode !== "map" && hasSpots && (
                <div className="spot-nav-slot">
                    <button type="button" disabled={!controlsReady} onClick={() => setViewMode("map")}
                        className="spot-nav-action fixed bottom-[calc(var(--ll-nav-clearance)+1rem)] left-1/2 z-30 inline-flex h-12 -translate-x-1/2 items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background shadow-overlay active:scale-[0.97] md:hidden">
                        <Map weight="fill" className="h-4 w-4" aria-hidden="true" />
                        Map
                    </button>
                </div>
            )}

            {/* Spots Grid/List */}
            <ErrorBoundary>
                <div className="pb-[calc(7rem+env(safe-area-inset-bottom,0px))] md:pb-0">
                {hasSpots ? (
                    <>
                        {viewMode === "map" ? (
                            <SpotsMap
                                key={searchParams.toString()}
                                spots={initialSpots}
                                city={currentFilters.city || undefined}
                                pinQuery={pinIndexQuery(currentFilters)}
                                currentPage={currentPage}
                                onClose={() => setViewMode("grid")}
                                cities={filterOptions.cities}
                                footer={
                                    <SpotsPagination
                                        currentPage={currentPage}
                                        totalCount={totalCount}
                                        pageSize={pageSize}
                                        onPageChange={handlePageChange}
                                        hrefFor={pageHref}
                                        isPending={isPending}
                                    />
                                }
                            />
                        ) : (
                            <div
                                data-spot-view={viewMode}
                                className={cn(
                                    viewMode === "grid" ? "grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" : "grid grid-cols-1 gap-3",
                                    "transition-opacity duration-200",
                                    isPending && "opacity-60"
                                )}
                            >
                                {cards}
                            </div>
                        )}

                        {/* Pagination (the map view carries it in its list sheet) */}
                        {viewMode !== "map" && <SpotsPagination
                            currentPage={currentPage}
                            totalCount={totalCount}
                            pageSize={pageSize}
                            onPageChange={handlePageChange}
                                        hrefFor={pageHref}
                            isPending={isPending}
                        />}
                    </>
                ) : pageOutOfRange ? (
                    <div className="py-12 text-center">
                        <p className="mx-auto mb-4 max-w-md text-muted-foreground">
                            This page is past the end of the results.
                        </p>
                        <Button asChild>
                            <Link prefetch={false} href={pageHref(1)}>Back to first page</Link>
                        </Button>
                    </div>
                ) : emptyHub ? (
                    <div className="py-12 text-center" data-testid="empty-hub-next-step">
                        <p className="mx-auto mb-4 max-w-md text-muted-foreground">
                            Build a free day plan for {hubCityName}, or browse the highest-rated local spots across Asia.
                        </p>
                        <div className="flex flex-wrap justify-center gap-3">
                            <Button asChild>
                                <Link href="/itineraries/new">Plan a free trip</Link>
                            </Button>
                            <Button asChild variant="outline">
                                <Link href="/spots">Browse all spots</Link>
                            </Button>
                        </div>
                    </div>
                ) : (
                    <div className="text-center py-16">
                        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-violet-100 dark:bg-violet-900/20 mb-4">
                            <Search
                                className="h-8 w-8 text-violet-600"
                                aria-hidden="true"
                            />
                        </div>
                        {hasActiveFilters && (
                            <>
                                <p className="text-muted-foreground mb-4">
                                    Try a different search or clear your filters.
                                </p>
                                <Button
                                    variant="outline"
                                    disabled={!controlsReady}
                                    onClick={clearFilters}
                                >
                                    {hubCityName ? `Clear ${hubCityName} filters` : "Clear all filters"}
                                </Button>
                            </>
                        )}
                    </div>
                )}
                </div>
            </ErrorBoundary>
        </>
    );
}

/** Publishes the floating filter bar height: the phone map runs under it and keeps pins out of that strip (0 when not floating). */
function useMapFiltersHeight(ref: { current: HTMLElement | null }, active: boolean) {
    useEffect(() => {
        const root = document.documentElement;
        const element = ref.current;
        if (!active || !element) return;
        const measure = () => {
            const floating = getComputedStyle(element).position === "fixed";
            root.style.setProperty("--ll-map-filters-height", floating ? `${element.offsetHeight}px` : "0px");
        };
        measure();
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
        observer?.observe(element);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
            root.style.removeProperty("--ll-map-filters-height");
        };
    }, [ref, active]);
}
