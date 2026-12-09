// User reports on spot-room messages, reviews and their photos (item 5). One report per user and target (UNIQUE in
// ugc_reports). REPORT_HIDE_AT open reports from different users hide the target at once; it stays hidden until an
// admin checks it. Authors cannot report their own content; each user may file REPORTS_PER_DAY reports per day.
import { REPORT_HIDE_AT, REPORTS_PER_DAY, type parseReport } from "./rules";

interface Statement { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; run(): Promise<unknown> }
export interface ReportDb { prepare(sql: string): Statement }

type Report = NonNullable<ReturnType<typeof parseReport>>;
export type ReportResult = { status: "ok"; hidden: boolean } | { status: "missing" } | { status: "own" } | { status: "limited" };

// Owner lookup and hide statement per target type. Photo targets use the parent id and the photo position.
const TARGETS: Record<Report["type"], { owner: string; hide: string }> = {
    message: { owner: "SELECT user_id AS owner FROM spot_messages WHERE id = ?", hide: "UPDATE spot_messages SET hidden = 1 WHERE id = ?" },
    review: { owner: "SELECT clerk_user_id AS owner FROM spot_reviews WHERE id = ?", hide: "UPDATE spot_reviews SET hidden = 1 WHERE id = ?" },
    message_image: {
        owner: "SELECT m.user_id AS owner FROM spot_message_images i JOIN spot_messages m ON m.id = i.message_id WHERE i.message_id = ? AND i.position = ?",
        hide: "UPDATE spot_message_images SET hidden = 1 WHERE message_id = ? AND position = ?",
    },
    review_image: {
        owner: "SELECT r.clerk_user_id AS owner FROM spot_review_images i JOIN spot_reviews r ON r.id = i.review_id WHERE i.review_id = ? AND i.position = ?",
        hide: "UPDATE spot_review_images SET hidden = 1 WHERE review_id = ? AND position = ?",
    },
};

export async function fileReport(db: ReportDb, report: Report, reporterId: string, now = new Date()): Promise<ReportResult> {
    const target = TARGETS[report.type];
    const keys = report.position === null ? [report.parentId] : [report.parentId, report.position];
    const row = await db.prepare(target.owner).bind(...keys).first<{ owner: string }>();
    if (!row) return { status: "missing" };
    if (row.owner === reporterId) return { status: "own" };
    const since = new Date(now.getTime() - 86_400_000).toISOString();
    const today = await db.prepare("SELECT count(*) AS n FROM ugc_reports WHERE reporter_id = ? AND created_at > ?").bind(reporterId, since).first<{ n: number }>();
    if (Number(today?.n ?? 0) >= REPORTS_PER_DAY) return { status: "limited" };
    await db.prepare("INSERT OR IGNORE INTO ugc_reports (target_type, target_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(report.type, report.id, reporterId, report.reason, now.toISOString()).run();
    const open = await db.prepare("SELECT count(*) AS n FROM ugc_reports WHERE target_type = ? AND target_id = ? AND resolved_at IS NULL")
        .bind(report.type, report.id).first<{ n: number }>();
    if (Number(open?.n ?? 0) < REPORT_HIDE_AT) return { status: "ok", hidden: false };
    await db.prepare(target.hide).bind(...keys).run();
    return { status: "ok", hidden: true };
}

/** Is a stored photo (large key from D1) visible: its row and its parent message/review are not hidden. */
export async function photoVisible(db: ReportDb, scope: "rooms" | "reviews", largeKey: string): Promise<boolean> {
    const sql = scope === "rooms"
        ? "SELECT 1 AS ok FROM spot_message_images i JOIN spot_messages m ON m.id = i.message_id WHERE i.r2_key = ? AND i.hidden = 0 AND m.hidden = 0"
        : "SELECT 1 AS ok FROM spot_review_images i JOIN spot_reviews r ON r.id = i.review_id WHERE i.r2_key = ? AND i.hidden = 0 AND r.hidden = 0";
    return Boolean(await db.prepare(sql).bind(largeKey).first<{ ok: number }>());
}
