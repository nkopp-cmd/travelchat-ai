/**
 * CN1 concierge rows in the application D1 table `reservation_requests` (migrations/app-preview/0053).
 * Every state change is one conditional UPDATE ... RETURNING, so a Stripe retry, a double click on the admin page or
 * two sweeps at once change a row at most once.
 */
import { CONCIERGE_CURRENCY, CONCIERGE_PRICE_CENTS, REFUND_AFTER_SECONDS, type ConciergeInput, type ConciergeStatus } from "./request";

export interface ConciergeStatement {
  bind(...values: unknown[]): ConciergeStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface ConciergeDb {
  prepare(query: string): ConciergeStatement;
}

export interface ConciergeRow {
  id: string;
  status_token: string;
  email: string;
  venue: string;
  visit_date: string;
  time_window: string;
  party_size: number;
  note: string | null;
  status: ConciergeStatus;
  amount_cents: number;
  stripe_session_id: string | null;
  payment_intent: string | null;
  confirm_note: string | null;
  created_at: number;
  paid_at: number | null;
  notified_at: number | null;
  confirmed_at: number | null;
  refunded_at: number | null;
}

const contextSymbol = Symbol.for("__cloudflare-context__");
const TOKEN = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Production binds APP_DB; the preview Worker binds APP_DATA_PREVIEW_DB. */
export function conciergeDb(): ConciergeDb | null {
  const env = (globalThis as Record<symbol, { env?: Record<string, unknown> } | undefined>)[contextSymbol]?.env;
  const db = env?.APP_DB ?? env?.APP_DATA_PREVIEW_DB;
  return db && typeof db === "object" && "prepare" in db && typeof db.prepare === "function" ? (db as ConciergeDb) : null;
}

export const isStatusToken = (raw: unknown): raw is string => typeof raw === "string" && TOKEN.test(raw);
export const isRequestId = (raw: unknown): raw is string => typeof raw === "string" && UUID.test(raw);

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createRequest(db: ConciergeDb, input: ConciergeInput, now: number): Promise<{ id: string; token: string }> {
  const id = crypto.randomUUID();
  const token = randomToken();
  await db.prepare(
    `INSERT INTO reservation_requests (id, status_token, email, venue, visit_date, time_window, party_size, note, status,
       amount_cents, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?)`,
  ).bind(id, token, input.email, input.venue, input.visitDate, input.timeWindow, input.partySize, input.note,
    CONCIERGE_PRICE_CENTS, CONCIERGE_CURRENCY, now).run();
  return { id, token };
}

export async function attachSession(db: ConciergeDb, id: string, sessionId: string): Promise<void> {
  await db.prepare("UPDATE reservation_requests SET stripe_session_id = ? WHERE id = ? AND status = 'pending_payment'")
    .bind(sessionId, id).run();
}

/**
 * Signed webhook only. Marks a pending row paid when the session id matches (or was never stored because the attach
 * write failed). Returns the row on the first call, null on a retry or a mismatch.
 */
export async function markPaid(db: ConciergeDb, p: { id: string; sessionId: string; paymentIntent: string | null; now: number }):
  Promise<ConciergeRow | null> {
  return db.prepare(
    `UPDATE reservation_requests SET status = 'paid', paid_at = ?, payment_intent = ?, stripe_session_id = ?
     WHERE id = ? AND status = 'pending_payment' AND (stripe_session_id IS NULL OR stripe_session_id = ?) RETURNING *`,
  ).bind(p.now, p.paymentIntent, p.sessionId, p.id, p.sessionId).first<ConciergeRow>();
}

export async function findByToken(db: ConciergeDb, token: string): Promise<ConciergeRow | null> {
  return db.prepare("SELECT * FROM reservation_requests WHERE status_token = ?").bind(token).first<ConciergeRow>();
}

export async function findById(db: ConciergeDb, id: string): Promise<ConciergeRow | null> {
  return db.prepare("SELECT * FROM reservation_requests WHERE id = ?").bind(id).first<ConciergeRow>();
}

export async function listRecent(db: ConciergeDb, limit = 50): Promise<ConciergeRow[]> {
  const { results } = await db.prepare(
    "SELECT * FROM reservation_requests WHERE status != 'pending_payment' ORDER BY created_at DESC LIMIT ?",
  ).bind(limit).all<ConciergeRow>();
  return results;
}

export async function confirmRequest(db: ConciergeDb, id: string, note: string, now: number): Promise<ConciergeRow | null> {
  return db.prepare(
    "UPDATE reservation_requests SET status = 'confirmed', confirmed_at = ?, confirm_note = ? WHERE id = ? AND status = 'paid' RETURNING *",
  ).bind(now, note, id).first<ConciergeRow>();
}

export async function markRefunded(db: ConciergeDb, id: string, now: number): Promise<ConciergeRow | null> {
  return db.prepare(
    "UPDATE reservation_requests SET status = 'refunded', refunded_at = ? WHERE id = ? AND status = 'paid' RETURNING *",
  ).bind(now, id).first<ConciergeRow>();
}

/** Paid, never confirmed, paid at least 48 h ago (same rule as refundDue), oldest first. */
export async function dueForRefund(db: ConciergeDb, now: number, limit = 10): Promise<ConciergeRow[]> {
  const { results } = await db.prepare(
    `SELECT * FROM reservation_requests WHERE status = 'paid' AND confirmed_at IS NULL AND paid_at IS NOT NULL
     AND paid_at <= ? ORDER BY paid_at LIMIT ?`,
  ).bind(now - REFUND_AFTER_SECONDS, limit).all<ConciergeRow>();
  return results;
}
