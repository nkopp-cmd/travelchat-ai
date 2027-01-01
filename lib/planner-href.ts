import { getCityByName } from "@/lib/cities";
import { PLANNER_URL_DAYS_MAX } from "@/lib/trips/planner-query";

/** Only public catalog names belong in a link, even when the source is a shared trip. */
export function freePlannerHref(city?: string | null, days?: number, pace?: "relaxed" | "moderate" | "active"): string {
  const name = typeof city === "string" && getCityByName(city.trim())?.name;
  if (!name) return "/itineraries/new";
  const params = new URLSearchParams({ city: name });
  if (days !== undefined && Number.isInteger(days) && days >= 1 && days <= PLANNER_URL_DAYS_MAX) {
    params.set("days", String(days));
    if (pace) params.set("pace", pace);
  }
  return `/itineraries/new?${params}`;
}
