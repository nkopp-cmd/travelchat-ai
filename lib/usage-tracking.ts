import { createSupabaseAdmin } from "@/lib/supabase";
import { periodStart } from "@/lib/app-data/d1-rpc";
import { hasSubscriptionAccess, SubscriptionTier, TIER_CONFIGS } from "@/lib/subscription";
import { isBetaMode, isEarlyAdopter } from "@/lib/early-adopters";
import { unstable_cache } from "next/cache";
import { cacheConfig, cacheKeys } from "@/lib/cache";
import { isLifetimePremiumEmail } from "@/lib/lifetime-premium";

export type UsageType =
    | "itineraries_created"
    | "chat_messages"
    | "stories_created"
    | "ai_images_generated"
    | "spots_saved";

export type PeriodType = "daily" | "weekly" | "monthly";

interface UsageCheckResult {
    allowed: boolean;
    currentUsage: number;
    limit: number;
    remaining: number;
    periodType: PeriodType;
    periodResetAt: string;
}

/**
 * Result from atomic check-and-increment operation
 */
interface AtomicUsageResult {
    allowed: boolean;
    newCount: number;
    wasAtLimit: boolean;
    periodStart?: string;
}

// Map usage type to limit key and period
const usageTypeConfig: Record<UsageType, { limitKey: keyof typeof TIER_CONFIGS.free.limits; periodType: PeriodType }> = {
    itineraries_created: { limitKey: "itinerariesPerMonth", periodType: "monthly" },
    chat_messages: { limitKey: "chatMessagesPerDay", periodType: "daily" },
    stories_created: { limitKey: "storiesPerWeek", periodType: "weekly" },
    ai_images_generated: { limitKey: "aiImagesPerMonth", periodType: "monthly" },
    spots_saved: { limitKey: "savedSpotsLimit", periodType: "monthly" },
};

// Get period start date based on period type (exported for the quota property tests)
export function getPeriodStart(periodType: PeriodType, at: Date = new Date()): string {
    const now = new Date(at.getTime());

    switch (periodType) {
        case "daily":
            return now.toISOString().split("T")[0];
        case "weekly": {
            const day = now.getDay();
            const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday start
            const weekStart = new Date(now.setDate(diff));
            return weekStart.toISOString().split("T")[0];
        }
        case "monthly":
            return new Date(now.getFullYear(), now.getMonth(), 1)
                .toISOString()
                .split("T")[0];
    }
}

// Get period end date (for reset display)
export function getPeriodEnd(periodType: PeriodType, at: Date = new Date()): string {
    const now = new Date(at.getTime());

    switch (periodType) {
        case "daily":
            return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().split("T")[0];
        case "weekly": {
            const day = now.getDay();
            const diff = now.getDate() - day + (day === 0 ? 1 : 8); // Next Monday
            const weekEnd = new Date(now.setDate(diff));
            return weekEnd.toISOString().split("T")[0];
        }
        case "monthly":
            return new Date(now.getFullYear(), now.getMonth() + 1, 1)
                .toISOString()
                .split("T")[0];
    }
}

// Check if usage is allowed for a given tier
export async function checkUsageLimit(
    clerkUserId: string,
    usageType: UsageType,
    tier: SubscriptionTier = "free"
): Promise<UsageCheckResult> {
    const config = usageTypeConfig[usageType];
    const limit = TIER_CONFIGS[tier].limits[config.limitKey];
    const periodStart = getPeriodStart(config.periodType);
    const periodResetAt = getPeriodEnd(config.periodType);

    const supabase = createSupabaseAdmin();

    // Get current usage
    const { data } = await supabase
        .from("usage_tracking")
        .select("count")
        .eq("clerk_user_id", clerkUserId)
        .eq("usage_type", usageType)
        .eq("period_type", config.periodType)
        .eq("period_start", periodStart)
        .single();

    const currentUsage = data?.count || 0;
    const remaining = Math.max(0, limit - currentUsage);

    return {
        allowed: currentUsage < limit,
        currentUsage,
        limit,
        remaining,
        periodType: config.periodType,
        periodResetAt,
    };
}

const deniedAtomicUsage = (): AtomicUsageResult => ({ allowed: false, newCount: 0, wasAtLimit: true });

// PostgreSQL INTEGER arguments must never receive Infinity, fractions or negative credits.
function validUsageInteger(value: number, minimum: number): boolean {
    return Number.isSafeInteger(value) && value >= minimum && value <= 2_147_483_647;
}

export function parseAtomicUsage(data: unknown, limit: number): AtomicUsageResult {
    const row = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
    if (!row || typeof row !== "object" || typeof row.allowed !== "boolean"
        || !validUsageInteger(row.new_count, 0) || typeof row.was_at_limit !== "boolean"
        || (row.allowed && (row.new_count > limit || row.was_at_limit))) {
        console.error("[usage-tracking] Invalid atomic reservation response");
        return deniedAtomicUsage();
    }
    return {
        allowed: row.allowed, newCount: row.new_count, wasAtLimit: row.was_at_limit,
        ...(row.allowed && typeof row.period_start === "string" ? { periodStart: row.period_start } : {}),
    };
}

/** Reserve exactly one unit using the installed weighted atomic RPC. Never retry as a separate write. */
export async function atomicCheckAndIncrement(
    clerkUserId: string,
    usageType: UsageType,
    limit: number
): Promise<AtomicUsageResult> {
    if (!validUsageInteger(limit, 0)) return deniedAtomicUsage();
    const config = usageTypeConfig[usageType];
    const supabase = createSupabaseAdmin();
    const { data, error } = await supabase.rpc("check_and_increment_usage_weighted", {
        p_clerk_user_id: clerkUserId,
        p_usage_type: usageType,
        p_period_type: config.periodType,
        p_limit: limit,
        p_amount: 1,
    });
    if (error) {
        console.error("[usage-tracking] Atomic unit reservation failed:", error);
        return deniedAtomicUsage();
    }
    return parseAtomicUsage(data, limit);
}

/** Failed paid calls that are given back per user, usage type and period. Later failures stay counted. */
export const FAILED_CALLS_GIVEN_BACK = 5;

/**
 * Give the units of a failed call back: the customer got nothing for them. The database keeps a separate count of
 * give-backs, so a loop of failing calls still ends (limit + FAILED_CALLS_GIVEN_BACK paid calls in a period).
 * `takenAt` is the time of the reservation: a call that fails after midnight lowers the period it was counted in.
 * Never throws, so it cannot hide the error of the call.
 */
export async function giveBackUsage(clerkUserId: string, usageType: UsageType, takenAt: Date, amount: number = 1): Promise<void> {
    try {
        const { periodType } = usageTypeConfig[usageType];
        const { error } = await createSupabaseAdmin().rpc("give_back_usage", {
            p_clerk_user_id: clerkUserId,
            p_usage_type: usageType,
            p_period_type: periodType,
            p_period_start: periodStart(periodType, takenAt),
            p_amount: amount,
            p_cap: FAILED_CALLS_GIVEN_BACK,
        });
        if (error) console.error("[usage-tracking] Give-back failed:", error);
    } catch (error) {
        console.error("[usage-tracking] Give-back failed:", error);
    }
}

/**
 * Increment usage counter (legacy - prefer atomicCheckAndIncrement)
 * Uses the atomic DB function to prevent race conditions.
 */
export async function incrementUsage(
    clerkUserId: string,
    usageType: UsageType,
    _amount: number = 1  // Ignored - DB function always increments by 1
): Promise<{ success: boolean; newCount: number }> {
    const config = usageTypeConfig[usageType];
    const supabase = createSupabaseAdmin();

    // Use the atomic DB function
    const { data, error } = await supabase.rpc("increment_usage", {
        p_clerk_user_id: clerkUserId,
        p_usage_type: usageType,
        p_period_type: config.periodType,
    });

    if (error) {
        console.error("Error incrementing usage:", error);
        return { success: false, newCount: 0 };
    }

    return { success: true, newCount: data || 0 };
}

/**
 * Get user's subscription tier from database (uncached - for internal use)
 * Respects beta mode, lifetime premium, and early adopter status
 */
async function fetchUserTier(clerkUserId: string): Promise<SubscriptionTier> {
    // Beta mode - everyone gets premium
    if (isBetaMode()) {
        return "premium";
    }

    // A mutable Source profile email is not an authority to grant paid access.
    // Both approved owner IDs remain in the existing server allowlist.
    const lifetimeOwnerIds = (process.env.ADMIN_USER_IDS || "").split(",").map(id => id.trim()).filter(Boolean);
    if (lifetimeOwnerIds.includes(clerkUserId)) {
        const supabase = createSupabaseAdmin();
        const { data: userData } = await supabase
            .from("users")
            .select("email")
            .eq("clerk_id", clerkUserId)
            .single();

        if (isLifetimePremiumEmail(userData?.email)) {
            return "premium";
        }
    }

    // Check if user is an early adopter (first 100 users get premium)
    // Note: isEarlyAdopter is already cached separately
    const earlyAdopter = await isEarlyAdopter(clerkUserId);
    if (earlyAdopter) {
        return "premium";
    }

    // Fall back to checking subscription in database
    const supabase = createSupabaseAdmin();

    const { data } = await supabase
        .from("subscriptions")
        .select("tier, status")
        .eq("clerk_user_id", clerkUserId)
        .single();

    // Only return paid tier if subscription is active
    if (data && hasSubscriptionAccess(data.status)) {
        return data.tier as SubscriptionTier;
    }

    return "free";
}

/**
 * Get user's subscription tier (cached)
 * Uses Next.js unstable_cache with 1 minute TTL
 *
 * Cache is invalidated when:
 * - Subscription changes (via webhook calling invalidateUserCache)
 * - Early adopter status changes
 * - TTL expires
 */
/** Fresh server authority for paid mutations; no browser or checkout query grants access. */
export async function getFreshUserTier(clerkUserId: string): Promise<SubscriptionTier> { return fetchUserTier(clerkUserId); }

export async function getUserTier(clerkUserId: string): Promise<SubscriptionTier> {
    const cachedFetch = unstable_cache(
        () => fetchUserTier(clerkUserId),
        [...cacheKeys.userTier(clerkUserId), "owner-authority-v1"],
        {
            revalidate: cacheConfig.userTier.revalidate,
            tags: [...cacheConfig.userTier.tags, `user-tier:${clerkUserId}`],
        }
    );
    return cachedFetch();
}

/**
 * Combined check and track for API endpoints.
 * NOTE: This only CHECKS usage, it does NOT increment.
 * Use checkAndIncrementUsage() for the atomic check+increment pattern.
 */
export async function checkAndTrackUsage(
    clerkUserId: string,
    usageType: UsageType
): Promise<{
    allowed: boolean;
    usage: UsageCheckResult;
    tier: SubscriptionTier;
}> {
    const tier = await getUserTier(clerkUserId);
    const usage = await checkUsageLimit(clerkUserId, usageType, tier);

    return {
        allowed: usage.allowed,
        usage,
        tier,
    };
}

/**
 * ATOMIC check AND increment for API endpoints.
 * This is the preferred method - it prevents race conditions by doing
 * the limit check and increment in a single database transaction.
 *
 * Use this instead of checkAndTrackUsage() + trackSuccessfulUsage().
 */
export async function checkAndIncrementUsage(
    clerkUserId: string,
    usageType: UsageType
): Promise<{
    allowed: boolean;
    usage: UsageCheckResult;
    tier: SubscriptionTier;
    periodStart?: string;
}> {
    const tier = await getUserTier(clerkUserId);
    const config = usageTypeConfig[usageType];
    const limit = TIER_CONFIGS[tier].limits[config.limitKey];

    // Atomic check and increment in one DB transaction
    const result = await atomicCheckAndIncrement(clerkUserId, usageType, limit);

    const usage: UsageCheckResult = {
        allowed: result.allowed,
        currentUsage: result.newCount,
        limit,
        remaining: Math.max(0, limit - result.newCount),
        periodType: config.periodType,
        periodResetAt: getPeriodEnd(config.periodType),
    };

    return {
        allowed: result.allowed,
        usage,
        tier,
        periodStart: result.periodStart,
    };
}

/**
 * ATOMIC check AND weighted increment for API endpoints.
 * Increments by `amount` credits instead of always 1.
 * Used for AI image generation where different models cost different credits.
 *
 * Missing or failed atomic reservations deny the request without a downgraded write.
 */
export async function checkAndIncrementUsageWeighted(
    clerkUserId: string,
    usageType: UsageType,
    amount: number = 1
): Promise<{
    allowed: boolean;
    usage: UsageCheckResult;
    tier: SubscriptionTier;
}> {
    const tier = await getUserTier(clerkUserId);
    const config = usageTypeConfig[usageType];
    const limit = TIER_CONFIGS[tier].limits[config.limitKey];

    let result = deniedAtomicUsage();
    if (validUsageInteger(amount, 1) && validUsageInteger(limit, 0)) {
        const supabase = createSupabaseAdmin();
        const { data, error } = await supabase.rpc("check_and_increment_usage_weighted", {
            p_clerk_user_id: clerkUserId,
            p_usage_type: usageType,
            p_period_type: config.periodType,
            p_limit: limit,
            p_amount: amount,
        });
        if (error) {
            console.error("[usage-tracking] Weighted reservation failed:", error);
        } else {
            result = parseAtomicUsage(data, limit);
        }
    }

    const usage: UsageCheckResult = {
        allowed: result.allowed,
        currentUsage: result.newCount,
        limit,
        remaining: Math.max(0, limit - result.newCount),
        periodType: config.periodType,
        periodResetAt: getPeriodEnd(config.periodType),
    };

    return { allowed: result.allowed, usage, tier };
}

/**
 * Track usage after successful operation (legacy pattern).
 * Prefer using checkAndIncrementUsage() which does this atomically.
 */
export async function trackSuccessfulUsage(
    clerkUserId: string,
    usageType: UsageType
): Promise<void> {
    await incrementUsage(clerkUserId, usageType);
}
