"use client";

import { useCallback, useContext, useEffect, useState, type Ref } from "react";
import { clsx as cn } from "clsx";
import { useWizard } from "./wizard-context";
import { MapPin, Check, RefreshCw, Route, ArrowRight } from "@/components/ui/icons";
import { MAX_CORRIDOR_DESTINATIONS } from "@/lib/trips/wizard-corridor";
import { selectableSlugs, type CorridorNetwork } from "@/lib/trips/corridor-select";
import { PLANNER_CITIES_URL, isPlannerCity, plannerCityName } from "@/lib/trips/planner-cities";
import { PlannerCitiesContext } from "./planner-cities-context";
import { useAuth } from "@/lib/auth/client";
import { useHandoffSpotName } from "@/lib/trips/spot-handoff";


// Push CH1: a plain <img> on the /_next/image optimizer instead of next/image keeps ~4.5 KB gzip of image runtime
// out of the planner first-load JS. 48 and 96 are in images.imageSizes and 75 in images.qualities (next.config.ts).
function thumbUrl(src: string, width: 48 | 96): string {
  return `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=75`;
}

interface CityOption {
  slug: string;
  name: string;
  emoji: string;
  vibe?: string;
  heroImage?: string;
  spotCount: number;
  status: "recommended" | "available" | "beta";
}

interface CitiesResponse {
  success: boolean;
  cities: CityOption[];
  total: number;
}

interface StepDestinationProps {
  headingRef?: Ref<HTMLHeadingElement>;
  /** Same action as the footer primary button. */
  onContinue?: () => void;
  continueLabel?: string;
  continueDisabled?: boolean;
  signedIn?: boolean;
}

function ContinueButton({ onClick, label, disabled }: { onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="ml-auto inline-flex h-9 shrink-0 items-center gap-1 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
    >
      {label}
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function StepDestination({ headingRef, onContinue, continueLabel = "Continue", continueDisabled, signedIn }: StepDestinationProps) {
  const { data, setData, setCanProceed } = useWizard();
  const handoffSpotName = useHandoffSpotName(data.selectedSpotId);
  const serverCities = useContext(PlannerCitiesContext);
  const [citiesData, setCitiesData] = useState<CitiesResponse | null>(() =>
    serverCities?.length ? { success: true, cities: serverCities, total: serverCities.length } : null);
  const [citiesError, setCitiesError] = useState(false);
  // Push DD3: a ?city= link (spot page, blog, dashboard) can name a city the planner does not offer; its free plan
  // failed only after submit (422). Clear it on arrival and ask for a city from the list instead.
  const [unplannableCity, setUnplannableCity] = useState<string | null>(null);
  const [nearbyCity, setNearbyCity] = useState<{ name: string; km: number } | null>(null);
  const [isLoading, setIsLoading] = useState(() => !serverCities?.length);
  const [multiCityAvailable, setMultiCityAvailable] = useState(false);
  const [corridorNetwork, setCorridorNetwork] = useState<CorridorNetwork | null>(null);
  // The multi-city preview API is signed-in only: a signed-out visitor would only get a 401.
  const { isLoaded: authLoaded, isSignedIn } = useAuth();

  const loadCities = useCallback(async () => {
    setIsLoading(true);
    setCitiesError(false);

    try {
      const response = await fetch(PLANNER_CITIES_URL);
      const result: CitiesResponse = await response.json();
      setCitiesData(result.cities ? { ...result, cities: result.cities.filter(isPlannerCity) } : result);
      setCitiesError(!response.ok || !result.success);
    } catch {
      setCitiesError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // The server rendered the list with the page; fetch only without it (retry still fetches).
    if (!citiesData) loadCities();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadCities]);

  useEffect(() => {
    if (!authLoaded || !isSignedIn) return;
    let cancelled = false;
    fetch("/api/v2/trips/preview", { method: "GET", cache: "no-store" })
      .then(async (response) => {
        if (cancelled) return;
        setMultiCityAvailable(response.ok);
        if (response.ok) {
          const body = await response.json();
          setCorridorNetwork(body.network || null);
        }
      })
      .catch(() => {
        if (!cancelled) setMultiCityAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authLoaded, isSignedIn]);

  useEffect(() => {
    if (!citiesData?.cities?.length) return;
    const nameBySlug = Object.fromEntries(
      citiesData.cities.map((city) => [city.slug, city.name]),
    );
    setData({ cityNameBySlug: nameBySlug });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citiesData]);

  useEffect(() => {
    const list = citiesData?.success ? citiesData.cities : null;
    if (!list?.length || !data.city) return;
    const name = plannerCityName(list, data.city);
    if (name) {
      if (name !== data.city) setData({ city: name });
      return;
    }
    const missing = data.city.trim();
    setUnplannableCity(missing);
    setData({ city: "", selectedSpotId: undefined });
    // Offer the closest planner city as a one-tap swap; the centers load only on this rare path.
    import("@/lib/trips/nearest-planner-city").then(async ({ nearestPlannerCity }) => {
      const centers = (await import("@/lib/trips/city-centers.json")).default;
      const near = nearestPlannerCity(centers as unknown as import("@/lib/trips/nearest-planner-city").CityCenters, missing, list);
      setNearbyCity(near ? { name: near.name, km: near.km } : null);
    }).catch(() => setNearbyCity(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citiesData, data.city]);

  useEffect(() => {
    setCanProceed(
      data.tripMode === "multi" ? data.citySlugs.length >= 2 : !!data.city,
    );
  }, [data.city, data.tripMode, data.citySlugs, setCanProceed]);

  const hasError = citiesError || (citiesData && !citiesData.success);
  const cities = citiesData?.cities || [];
  const templateMode = Boolean(data.templateName);
  const multiMode = data.tripMode === "multi" && !templateMode;
  const showModeToggle = multiCityAvailable && !templateMode;

  const handleSelectCity = useCallback(
    (cityName: string) => {
      setData({
        city: cityName,
        selectedSpotId: data.city && data.city !== cityName ? undefined : data.selectedSpotId,
      });
    },
    [data.city, data.selectedSpotId, setData]
  );

  const handleToggleSlug = useCallback(
    (slug: string) => {
      const current = data.citySlugs;
      if (current.includes(slug)) {
        const remaining = current.filter((value) => value !== slug);
        if (!corridorNetwork) {
          setData({ citySlugs: remaining });
          return;
        }
        const pruned: string[] = [];
        for (const picked of remaining) {
          if (pruned.length === 0 || selectableSlugs(corridorNetwork, pruned).has(picked)) {
            pruned.push(picked);
          }
        }
        setData({ citySlugs: pruned });
      } else if (current.length < MAX_CORRIDOR_DESTINATIONS) {
        if (corridorNetwork && !selectableSlugs(corridorNetwork, current).has(slug)) return;
        setData({ citySlugs: [...current, slug] });
      }
    },
    [data.citySlugs, corridorNetwork, setData]
  );

  const handleModeChange = useCallback(
    (mode: "single" | "multi") => {
      if (mode === data.tripMode) return;
      setData(mode === "multi" ? { tripMode: mode, city: "" } : { tripMode: mode, citySlugs: [] });
    },
    [data.tripMode, setData]
  );

  if (isLoading) {
    return <LoadingSkeleton />;
  }

  return (
    <div className="flex min-h-full flex-col px-3 py-3 pb-32 sm:px-4 sm:py-5 sm:pb-24">
      {/* Header */}
      <div className={cn("text-center", templateMode ? "mb-2 sm:mb-3" : "mb-3 sm:mb-4")}>
        <div className={cn(
          "mb-2 inline-flex items-center justify-center rounded-full bg-primary/15 sm:mb-3",
          templateMode ? "h-9 w-9 sm:h-11 sm:w-11" : "h-10 w-10 sm:h-12 sm:w-12"
        )}>
          <MapPin className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
        </div>
        <h1 ref={headingRef} tabIndex={-1} className="mb-1 text-xl font-bold text-foreground sm:mb-2 sm:text-2xl">
          Where to?
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {data.templateName
            ? "Choose a city for this template"
            : multiMode
              ? "Pick 2 or more cities — we optimize the route for you"
              : "Pick a city to explore like a local"}
        </p>
      </div>

      {unplannableCity && !data.city && !multiMode && (
        <div role="status" data-testid="planner-unplannable-city" className="mb-2 rounded-lg bg-raised p-2.5 text-center text-sm text-foreground sm:mb-3">
          <p>
            {nearbyCity
              ? `Localley cannot plan ${unplannableCity} yet. ${nearbyCity.name} is ${nearbyCity.km} km away.`
              : `Localley cannot plan ${unplannableCity} yet. Pick a city below for your free plan.`}
          </p>
          {nearbyCity && (
            <button
              type="button"
              data-testid="planner-nearby-swap"
              onClick={() => handleSelectCity(nearbyCity.name)}
              className="mt-2 inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              Plan {nearbyCity.name} instead
            </button>
          )}
        </div>
      )}

      {showModeToggle && (
        <div className="mb-3 flex justify-center sm:mb-4">
          <div className="inline-flex rounded-full bg-raised p-1">
            <button
              type="button"
              onClick={() => handleModeChange("single")}
              aria-pressed={!multiMode}
              className={cn(
                "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                !multiMode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              One city
            </button>
            <button
              type="button"
              onClick={() => handleModeChange("multi")}
              aria-pressed={multiMode}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                multiMode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Route className="h-3.5 w-3.5" />
              Multi-city
            </button>
          </div>
        </div>
      )}

      {multiMode && data.citySlugs.length > 0 && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-primary/10 p-2 text-left backdrop-blur sm:mb-3 sm:p-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Route className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-foreground">
                {data.citySlugs.length} {data.citySlugs.length === 1 ? "city" : "cities"} selected
              </p>
              <p className="truncate text-xs leading-tight text-foreground">
                {data.citySlugs.length < 2
                  ? "Connected cities in the same country stay available."
                  : data.citySlugs
                      .map((slug) => data.cityNameBySlug[slug] || slug)
                      .join(" · ")}
              </p>
            </div>
          </div>
          {onContinue && data.citySlugs.length >= 2 && (
            <ContinueButton onClick={onContinue} label={continueLabel} disabled={continueDisabled} />
          )}
        </div>
      )}

      {multiMode && data.citySlugs.length === 0 && (
        <p className="mb-2 text-center text-xs text-muted-foreground sm:mb-3">
          Multi-city currently covers connected cities within Korea and within Japan.
        </p>
      )}

      {data.city && !templateMode && !multiMode && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-primary/10 p-2 text-left backdrop-blur sm:mb-3 sm:p-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Check className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              {/* Wraps to 2 lines: truncate cut "<Spot> is in your <City> plan" before the city at 390 px. */}
              <p className="line-clamp-2 break-words text-sm font-semibold leading-tight text-foreground">
                {handoffSpotName ? `${handoffSpotName} is in your ${data.city} plan` : `${data.city} selected`}
              </p>
              {/* Wraps: truncate cut "Free · or Customize below." at 390 px next to the Get my plan button. */}
              <p className="line-clamp-2 break-words text-xs leading-tight text-foreground">
                {templateMode
                  ? "Template settings are ready."
                  : signedIn
                    ? "Or Customize below."
                    : "Free · or Customize below."}
              </p>
            </div>
          </div>
          {onContinue && <ContinueButton onClick={onContinue} label={continueLabel} disabled={continueDisabled} />}
        </div>
      )}

      {/* Unified City Grid */}
      {cities.length > 0 && (
        <div className={cn(
          "grid grid-cols-1 gap-3 min-[390px]:grid-cols-2 lg:grid-cols-3",
          templateMode && "sm:grid-cols-2 lg:grid-cols-3"
        )}>
          {cities.map((city) => {
            const isPicked = multiMode && data.citySlugs.includes(city.slug);
            const enabledSlugs = multiMode && corridorNetwork
              ? selectableSlugs(corridorNetwork, data.citySlugs)
              : null;
            const isDisabled = Boolean(
              multiMode && !isPicked && (!enabledSlugs || !enabledSlugs.has(city.slug)),
            );
            return (
              <CityCard
                key={city.slug}
                city={city}
                isSelected={multiMode ? isPicked : data.city === city.name}
                isDisabled={isDisabled}
                onSelect={() => (multiMode ? handleToggleSlug(city.slug) : handleSelectCity(city.name))}
                compact={templateMode}
              />
            );
          })}
        </div>
      )}

      {/* Error state */}
      {hasError && (
        <div className="text-center py-8">
          <p className="text-red-400 mb-3">Failed to load cities. Please try again.</p>
          <button
            onClick={loadCities}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg  text-foreground text-sm font-medium transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Retry
          </button>
        </div>
      )}

      {/* Fallback if no cities (but no error) */}
      {cities.length === 0 && !isLoading && !hasError && (
        <div className="text-center text-muted-foreground py-8">
          <p className="mb-3">No cities available. Please try again later.</p>
          <button
            onClick={loadCities}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-muted-foreground text-sm transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      )}
    </div>
  );
}

function CityCard({
  city,
  isSelected,
  isDisabled = false,
  onSelect,
  compact = false,
}: {
  city: CityOption;
  isSelected: boolean;
  isDisabled?: boolean;
  onSelect: () => void;
  compact?: boolean;
}) {
  return (
    <button type="button" onClick={onSelect} disabled={isDisabled}
      aria-disabled={isDisabled} aria-pressed={isSelected}
      className={cn("flex min-h-24 min-w-0 items-start gap-3 rounded-xl p-3 text-left transition-colors",
        isSelected ? "bg-primary text-primary-foreground" : "bg-surface text-foreground hover:bg-raised",
        isDisabled && "cursor-not-allowed opacity-50")}>
      {/* eslint-disable-next-line @next/next/no-img-element -- see thumbUrl */}
      {city.heroImage && <img src={thumbUrl(city.heroImage, 96)} srcSet={`${thumbUrl(city.heroImage, 48)} 1x, ${thumbUrl(city.heroImage, 96)} 2x`}
        alt="" width={48} height={48} loading="lazy" decoding="async"
        className="size-12 shrink-0 rounded-lg object-cover" />}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-start justify-between gap-2">
          <span className="break-words text-sm font-semibold leading-5">{city.name}</span>
          {isSelected && <Check aria-hidden="true" className="size-4 shrink-0" />}
        </span>
        {!compact && city.vibe && <span className={cn("text-[13px] leading-5", !isSelected && "text-muted-foreground")}>{city.vibe}</span>}
        <span className={cn("text-[13px] leading-5", !isSelected && "text-muted-foreground")}>{city.spotCount.toLocaleString("en-US")} {city.spotCount === 1 ? "spot" : "spots"}</span>
      </span>
    </button>
  );
}

// Push CH1: plain pulse blocks instead of ui/skeleton (cn -> tailwind-merge and ui/card) on the planner first screen.
function LoadingSkeleton() {
  return (
    <div className="flex flex-col h-full px-4 py-6">
      <div className="text-center mb-8">
        <div className="animate-pulse bg-muted w-14 h-14 rounded-full mx-auto mb-4" />
        <div className="animate-pulse bg-muted rounded-md h-8 w-32 mx-auto mb-2" />
        <div className="animate-pulse bg-muted rounded-md h-4 w-48 mx-auto" />
      </div>
      <div className="grid grid-cols-1 gap-3 min-[390px]:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3, 4, 5, 6, 7, 8].map(i => (
          <div key={i} className="animate-pulse bg-muted min-h-24 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
