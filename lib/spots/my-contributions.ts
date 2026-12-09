import "server-only";
import type { PreviewAppDataReader } from "@/lib/app-data/preview-db";

// A signed-in user's own reviews and spot room messages for the profile (plan localley-spot-live-community item 6).
// One D1 read: both lists in one UNION, newest first, capped. Hidden rows stay listed for their author, marked hidden.
export type MyContribution = {
  kind: "review" | "message";
  id: string;
  spotId: string;
  spotName: string;
  text: string;
  rating: number | null;
  createdAt: string;
  hidden: boolean;
};

export const MY_CONTRIBUTIONS_LIMIT = 50;

type Row = { kind: string; id: string; spot_id: string; spot_name: string | null; body: string | null;
  rating: number | null; created_at: string; hidden: number };

function spotName(raw: string | null): string {
  if (!raw) return "Spot";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed === "object" && typeof (parsed as { en?: unknown }).en === "string") return (parsed as { en: string }).en;
  } catch { /* plain text name */ }
  return raw;
}

export async function myContributions(db: PreviewAppDataReader, userId: string): Promise<MyContribution[]> {
  const { results } = await db.prepare(`SELECT * FROM (
      SELECT 'review' AS kind, r.id, r.spot_id, s.name AS spot_name, r.comment AS body, r.rating, r.created_at, r.hidden
        FROM spot_reviews r LEFT JOIN spots s ON s.id = r.spot_id WHERE r.clerk_user_id = ?
      UNION ALL
      SELECT 'message' AS kind, m.id, m.spot_id, s.name AS spot_name, m.body, NULL AS rating, m.created_at, m.hidden
        FROM spot_messages m LEFT JOIN spots s ON s.id = m.spot_id WHERE m.user_id = ?
    ) ORDER BY created_at DESC LIMIT ?`).bind(userId, userId, MY_CONTRIBUTIONS_LIMIT).all<Row>();
  return (results ?? []).map((row) => ({
    kind: row.kind === "message" ? "message" : "review",
    id: row.id,
    spotId: row.spot_id,
    spotName: spotName(row.spot_name),
    text: row.body ?? "",
    rating: row.rating,
    createdAt: row.created_at,
    hidden: row.hidden === 1,
  }));
}
