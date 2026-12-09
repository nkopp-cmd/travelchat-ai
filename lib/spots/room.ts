// Spot room chat (shared/plans/localley-spot-live-community.md item 4, table spot_messages from 0052).
// D1 is the record; the SpotRoom Durable Object (Worker localley-spot-room) only pushes new messages to open
// sockets. Posting needs a session; each account may post ROOM_LIMIT messages per ROOM_WINDOW_S seconds.
// Only the author's first name is stored with a message (author_name), never an email or a position.

export const ROOM_PAGE = 50;
export const ROOM_LIMIT = 20;
export const ROOM_WINDOW_S = 10 * 60;
export const ROOM_BODY_MAX = 1000;
const SPOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// C0/C1 controls except tab and newline, plus bidi overrides that can disguise text.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

interface Statement { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results?: T[] }>; run(): Promise<unknown> }
export interface RoomDb { prepare(sql: string): Statement }

export interface RoomMessage { id: string; author: string; body: string; createdAt: string }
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
export function cleanBody(raw: unknown): string | null {
    if (typeof raw !== "string") return null;
    const body = raw.replace(/\r\n?/g, "\n").replace(UNSAFE, "").replace(/\n{3,}/g, "\n\n").trim();
    return body.length >= 1 && body.length <= ROOM_BODY_MAX ? body : null;
}

/** First name plus last initial, max 40 chars; "Traveller" when the account has no name. */
export function authorName(firstName: string | null | undefined, lastName: string | null | undefined): string {
    const first = (firstName ?? "").replace(UNSAFE, "").trim().slice(0, 32);
    const initial = (lastName ?? "").replace(UNSAFE, "").trim().slice(0, 1);
    if (!first) return "Traveller";
    return initial ? `${first} ${initial.toUpperCase()}.` : first;
}

interface Row { id: string; author_name: string; body: string; created_at: string }
const toMessage = (row: Row): RoomMessage => ({ id: row.id, author: row.author_name, body: row.body, createdAt: row.created_at });

/** The newest ROOM_PAGE visible messages, oldest first (chat order). */
export async function listRoom(db: RoomDb, spotId: string): Promise<RoomList> {
    const { results } = await db.prepare(
        "SELECT id, author_name, body, created_at FROM spot_messages WHERE spot_id = ? AND hidden = 0 ORDER BY created_at DESC LIMIT ?",
    ).bind(spotId, ROOM_PAGE).all<Row>();
    return { status: "ok", messages: (results ?? []).map(toMessage).reverse() };
}

export async function postRoomMessage(
    db: RoomDb,
    input: { spotId: string; userId: string; author: string; body: unknown; now: Date; id: string },
): Promise<PostResult> {
    const body = cleanBody(input.body);
    if (!body) return { status: "invalid", error: `Write 1 to ${ROOM_BODY_MAX} characters.` };
    const since = new Date(input.now.getTime() - ROOM_WINDOW_S * 1000).toISOString();
    const recent = await db.prepare("SELECT count(*) AS n FROM spot_messages WHERE user_id = ? AND created_at > ?")
        .bind(input.userId, since).first<{ n: number }>();
    if (Number(recent?.n ?? 0) >= ROOM_LIMIT) return { status: "limited" };
    const createdAt = input.now.toISOString();
    await db.prepare("INSERT INTO spot_messages (id, spot_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(input.id, input.spotId, input.userId, input.author, body, createdAt).run();
    return { status: "ok", message: { id: input.id, author: input.author, body, createdAt } };
}
