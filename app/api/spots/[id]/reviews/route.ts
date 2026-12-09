import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdmin } from "@/lib/supabase";
import { appDataConfigured } from "@/lib/app-data/configured";
import { readProductionReviewsForPreview } from "@/lib/source-public-reviews";
import { Errors, handleApiError, apiError, ErrorCodes } from "@/lib/api-errors";
import { appDataDb } from "@/lib/app-data/backend";
import { reviewPhotos, type ReviewPhotoDb } from "@/lib/spots/review-photos";
import type { PhotoView } from "@/lib/spots/room";
import { reviewTextProblem } from "@/lib/spots/review-guard";
import { parseReviewInput, REVIEW_TEXT_MAX, REVIEW_TEXT_MIN, type ReviewInput } from "@/lib/spots/review-rules";
import { assertPreviewReviewUser, createPreviewSpotReview, isPreviewSpotReviewCandidate,
    previewSpotReviews } from "@/lib/app-data/preview-spot-reviews";

const candidateHeaders = { "Cache-Control": "no-store", "X-Localley-Data-Source": "d1-preview" };

interface ReviewWithUser {
    id: string;
    rating: number;
    comment: string | null;
    visit_date: string | null;
    helpful_count: number;
    created_at: string;
    clerk_user_id: string;
    user: {
        name: string | null;
        avatar_url: string | null;
    } | null;
    user_voted?: boolean;
    photos: PhotoView[];
}

// sort/limit/offset from the query string; null = invalid (400). A bad value used to reach range() and give a 500.
function parseReviewQuery(q: URLSearchParams): { sort: string; limit: number; offset: number } | null {
    const sort = q.get("sort") || "recent";
    const limit = q.get("limit") === null ? 20 : Number(q.get("limit"));
    const offset = q.get("offset") === null ? 0 : Number(q.get("offset"));
    if (!/^(recent|helpful|highest|lowest)$/.test(sort)
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
        || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) return null;
    return { sort, limit, offset };
}

// GET - Fetch reviews for a spot
export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id: spotId } = await params;
        const { userId } = await auth();
        const reviewQuery = parseReviewQuery(request.nextUrl.searchParams);
        if (isPreviewSpotReviewCandidate(request)) {
            if (!reviewQuery) return NextResponse.json({ error: "Invalid review query" }, { status: 400, headers: candidateHeaders });
            const { sort, limit, offset } = reviewQuery;
            try {
                return NextResponse.json(await previewSpotReviews(spotId, userId, sort, limit, offset),
                    { headers: candidateHeaders });
            } catch (error) {
                console.error("[PREVIEW_SPOT_REVIEWS] D1 unavailable", error);
                return NextResponse.json({ error: "Reviews unavailable" }, { status: 503, headers: candidateHeaders });
            }
        }
        if (!appDataConfigured()) return readProductionReviewsForPreview(request, spotId);
        // Public review output is projected here; raw review tables deny anonymous SELECT.
        const supabase = createSupabaseAdmin();

        if (!reviewQuery) return Errors.validationError("Invalid review query");
        const { sort: sortBy, limit, offset } = reviewQuery;

        // Build query
        let query = supabase
            .from("spot_reviews")
            .select(`
                id,
                rating,
                comment,
                visit_date,
                helpful_count,
                created_at,
                clerk_user_id
            `)
            .eq("spot_id", spotId)
            .eq("hidden", 0);

        // Apply sorting
        switch (sortBy) {
            case "helpful":
                query = query.order("helpful_count", { ascending: false });
                break;
            case "highest":
                query = query.order("rating", { ascending: false });
                break;
            case "lowest":
                query = query.order("rating", { ascending: true });
                break;
            case "recent":
            default:
                query = query.order("created_at", { ascending: false });
                break;
        }

        query = query.range(offset, offset + limit - 1);

        const { data: reviews, error } = await query;

        if (error) {
            console.error("Error fetching reviews:", error);
            return Errors.databaseError();
        }

        // Reviews store Clerk IDs without a users FK; resolve public names separately.
        const authors = new Map<string, string | null>();
        if (reviews && reviews.length > 0) {
            const { data: users, error: usersError } = await createSupabaseAdmin()
                .from("users")
                .select("clerk_id, username")
                .in("clerk_id", [...new Set(reviews.map((r) => r.clerk_user_id))]);
            if (usersError) {
                console.error("Error fetching review authors:", usersError);
                return Errors.databaseError();
            }
            for (const user of users || []) authors.set(user.clerk_id, user.username);
        }

        // Get user's votes if authenticated
        let userVotes: string[] = [];
        if (userId && reviews && reviews.length > 0) {
            const reviewIds = reviews.map((r) => r.id);
            const { data: votes, error: votesError } = await supabase
                .from("review_helpful_votes")
                .select("review_id")
                .eq("clerk_user_id", userId)
                .in("review_id", reviewIds);

            if (votesError) {
                console.error("Error fetching review votes:", votesError);
                return Errors.databaseError();
            }
            userVotes = (votes || []).map((v) => v.review_id);
        }

        // Get total count for pagination
        const { count, error: countError } = await supabase
            .from("spot_reviews")
            .select("*", { count: "exact", head: true })
            .eq("spot_id", spotId)
            .eq("hidden", 0);

        if (countError) {
            console.error("Error counting reviews:", countError);
            return Errors.databaseError();
        }

        // Get spot rating stats
        const { data: stats, error: statsError } = await supabase
            .from("spot_reviews")
            .select("rating")
            .eq("spot_id", spotId)
            .eq("hidden", 0);

        if (statsError) {
            console.error("Error fetching review ratings:", statsError);
            return Errors.databaseError();
        }

        const ratingDistribution = [0, 0, 0, 0, 0];
        let totalRating = 0;
        (stats || []).forEach((s) => {
            ratingDistribution[s.rating - 1]++;
            totalRating += s.rating;
        });

        const averageRating = stats && stats.length > 0
            ? totalRating / stats.length
            : 0;

        // Review photos live in D1 only (0052); without them the list still works.
        let photos = new Map<string, PhotoView[]>();
        try {
            photos = await reviewPhotos(appDataDb() as unknown as ReviewPhotoDb, (reviews || []).map((r) => r.id));
        } catch {
            photos = new Map();
        }

        // Format response
        const formattedReviews: ReviewWithUser[] = (reviews || []).map((review) => {
            return {
                id: review.id,
                rating: review.rating,
                comment: review.comment,
                visit_date: review.visit_date,
                helpful_count: review.helpful_count,
                created_at: review.created_at,
                clerk_user_id: review.clerk_user_id,
                user: authors.has(review.clerk_user_id) ? {
                    name: authors.get(review.clerk_user_id) ?? null,
                    avatar_url: null,
                } : null,
                user_voted: userVotes.includes(review.id),
                photos: photos.get(review.id) ?? [],
            };
        });

        return NextResponse.json({
            reviews: formattedReviews,
            total: count || 0,
            averageRating: Math.round(averageRating * 10) / 10,
            ratingDistribution,
        });
    } catch (error) {
        return handleApiError(error, "reviews-get");
    }
}

// POST - Create a new review
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return Errors.unauthorized();
        }

        const { id: spotId } = await params;
        if (isPreviewSpotReviewCandidate(request)) {
            const input = parseReviewInput(await request.json().catch(() => null));
            if (!input) return NextResponse.json({ error: "Invalid review" }, { status: 400, headers: candidateHeaders });
            try {
                await assertPreviewReviewUser(userId);
                const result = await createPreviewSpotReview(spotId, userId, input as ReviewInput);
                if (result.state === "missing") return NextResponse.json({ error: "Spot not found" },
                    { status: 404, headers: candidateHeaders });
                if (result.state === "duplicate") return NextResponse.json({ error: "You already reviewed this spot" },
                    { status: 409, headers: candidateHeaders });
                return NextResponse.json(result.review, { status: 201, headers: candidateHeaders });
            } catch (error) {
                console.error("[PREVIEW_SPOT_REVIEWS] D1 unavailable", error);
                return NextResponse.json({ error: "Reviews unavailable" }, { status: 503, headers: candidateHeaders });
            }
        }
        const input = parseReviewInput(await request.json().catch(() => null)) as ReviewInput | null;
        if (!input) {
            return Errors.validationError(`Give 1-5 stars and ${REVIEW_TEXT_MIN}-${REVIEW_TEXT_MAX} characters of text`);
        }
        const problem = await reviewTextProblem(input.comment);
        if (problem) return Errors.validationError(problem);

        const supabase = await createSupabaseServerClient();

        // Check if user already reviewed this spot
        const { data: existing } = await supabase
            .from("spot_reviews")
            .select("id")
            .eq("spot_id", spotId)
            .eq("clerk_user_id", userId)
            .single();

        if (existing) {
            return apiError(ErrorCodes.CONFLICT, "You already reviewed this spot");
        }

        // Create review
        const { data: review, error } = await supabase
            .from("spot_reviews")
            .insert({
                spot_id: spotId,
                clerk_user_id: userId,
                rating: input.rating,
                comment: input.comment,
                visit_date: input.visitDate,
            })
            .select()
            .single();

        if (error) {
            console.error("Error creating review:", error);
            return Errors.databaseError();
        }

        // Update spot stats
        await updateSpotStats(spotId);

        return NextResponse.json(review, { status: 201 });
    } catch (error) {
        return handleApiError(error, "reviews-create");
    }
}

// Helper function to update spot stats
async function updateSpotStats(spotId: string) {
    const supabase = createSupabaseAdmin();
    const { data: stats, error: statsError } = await supabase
        .from("spot_reviews")
        .select("rating")
        .eq("spot_id", spotId)
        .eq("hidden", 0);
    if (statsError) throw new Error("Spot statistics read failed");

    const count = stats?.length || 0;
    const avg = count > 0
        ? stats!.reduce((sum, s) => sum + s.rating, 0) / count
        : 0;

    const { data: updated, error: updateError } = await supabase
        .from("spots")
        .update({
            review_count: count,
            average_rating: Math.round(avg * 10) / 10,
        })
        .eq("id", spotId)
        .select("id")
        .maybeSingle();
    if (updateError || !updated) throw new Error("Spot statistics update failed");
}
