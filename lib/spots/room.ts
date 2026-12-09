// Spot room chat (shared/plans/localley-spot-live-community.md item 4, table spot_messages from 0052).
// D1 is the record; the SpotRoom Durable Object (Worker localley-spot-room) only pushes new messages to open
// sockets. Posting needs a session; each account may post ROOM_LIMIT messages per ROOM_WINDOW_S seconds.
// Only the author's first name is stored with a message (author_name), never an email or a position.
// Item 5: up to ROOM_PHOTOS_MAX photos per message (spot_message_images), PHOTOS_PER_DAY per account; the text
// passes textProblem (spam words, links only after 7 days). A message may be photos only.
import { smallKey, textProblem } from "@/lib/ugc/rules";

export const ROOM_PAGE = 50;
export const ROOM_LIMIT = 20;
export const ROOM_WINDOW_S = 10 * 60;
export const ROOM_BODY_MAX = 1000;
export const ROOM_PHOTOS_MAX = 4;
export const PHOTOS_PER_DAY = 30;
const SPOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// C0/C1 controls except tab and newline, plus bidi overrides that can disguise text.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

interface Statement { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results?: T[] }>; run(): Promise<unknown> }
export interface RoomDb { prepare(sql: string): Statement }

export interface PhotoView { position: number; src: string; small: string; w: number; h: number }
export interface StoredPhoto { key: string; w: number; h: number }
export interface RoomMessage { id: string; author: string; body: string; createdAt: string; photos: PhotoView[] }
export type RoomList = { status: "ok"; messages: RoomMessage[] } | { status: "unavailable" };
export type PostResult =
    | { status: "ok"; message: RoomMessage }
    | { status: "invalid"; error: string }
    | { status: "limited" };

export function validSpotId(id: string): boolean {
    return SPOT_ID.test(id);
}

export function isMissingTable(error: unknown): boolean {
    return /no such table/i.test(error instanceof Error ? error.message : String(error));
}

/** Trim, drop control and bidi characters, collapse 3+ blank lines. Returns null when nothing is left or too long. */
export function cleanBody(raw: unknown, allowEmpty = false): string | null {
    if (raw == null && allowEmpty) return "";
    if (typeof raw !== "string") return null;
    const body = raw.replace(/\r\n?/g, "\n").replace(UNSAFE, "").replace(/\n{3,}/g, "\n\n").trim();
    return body.length >= (allowEmpty ? 0 : 1) && body.length <= ROOM_BODY_MAX ? body : null;
}

export function photoView(position: number, key: string, w: number, h: number): PhotoView {
    return { position, src: `/api/ugc/media/${key}`, small: `/api/ugc/media/${smallKey(key)}`, w, h };
}

/** First name plus last initial, max 40 chars; "Traveller" when the account has no name. */
export function authorName(firstName: string | null | undefined, lastName: string | null | undefined): string {
    const first = (firstName ?? "").replace(UNSAFE, "").trim().slice(0, 32);
    const initial = (lastName ?? "").replace(UNSAFE, "").trim().slice(0, 1);
    if (!first) return "Traveller";
    return initial ? `${first} ${initial.toUpperCase()}.` : first;
}

interface Row { id: string; author_name: string; body: string; created_at: string }
interface ImageRow { message_id: string; position: number; r2_key: string; w: number; h: number }

const PAGE_IDS = "SELECT id FROM spot_messages WHERE spot_id = ? AND hidden = 0 ORDER BY created_at DESC LIMIT ?";

/** The newest ROOM_PAGE visible messages, oldest first (chat order), with their visible photos. */
export async function listRoom(db: RoomDb, spotId: string): Promise<RoomList> {
    const [{ results }, images] = await Promise.all([
        db.prepare("SELECT id, author_name, body, created_at FROM spot_messages WHERE spot_id = ? AND hidden = 0 ORDER BY created_at DESC LIMIT ?")
            .bind(spotId, ROOM_PAGE).all<Row>(),
        db.prepare(`SELECT message_id, position, r2_key, w, h FROM spot_message_images WHERE hidden = 0 AND message_id IN (${PAGE_IDS}) ORDER BY position`)
            .bind(spotId, ROOM_PAGE).all<ImageRow>(),
    ]);
    const photos = new Map<string, PhotoView[]>();
    for (const row of images.results ?? []) {
        const list = photos.get(row.message_id) ?? [];
        list.push(photoView(row.position, row.r2_key, row.w, row.h));
        photos.set(row.message_id, list);
    }
    const messages = (results ?? []).map((row) => ({
        id: row.id, author: row.author_name, body: row.body, createdAt: row.created_at, photos: photos.get(row.id) ?? [],
    }));
    // A photo-only message whose photos were all hidden has nothing left to show.
    return { status: "ok", messages: messages.filter((m) => m.body || m.photos.length).reverse() };
}

type StoreResult = { ok: true; photos: StoredPhoto[] } | { ok: false; error: string };

export interface PostInput {
    spotId: string; userId: string; author: string; body: unknown; now: Date; id: string;
    /** Account creation time (ms) for the link rule; undefined = treat as a new account. */
    accountCreatedAt?: number | null;
    /** Number of photos in the request; storePhotos runs only after every check passed. */
    photoCount?: number;
    storePhotos?: () => Promise<StoreResult>;
    dropPhotos?: (keys: string[]) => Promise<void>;
}

/** Photos the account attached to room messages in the last 24 h. */
export async function photosToday(db: RoomDb, userId: string, now: Date): Promise<number> {
    const since = new Date(now.getTime() - 86_400_000).toISOString();
    const row = await db.prepare(
        "SELECT count(*) AS n FROM spot_message_images i JOIN spot_messages m ON m.id = i.message_id WHERE m.user_id = ? AND m.created_at > ?",
    ).bind(userId, since).first<{ n: number }>();
    return Number(row?.n ?? 0);
}

export async function postRoomMessage(db: RoomDb, input: PostInput): Promise<PostResult> {
    const photoCount = input.photoCount ?? 0;
    if (photoCount > ROOM_PHOTOS_MAX) return { status: "invalid", error: `Add up to ${ROOM_PHOTOS_MAX} photos.` };
    const body = cleanBody(input.body, photoCount > 0);
    if (body === null) return { status: "invalid", error: `Write 1 to ${ROOM_BODY_MAX} characters.` };
    const problem = body ? textProblem(body, input.accountCreatedAt, input.now.getTime()) : null;
    if (problem) return { status: "invalid", error: problem };
    const since = new Date(input.now.getTime() - ROOM_WINDOW_S * 1000).toISOString();
    const recent = await db.prepare("SELECT count(*) AS n FROM spot_messages WHERE user_id = ? AND created_at > ?")
        .bind(input.userId, since).first<{ n: number }>();
    if (Number(recent?.n ?? 0) >= ROOM_LIMIT) return { status: "limited" };
    if (photoCount > 0 && (await photosToday(db, input.userId, input.now)) + photoCount > PHOTOS_PER_DAY) {
        return { status: "invalid", error: `You can share ${PHOTOS_PER_DAY} photos per day.` };
    }
    let stored: StoredPhoto[] = [];
    if (photoCount > 0) {
        if (!input.storePhotos) return { status: "invalid", error: "Photo upload is not available right now." };
        const result = await input.storePhotos();
        if (!result.ok) return { status: "invalid", error: result.error };
        stored = result.photos;
    }
    const createdAt = input.now.toISOString();
    try {
        await db.prepare("INSERT INTO spot_messages (id, spot_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(input.id, input.spotId, input.userId, input.author, body, createdAt).run();
        for (const [position, photo] of stored.entries()) {
            await db.prepare("INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES (?, ?, ?, ?, ?)")
                .bind(input.id, position, photo.key, photo.w, photo.h).run();
        }
    } catch (error) {
        if (stored.length) {
            await db.prepare("DELETE FROM spot_messages WHERE id = ?").bind(input.id).run().catch(() => undefined);
            await input.dropPhotos?.(stored.map((photo) => photo.key));
        }
        throw error;
    }
    const photos = stored.map((photo, position) => photoView(position, photo.key, photo.w, photo.h));
    return { status: "ok", message: { id: input.id, author: input.author, body, createdAt, photos } };
}
