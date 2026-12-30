import { LazyToastAction } from "@/components/ui/toast-action-lazy";

/**
 * The toast for a save that the plan limit refused (429 limit_exceeded), else null. Before, the buttons said "Error.
 * Please try again", so a visitor who used the free list to the end never learned why, or that a plan keeps more.
 */
export function saveLimitToast(data: unknown, openPlans: () => void) {
    const error = (data as { error?: { code?: unknown; details?: { limit?: unknown } } } | null)?.error;
    if (error?.code !== "limit_exceeded") return null;
    const limit = Number(error.details?.limit);
    return {
        title: "Your saved list is full",
        description: `${limit > 0 ? `Your plan keeps ${limit} saved spots. ` : ""}Remove a spot, or choose a plan that keeps more.`,
        action: <LazyToastAction altText="See plans" onClick={openPlans}>See plans</LazyToastAction>,
    };
}
