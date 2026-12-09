// Review photos (item 5B): the owner replaces the whole set (0-6 photos) in one call. The new set resets the AI
// review so the back-office job checks it again. A 60 s cooldown per review stops upload loops.
import { photoView, type PhotoView, type StoredPhoto } from "./room";

export const REVIEW_PHOTOS_MAX = 6;
export const REVIEW_PHOTO_COOLDOWN_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Statement { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results?: T[] }>; run(): Promise<unknown> }
export interface ReviewPhotoDb { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> }

export type ReplaceResult =
    | { status: "ok"; photos: PhotoView[]; removed: string[] }
    | { status: "missing" } | { status: "forbidden" } | { status: "limited" }
    | { status: "invalid"; error: string };

export function validReviewId(id: string): boolean {
    return UUID.test(id);
}

export async function replaceReviewPhotos(db: ReviewPhotoDb, input: {
    spotId: string; reviewId: string; userId: string; now: Date; photoCount: number;
    storePhotos: () => Promise<{ ok: true; photos: StoredPhoto[] } | { ok: false; error: string }>;
    dropPhotos: (keys: string[]) => Promise<void>;
}): Promise<ReplaceResult> {
    if (input.photoCount > REVIEW_PHOTOS_MAX) return { status: "invalid", error: `Add up to ${REVIEW_PHOTOS_MAX} photos.` };
    const review = await db.prepare("SELECT clerk_user_id, updated_at FROM spot_reviews WHERE id = ? AND spot_id = ?")
        .bind(input.reviewId, input.spotId).first<{ clerk_user_id: string; updated_at: string | null }>();
    if (!review) return { status: "missing" };
    if (review.clerk_user_id !== input.userId) return { status: "forbidden" };
    const old = (await db.prepare("SELECT r2_key FROM spot_review_images WHERE review_id = ?").bind(input.reviewId)
        .all<{ r2_key: string }>()).results?.map((row) => row.r2_key) ?? [];
    const last = review.updated_at ? Date.parse(review.updated_at) : NaN;
    if (old.length && Number.isFinite(last) && input.now.getTime() - last < REVIEW_PHOTO_COOLDOWN_MS) return { status: "limited" };
    let stored: StoredPhoto[] = [];
    if (input.photoCount > 0) {
        const result = await input.storePhotos();
        if (!result.ok) return { status: "invalid", error: result.error };
        stored = result.photos;
    }
    try {
        await db.batch([
            db.prepare("DELETE FROM spot_review_images WHERE review_id = ?").bind(input.reviewId),
            ...stored.map((photo, position) => db.prepare("INSERT INTO spot_review_images (review_id, position, r2_key, w, h) VALUES (?, ?, ?, ?, ?)")
                .bind(input.reviewId, position, photo.key, photo.w, photo.h)),
            db.prepare("UPDATE spot_reviews SET updated_at = ?, ai_reviewed_at = NULL, ai_verdict = NULL, ai_reason = NULL WHERE id = ?")
                .bind(input.now.toISOString(), input.reviewId),
        ]);
    } catch (error) {
        await input.dropPhotos(stored.map((photo) => photo.key));
        throw error;
    }
    return { status: "ok", photos: stored.map((photo, position) => photoView(position, photo.key, photo.w, photo.h)), removed: old };
}

/** Visible photos of the given reviews (max 100 ids, one statement). */
export async function reviewPhotos(db: Pick<ReviewPhotoDb, "prepare">, reviewIds: string[]): Promise<Map<string, PhotoView[]>> {
    const map = new Map<string, PhotoView[]>();
    const ids = reviewIds.filter(validReviewId).slice(0, 100);
    if (!ids.length) return map;
    const { results } = await db.prepare(
        `SELECT review_id, position, r2_key, w, h FROM spot_review_images WHERE hidden = 0 AND review_id IN (${ids.map(() => "?").join(",")}) ORDER BY position`,
    ).bind(...ids).all<{ review_id: string; position: number; r2_key: string; w: number; h: number }>();
    for (const row of results ?? []) {
        const list = map.get(row.review_id) ?? [];
        list.push(photoView(row.position, row.r2_key, row.w, row.h));
        map.set(row.review_id, list);
    }
    return map;
}
