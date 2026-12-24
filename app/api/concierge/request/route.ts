import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { rateLimit, strictPlatformLimit } from "@/lib/rate-limit";
import { clientIp, verifyTurnstile } from "@/lib/turnstile";
import { createConciergeCheckout } from "@/lib/concierge/checkout";
import { newsletterSiteOrigin } from "@/lib/newsletter/mail";
import { parseConciergeForm } from "@/lib/concierge/request";
import { NO_BOOKING_ANCHOR, queueOnlyVenue, venuePath } from "@/lib/seoul-book/venues";
import { attachSession, conciergeDb, createRequest } from "@/lib/concierge/store";

// CN1: plain HTML form post (0 KB JS). Valid request -> one pending row -> 303 to Stripe Checkout (USD 15).
// Every other answer is a 303 to a static notice page that shows the form again.
export const dynamic = "force-dynamic";

const developmentLimit = rateLimit({ windowMs: 60_000, maxRequests: 5 });
const notice = (req: NextRequest, state: string) =>
  NextResponse.redirect(new URL(`/seoul/reservations/notice/${state}`, req.url), { status: 303, headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === "production") {
    if (await strictPlatformLimit(req, 5, "concierge_request") !== "ok") return notice(req, "retry");
  } else if (await developmentLimit(req)) {
    return notice(req, "retry");
  }
  let form: FormData;
  try { form = await req.formData(); } catch { return notice(req, "check-venue"); }
  // Honeypot: people never see or fill this field. Bots get a neutral answer and no row.
  if (String(form.get("website") ?? "") !== "") return notice(req, "retry");
  const now = Math.floor(Date.now() / 1000);
  const parsed = parseConciergeForm(form, now);
  if (!parsed.ok) return notice(req, `check-${parsed.field}`);
  // A checked same-day queue has no table to book: give the free answer and never take USD 15 for it.
  const queue = queueOnlyVenue(parsed.input.venue);
  if (queue) {
    return NextResponse.redirect(new URL(`${venuePath(queue.slug)}#${NO_BOOKING_ANCHOR}`, req.url), { status: 303, headers: { "Cache-Control": "no-store" } });
  }
  const human = await verifyTurnstile(form.get("cf-turnstile-response"), { action: "concierge-request", ip: clientIp(req.headers) });
  if (human === "missing" || human === "failed") return notice(req, "retry");
  const db = conciergeDb();
  if (!db || !stripe) return notice(req, "unavailable");
  try {
    const { id, token } = await createRequest(db, parsed.input, now);
    const session = await createConciergeCheckout(stripe, { id, token, input: parsed.input, origin: newsletterSiteOrigin(), now });
    // The webhook also accepts a row without a stored session id, so a failed attach never loses a payment.
    await attachSession(db, id, session.id).catch(() => console.error("[concierge] attach_failed"));
    if (!session.url) return notice(req, "unavailable");
    return NextResponse.redirect(session.url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[concierge] checkout_failed");
    return notice(req, "unavailable");
  }
}
