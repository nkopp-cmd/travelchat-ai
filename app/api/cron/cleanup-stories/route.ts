import { NextRequest, NextResponse } from "next/server";
import { storySlideKeys, storySlidesBucket } from "@/lib/story-slides-r2";
import { isCronRequestAuthorized } from "@/lib/cron-auth";
import { createSupabaseAdmin } from "@/lib/supabase";
import { isPreviewStoryCandidate } from "@/lib/app-data/preview-story-candidate";
import { cleanupPreviewStories } from "@/lib/app-data/preview-story-cleanup";
import { appDataDb } from "@/lib/app-data/backend";
import { nowSeconds, purgeExpiredCheckins, type CheckinDb } from "@/lib/spots/here-now";

/**
 * GET /api/cron/cleanup-stories
 * Daily cron job to delete expired story slides from Supabase Storage.
 * Protected by CRON_SECRET header (set in Vercel environment).
 */
export async function GET(req: NextRequest) {
    if (!isCronRequestAuthorized(req)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (isPreviewStoryCandidate(req)) {
        try {
            const result = await cleanupPreviewStories();
            return NextResponse.json(result, {
                headers: { "Cache-Control": "no-store", "X-Localley-Data-Source": "d1-preview" },
            });
        } catch (error) {
            console.error("[CLEANUP_STORIES_PREVIEW] Cleanup failed", error);
            return NextResponse.json({ success: false, error: "Cleanup failed" }, { status: 500 });
        }
    }

    // Expired "here now" check-ins (spot live community item 3). Own try: a D1 fault never blocks the story cleanup.
    try {
        const purged = await purgeExpiredCheckins(appDataDb() as unknown as CheckinDb, nowSeconds());
        console.log(`[CLEANUP_STORIES] Expired check-ins removed: ${purged ?? "table not yet created"}`);
    } catch (error) {
        console.error("[CLEANUP_STORIES] Check-in purge failed:", error instanceof Error ? error.message : error);
    }

    try {
        const supabase = createSupabaseAdmin();
        const now = new Date().toISOString();

        // Find itineraries with expired story slides
        // story_slides->>'expires_at' is an ISO timestamp string
        const { data: expired, error: queryError } = await supabase
            .from("itineraries")
            .select("id, story_slides")
            .not("story_slides", "is", null)
            .lt("story_slides->>expires_at", now);

        if (queryError) {
            console.error("[CLEANUP_STORIES] Query error:", queryError);
            return NextResponse.json({
                success: false,
                error: "Query failed",
            }, { status: 500 });
        }

        if (!expired || expired.length === 0) {
            console.log("[CLEANUP_STORIES] No expired stories found");
            return NextResponse.json({ success: true, cleaned: 0 });
        }

        console.log(`[CLEANUP_STORIES] Found ${expired.length} expired story sets`);

        let cleanedCount = 0;
        let filesDeleted = 0;

        for (const item of expired) {
            const storySlides = item.story_slides as {
                slides: Record<string, string>;
            } | null;

            // R2 slides first: if they cannot be deleted, keep story_slides so the next run retries.
            const r2Keys = storySlideKeys(item.id, storySlides);
            if (r2Keys.length > 0) {
                const bucket = storySlidesBucket();
                try {
                    if (!bucket) throw new Error("STORY_MEDIA_R2 is not configured");
                    for (const key of r2Keys) await bucket.delete(key);
                    filesDeleted += r2Keys.length;
                } catch (r2Error) {
                    console.error(`[CLEANUP_STORIES] R2 delete error for ${item.id}:`, r2Error instanceof Error ? r2Error.message : r2Error);
                    continue;
                }
            }

            // Clear story_slides metadata
            const { error: updateError } = await supabase
                .from("itineraries")
                .update({ story_slides: null })
                .eq("id", item.id);

            if (updateError) {
                console.error(`[CLEANUP_STORIES] Update error for ${item.id}:`, updateError);
            } else {
                cleanedCount++;
            }
        }

        console.log(`[CLEANUP_STORIES] Cleaned ${cleanedCount} itineraries, deleted ${filesDeleted} files`);

        return NextResponse.json({
            success: true,
            cleaned: cleanedCount,
            filesDeleted,
            total: expired.length,
        });
    } catch (error) {
        console.error("[CLEANUP_STORIES] Error:", error);
        return NextResponse.json({
            success: false,
            error: "Cleanup failed",
        }, { status: 500 });
    }
}
