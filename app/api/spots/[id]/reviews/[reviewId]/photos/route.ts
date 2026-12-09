import { NextRequest, NextResponse } from "next/server";
import { appDataDb } from "@/lib/app-data/backend";
import { auth } from "@/lib/auth/server";
import { isMissingTable, validSpotId } from "@/lib/spots/room";
import { REVIEW_PHOTOS_MAX, replaceReviewPhotos, validReviewId, type ReviewPhotoDb } from "@/lib/spots/review-photos";
import { deleteUgcPhotos } from "@/lib/ugc/photos";
import { readPhotoForm, storePhotoSet } from "@/lib/ugc/upload";

// POST multipart "photos" (0-6 files): replace the photo set of the caller's own review (item 5B).
const headers = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; reviewId: string }> }) {
    const { id, reviewId: rawReviewId } = await params;
    const spotId = id.toLowerCase(), reviewId = rawReviewId.toLowerCase();
    if (!validSpotId(spotId) || !validReviewId(reviewId)) return NextResponse.json({ error: "Not found" }, { status: 404, headers });
    const origin = request.headers.get("origin");
    if (!origin || origin !== request.nextUrl.origin) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    const { userId } = await auth(request.headers);
    if (!userId) return NextResponse.json({ error: "Sign in to add photos" }, { status: 401, headers });
    const form = await readPhotoForm(request, REVIEW_PHOTOS_MAX);
    if ("error" in form) return NextResponse.json({ error: form.error }, { status: 400, headers });
    try {
        const result = await replaceReviewPhotos(appDataDb() as unknown as ReviewPhotoDb, {
            spotId, reviewId, userId, now: new Date(), photoCount: form.photos.length,
            storePhotos: () => storePhotoSet(form.photos, "reviews", reviewId),
            dropPhotos: deleteUgcPhotos,
        });
        if (result.status === "missing") return NextResponse.json({ error: "Review not found" }, { status: 404, headers });
        if (result.status === "forbidden") return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
        if (result.status === "limited") return NextResponse.json({ error: "Wait a minute before you change the photos again." }, { status: 429, headers });
        if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 400, headers });
        await deleteUgcPhotos(result.removed);
        return NextResponse.json({ photos: result.photos }, { headers });
    } catch (error) {
        if (!isMissingTable(error)) console.error("[REVIEW_PHOTOS] failed", error instanceof Error ? error.message : "unknown");
        return NextResponse.json({ error: "Photos are not available right now" }, { status: 503, headers });
    }
}
