/**
 * Push QE1: keep what a signed-out visitor typed in the spot chat or review form across sign-up.
 * localStorage (not sessionStorage): the magic link opens a new tab. One draft per kind + spot, 24 h.
 */
export type DraftKind = "room" | "review";
export interface Draft { text: string; rating?: number }

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 2000;

function store(): Storage | null {
    try {
        return typeof window === "undefined" ? null : window.localStorage;
    } catch {
        return null;
    }
}

const key = (kind: DraftKind, spotId: string) => `ll-draft:${kind}:${spotId}`;

export function saveDraft(kind: DraftKind, spotId: string, draft: Draft, now = Date.now(), s = store()): void {
    if (!s || !draft.text.trim()) return;
    const rating = draft.rating && draft.rating >= 1 && draft.rating <= 5 ? Math.round(draft.rating) : undefined;
    try {
        s.setItem(key(kind, spotId), JSON.stringify({ text: draft.text.slice(0, MAX_TEXT), rating, at: now }));
    } catch {
        // Quota or private mode: the visitor just retypes.
    }
}

/** Read and remove the draft; null when missing, broken or older than 24 h. */
export function takeDraft(kind: DraftKind, spotId: string, now = Date.now(), s = store()): Draft | null {
    if (!s) return null;
    let raw: string | null = null;
    try {
        raw = s.getItem(key(kind, spotId));
        if (raw !== null) s.removeItem(key(kind, spotId));
    } catch {
        return null;
    }
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as { text?: unknown; rating?: unknown; at?: unknown };
        if (typeof v.text !== "string" || !v.text.trim() || typeof v.at !== "number" || now - v.at > TTL_MS || v.at > now) return null;
        const rating = typeof v.rating === "number" && v.rating >= 1 && v.rating <= 5 ? Math.round(v.rating) : undefined;
        return { text: v.text.slice(0, MAX_TEXT), ...(rating ? { rating } : {}) };
    } catch {
        return null;
    }
}
