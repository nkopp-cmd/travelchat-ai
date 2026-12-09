// User content safety rules for spot rooms and reviews (shared/plans/localley-spot-live-community.md item 5).
// Pure functions only (no bindings), so the routes, the moderation job and the tests share them.

export const UGC_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const UGC_PHOTO_WIDTH = 1600;
export const UGC_PHOTO_SMALL_WIDTH = 480;
export const LINK_MIN_ACCOUNT_DAYS = 7;
export const REPORT_HIDE_AT = 2;
export const REPORTS_PER_DAY = 30;

export type UgcScope = "rooms" | "reviews";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY = new RegExp(`^(rooms|reviews)/(${UUID})/(${UUID})(\\.s)?\\.webp$`);

/** R2 key of the large photo; the small one adds ".s" before ".webp". The D1 r2_key column stores the large key. */
export function ugcPhotoKey(scope: UgcScope, ownerId: string, fileId: string): string {
    return `${scope}/${ownerId}/${fileId}.webp`;
}
export function smallKey(key: string): string {
    return key.replace(/\.webp$/, ".s.webp");
}
export function parseUgcKey(key: string): { scope: UgcScope; ownerId: string; largeKey: string } | null {
    const match = KEY.exec(key);
    if (!match) return null;
    return { scope: match[1] as UgcScope, ownerId: match[2], largeKey: `${match[1]}/${match[2]}/${match[3]}.webp` };
}

// Spam, contact-sharing and solicitation words. The AI job catches the rest after posting.
const BANNED = [
    "whatsapp me", "telegram me", "dm me", "line me", "kakao me", "wechat me", "add me on",
    "onlyfans", "escort", "sugar daddy", "casino", "betting tips", "crypto signal", "forex signal",
    "work from home", "earn money fast", "cheap followers", "buy followers",
];
const LINK = /(?:https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(?:com|net|org|io|co|me|ly|gg|app|info|biz|xyz|link|site|shop|store|top|club|online)\b)/i;
const INVISIBLE = /[​-‏⁠﻿­]/g;

/** Lower case, NFKC (fold full-width letters), no invisible characters, single spaces. */
export function normalizeForFilter(text: string): string {
    return text.normalize("NFKC").replace(INVISIBLE, "").toLowerCase().replace(/\s+/g, " ");
}

export function hasLink(text: string): boolean {
    return LINK.test(normalizeForFilter(text));
}

/** Null when the text may be posted, else the message for the form. Links need an account of 7+ days. */
export function textProblem(text: string, accountCreatedAt: number | null | undefined, now = Date.now()): string | null {
    const plain = normalizeForFilter(text);
    if (BANNED.some((word) => plain.includes(word))) return "Remove contact requests and promotions; keep it about the place.";
    const ageDays = accountCreatedAt ? (now - accountCreatedAt) / 86_400_000 : 0;
    if (LINK.test(plain) && ageDays < LINK_MIN_ACCOUNT_DAYS) return `Links are possible after ${LINK_MIN_ACCOUNT_DAYS} days on Localley.`;
    return null;
}

export const REPORT_TARGETS = ["message", "message_image", "review", "review_image"] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];
export const REPORT_REASONS = ["spam", "abuse", "unsafe", "nudity", "personal_data", "wrong", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** A report target id: a message/review uuid, or "<uuid>:<position>" for one of its photos. */
export function parseReport(raw: unknown): { type: ReportTarget; id: string; parentId: string; position: number | null; reason: ReportReason } | null {
    if (!raw || typeof raw !== "object") return null;
    const { targetType, targetId, reason } = raw as Record<string, unknown>;
    if (!REPORT_TARGETS.includes(targetType as ReportTarget) || !REPORT_REASONS.includes(reason as ReportReason)) return null;
    if (typeof targetId !== "string") return null;
    const id = targetId.toLowerCase();
    const isImage = targetType === "message_image" || targetType === "review_image";
    const match = new RegExp(isImage ? `^(${UUID}):([0-5])$` : `^(${UUID})$`).exec(id);
    if (!match) return null;
    if (targetType === "message_image" && Number(match[2]) > 3) return null;
    return { type: targetType as ReportTarget, id, parentId: match[1], position: isImage ? Number(match[2]) : null, reason: reason as ReportReason };
}
