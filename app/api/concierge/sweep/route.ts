import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { strictPlatformLimit } from "@/lib/rate-limit";
import { refundAndMail } from "@/lib/concierge/refund";
import { conciergeDb, dueForRefund } from "@/lib/concierge/store";

// CN1 48 h refund rule. The host cron (scripts/concierge-tick.mjs, every 15 min) calls this; there is no Worker cron
// or alarm (hybrid rule). It needs no secret: it only refunds rows that the published rule already says to refund
// (paid, never confirmed, paid 48 h+ ago), at most 10 per call, so a stranger calling it changes nothing early.
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === "production" && await strictPlatformLimit(req, 5, "concierge_sweep") !== "ok") {
    return json({ error: "limited" }, 429);
  }
  const db = conciergeDb();
  if (!db || !stripe) return json({ error: "unavailable" }, 503);
  const now = Math.floor(Date.now() / 1000);
  const due = await dueForRefund(db, now, 10);
  const result = { due: due.length, refunded: 0, failed: 0 };
  for (const row of due) {
    const outcome = await refundAndMail(db, stripe, row, now);
    if (outcome === "refunded") result.refunded++;
    if (outcome === "failed") result.failed++;
  }
  return json(result);
}
