// "Here now" check-ins (shared/plans/localley-spot-live-community.md item 3, table spot_checkins from 0052).
// Privacy: the 150 m test runs in the browser (the exact position never leaves it, item 2), the server stores only
// (spot_id, user_id, expires_at) and only ever answers with a COUNT. One active check-in per user: a new check-in
// replaces the old one, so one account can add at most 1 to any count. Expired rows go in the daily cleanup cron.

export const CHECKIN_TTL_S = 2 * 60 * 60;
export const CHECKIN_RADIUS_M = 150;
const SPOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface Statement { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; run(): Promise<unknown> }
export interface CheckinDb { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown[]> }

export type HereNow = { status: "ok"; count: number; mine: boolean } | { status: "unavailable" };

export function validSpotId(id: string): boolean {
    return SPOT_ID.test(id);
}

export function nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
}

/** D1 says "no such table" until migration 0052 is applied: the feature then stays hidden. */
export function isMissingTable(error: unknown): boolean {
    return /no such table/i.test(error instanceof Error ? error.message : String(error));
}

export async function hereNowCount(db: CheckinDb, spotId: string, userId: string | null, now: number): Promise<HereNow> {
    const row = await db.prepare(
        "SELECT count(*) AS n, coalesce(max(user_id = ?), 0) AS mine FROM spot_checkins WHERE spot_id = ? AND expires_at > ?",
    ).bind(userId ?? "", spotId, now).first<{ n: number; mine: number }>();
    return { status: "ok", count: Number(row?.n ?? 0), mine: Boolean(userId) && Number(row?.mine ?? 0) === 1 };
}

export async function checkIn(db: CheckinDb, spotId: string, userId: string, now: number): Promise<HereNow> {
    await db.batch([
        db.prepare("DELETE FROM spot_checkins WHERE user_id = ? AND spot_id <> ?").bind(userId, spotId),
        db.prepare("INSERT INTO spot_checkins (spot_id, user_id, expires_at) VALUES (?, ?, ?) "
            + "ON CONFLICT (spot_id, user_id) DO UPDATE SET expires_at = excluded.expires_at, created_at = excluded.created_at")
            .bind(spotId, userId, now + CHECKIN_TTL_S),
    ]);
    return hereNowCount(db, spotId, userId, now);
}

/** Daily cron: drop expired rows. Returns the number deleted, or null while the table does not exist. */
export async function purgeExpiredCheckins(db: CheckinDb, now: number): Promise<number | null> {
    try {
        const result = await db.prepare("DELETE FROM spot_checkins WHERE expires_at <= ?").bind(now).run() as
            { meta?: { changes?: number } };
        return result?.meta?.changes ?? 0;
    } catch (error) {
        if (isMissingTable(error)) return null;
        throw error;
    }
}
