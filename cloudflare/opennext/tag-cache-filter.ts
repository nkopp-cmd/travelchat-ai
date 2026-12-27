import { softTagFilter } from "@opennextjs/cloudflare/overrides/tag-cache/tag-cache-filter";

/**
 * Public-list tags that never reach the D1 tag database (WEUR, one network trip per data-cache read).
 * Nothing real invalidates them: 0 tag writes in the 30 days to 2026-12-25, while the promoter script added spots
 * straight to D1. These lists refresh on their own `revalidate` timer (5 min to 1 h).
 * The filter also drops WRITES, so revalidateTag("spots") in the admin and social-submission routes only takes
 * effect again after its tag is removed from this list.
 */
export const TIMER_ONLY_TAGS: ReadonlySet<string> = new Set(["spots", "cities", "weekly-social-trends"]);

/**
 * A deny list on purpose: an unknown or new tag still reaches D1. The per-user tags ("user-tier", "user-tier:<id>",
 * "subscription", "subscription:<id>") must always pass, or a customer who pays or cancels keeps the old tier.
 * Path tags ("_N_T_...") are dropped because the app never calls revalidatePath.
 */
export function reachesTagDatabase(input: Parameters<typeof softTagFilter>[0]): boolean {
  return softTagFilter(input) && !TIMER_ONLY_TAGS.has(typeof input === "string" ? input : input.tag);
}
