import { NextRequest, NextResponse } from "next/server";
import { isCronRequestAuthorized } from "@/lib/cron-auth";
import { stripe } from "@/lib/stripe";
import { createSupabaseAdmin } from "@/lib/supabase";
import { invoiceDb } from "@/lib/billing/invoices";
import { reconcilePaidInvoices } from "@/lib/billing/reconcile";

/**
 * GET /api/cron/billing-reconcile (Push OD6)
 * Called once a day by the 03:00 UTC Cron Trigger. Backfills paid subscription invoices the webhook could not store.
 * One Stripe page (max 100), no retry. Protected by CRON_SECRET.
 */
export async function GET(req: NextRequest) {
    if (!isCronRequestAuthorized(req)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const headers = { "Cache-Control": "no-store" };
    if (!stripe) return NextResponse.json({ ok: true, skipped: "stripe not configured" }, { headers });
    const client = stripe;

    try {
        const supabase = createSupabaseAdmin();
        const result = await reconcilePaidInvoices({
            listPaidInvoices: (since, limit) => client.invoices.list({ status: "paid", created: { gte: since }, limit }),
            ownerForCustomer: async (customerId) => {
                const { data, error } = await supabase.from("subscriptions").select("clerk_user_id")
                    .eq("stripe_customer_id", customerId).limit(2);
                if (error) throw new Error("owner_lookup_failed");
                if (!Array.isArray(data) || data.length !== 1) return null;
                const owner = data[0]?.clerk_user_id;
                return typeof owner === "string" && owner ? owner : null;
            },
            db: invoiceDb(),
            nowSec: Math.floor(Date.now() / 1000),
        });
        console.log(`[billing] reconcile listed=${result.listed} written=${result.written} skipped=${result.skipped} failed=${result.failed} has_more=${result.hasMore}`);
        // OD6b: a run with failures must not look green in the cron log (Cloudflare reads the status code).
        return NextResponse.json({ ok: result.failed === 0, ...result }, { status: result.failed > 0 ? 500 : 200, headers });
    } catch {
        console.error("[billing] reconcile_list_failed");
        return NextResponse.json({ ok: false, error: "reconcile failed" }, { status: 502, headers });
    }
}
