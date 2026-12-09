import "server-only";
import { deleteUgcPhotos, storeUgcPhoto, type StoredPhoto } from "./photos";
import type { UgcScope } from "./rules";

// Shared request parsing and storage for room and review photos (item 5B).

export type PhotoForm = { body: unknown; photos: File[] } | { error: string };

/** JSON {body} or multipart (field "body", files "photos"). Empty file inputs are ignored. */
export async function readPhotoForm(request: Request, max: number): Promise<PhotoForm> {
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) {
        const json = await request.json().catch(() => null) as { body?: unknown } | null;
        return { body: json?.body, photos: [] };
    }
    const form = await request.formData().catch(() => null);
    if (!form) return { error: "Bad form" };
    const photos = form.getAll("photos").filter((item): item is File => typeof item !== "string" && item.size > 0);
    if (photos.length > max) return { error: `Add up to ${max} photos.` };
    const body = form.get("body");
    return { body: typeof body === "string" ? body : null, photos };
}

/** Store every photo (both sizes). If one fails, the ones already stored are removed again. */
export async function storePhotoSet(files: File[], scope: UgcScope, ownerId: string):
    Promise<{ ok: true; photos: StoredPhoto[] } | { ok: false; error: string }> {
    const results = await Promise.all(files.map((file) => storeUgcPhoto(file, scope, ownerId)));
    const failed = results.find((result) => !result.ok);
    if (failed && !failed.ok) {
        await deleteUgcPhotos(results.flatMap((result) => (result.ok ? [result.photo.key] : [])));
        return { ok: false, error: failed.error };
    }
    return { ok: true, photos: results.map((result) => (result as { ok: true; photo: StoredPhoto }).photo) };
}
