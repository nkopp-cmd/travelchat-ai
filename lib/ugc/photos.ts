import "server-only";
import { checkPhoto } from "@/lib/community/photo-rules";
import { UGC_PHOTO_MAX_BYTES, UGC_PHOTO_SMALL_WIDTH, UGC_PHOTO_WIDTH, smallKey, ugcPhotoKey, type UgcScope } from "./rules";

// Spot room and review photos (item 5). The IMAGES binding re-encodes every upload to WebP and writes no EXIF, so
// GPS position and camera data never reach R2. Two sizes: UGC_PHOTO_WIDTH for the viewer, UGC_PHOTO_SMALL_WIDTH for
// lists. Both live in the COMMUNITY_MEDIA bucket (EU) under rooms/<messageId>/ or reviews/<reviewId>/.
type Output = { image(): ReadableStream; contentType(): string };
type Images = {
    input(stream: ReadableStream): { transform(options: { width: number; fit: "scale-down" }): { output(options: { format: "image/webp"; quality: number }): Promise<Output> } };
    info(stream: ReadableStream): Promise<{ width?: number; height?: number }>;
};
type Bucket = {
    put(key: string, value: ArrayBuffer, options: { httpMetadata: { contentType: string; cacheControl: string } }): Promise<unknown>;
    get(key: string): Promise<{ body: ReadableStream } | null>;
    delete(keys: string | string[]): Promise<void>;
};

function env(): { IMAGES?: Images; COMMUNITY_MEDIA?: Bucket } {
    return (globalThis as Record<symbol, { env?: { IMAGES?: Images; COMMUNITY_MEDIA?: Bucket } } | undefined>)[Symbol.for("__cloudflare-context__")]?.env ?? {};
}

export function ugcBucket(): Bucket | null {
    return env().COMMUNITY_MEDIA ?? null;
}

export type StoredPhoto = { key: string; w: number; h: number };
export type StoreResult = { ok: true; photo: StoredPhoto } | { ok: false; error: string };

async function encode(images: Images, bytes: ArrayBuffer, width: number): Promise<ArrayBuffer> {
    const stream = new Response(bytes).body as ReadableStream;
    const result = await images.input(stream).transform({ width, fit: "scale-down" }).output({ format: "image/webp", quality: 82 });
    return new Response(result.image()).arrayBuffer();
}

/** Check, strip and store one photo in two sizes. On any error nothing stays in R2. */
export async function storeUgcPhoto(file: File, scope: UgcScope, ownerId: string): Promise<StoreResult> {
    const verdict = checkPhoto(file.size, new Uint8Array(await file.slice(0, 16).arrayBuffer()), UGC_PHOTO_MAX_BYTES);
    if (!verdict.ok) return verdict;
    const { IMAGES, COMMUNITY_MEDIA } = env();
    if (!IMAGES || !COMMUNITY_MEDIA) return { ok: false, error: "Photo upload is not available right now." };
    const key = ugcPhotoKey(scope, ownerId, crypto.randomUUID());
    try {
        const original = await file.arrayBuffer();
        const [large, small] = await Promise.all([encode(IMAGES, original, UGC_PHOTO_WIDTH), encode(IMAGES, original, UGC_PHOTO_SMALL_WIDTH)]);
        const info = await IMAGES.info(new Response(large).body as ReadableStream);
        const w = Math.round(Number(info.width)), h = Math.round(Number(info.height));
        if (!(w >= 1 && w <= 10000 && h >= 1 && h <= 10000)) throw new Error("bad size");
        const httpMetadata = { contentType: "image/webp", cacheControl: "public, max-age=600" };
        await Promise.all([COMMUNITY_MEDIA.put(key, large, { httpMetadata }), COMMUNITY_MEDIA.put(smallKey(key), small, { httpMetadata })]);
        return { ok: true, photo: { key, w, h } };
    } catch (error) {
        console.error("[ugc] photo failed", error instanceof Error ? error.message : "unknown");
        await COMMUNITY_MEDIA.delete([key, smallKey(key)]).catch(() => undefined);
        return { ok: false, error: "We could not process this photo. Try another one." };
    }
}

/** Remove stored photos (both sizes), e.g. when the D1 insert after the upload fails. */
export async function deleteUgcPhotos(keys: string[]): Promise<void> {
    const bucket = ugcBucket();
    if (!bucket || !keys.length) return;
    await bucket.delete(keys.flatMap((key) => [key, smallKey(key)])).catch(() => undefined);
}
