import { appDataDb } from "@/lib/app-data/backend";

type Attempt = { request_id: string; selection: string | null; session_id: string | null };

/** Claim before listing Stripe sessions. A crashed worker leaves the request ID for its successor. */
export async function claimCheckout(customer: string, selection: string) {
    const db = appDataDb();
    const holder = crypto.randomUUID();
    const attempt = await db.prepare(`
        INSERT INTO subscription_checkouts (customer_id, request_id, holder, locked_until)
        VALUES (?, ?, ?, unixepoch() + 120)
        ON CONFLICT(customer_id) DO UPDATE SET holder = excluded.holder, locked_until = excluded.locked_until
        WHERE subscription_checkouts.locked_until <= unixepoch()
        RETURNING request_id, selection, session_id
    `).bind(customer, crypto.randomUUID(), holder).first<Attempt>();
    if (!attempt) return null;

    return {
        ...attempt,
        // Fence a slow worker before it can create a checkout. Only rotate after closing a known session.
        async prepareRequest(replace: boolean) {
            const id = replace ? crypto.randomUUID() : attempt.request_id;
            const result = await db.prepare(`UPDATE subscription_checkouts
                SET request_id = ?, selection = NULL, session_id = NULL, locked_until = unixepoch() + 120
                WHERE customer_id = ? AND holder = ?`).bind(id, customer, holder).run();
            if (result.meta.changes !== 1) throw new Error("Checkout reservation lost");
            return id;
        },
        // `refused`: Stripe replays an answered error for 24 hours, so the next try needs a new request ID.
        async release(sessionId?: string, refused = false) {
            const result = await db.prepare(`UPDATE subscription_checkouts SET session_id = COALESCE(?, session_id),
                selection = COALESCE(?, selection), request_id = COALESCE(?, request_id), locked_until = 0
                WHERE customer_id = ? AND holder = ?`).bind(sessionId ?? null, sessionId ? selection : null,
                refused ? crypto.randomUUID() : null, customer, holder).run();
            // A successor may hold another request ID by now. Never hand out this older page beside its page.
            if (sessionId && result.meta.changes !== 1) throw new Error("Checkout reservation lost");
        },
    };
}
