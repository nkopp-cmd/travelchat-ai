import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { sendConciergeMail } from "@/lib/concierge/mail";
import { refundAndMail } from "@/lib/concierge/refund";
import { conciergeDb, confirmRequest, isRequestId } from "@/lib/concierge/store";

// CN1 admin actions from /admin/concierge (ADMIN_USER_IDS session only): confirm with the restaurant's details, or
// refund now. Both are conditional on status 'paid', so a double click or a racing sweep changes a row once.
export const dynamic = "force-dynamic";

const back = (req: NextRequest, state: string) =>
  NextResponse.redirect(new URL(`/admin/concierge?done=${state}`, req.url), { status: 303, headers: { "Cache-Control": "no-store" } });

const UNSAFE = /[\u0000-\u001f\u007f<>]/g;

export async function POST(req: NextRequest) {
  // Same-origin form posts only (the session cookie is SameSite=Lax; this also stops a cross-site POST).
  const origin = req.headers.get("origin");
  if (origin && URL.canParse(origin) && new URL(origin).host !== (req.headers.get("host") ?? new URL(req.url).host)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const admin = await verifyAdminAuth();
  if (!admin.authorized) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const form = await req.formData().catch(() => null);
  const id = form?.get("id");
  const action = form?.get("action");
  if (!isRequestId(id)) return back(req, "bad-id");
  const db = conciergeDb();
  if (!db) return back(req, "unavailable");
  const now = Math.floor(Date.now() / 1000);
  if (action === "confirm") {
    const note = String(form?.get("note") ?? "").replace(UNSAFE, " ").replace(/\s+/g, " ").trim().slice(0, 500);
    if (note.length < 2) return back(req, "note-needed");
    const row = await confirmRequest(db, id, note, now);
    if (!row) return back(req, "not-paid");
    try { await sendConciergeMail("confirmed", row); } catch { return back(req, "confirmed-mail-failed"); }
    return back(req, "confirmed");
  }
  if (action === "refund") {
    if (!stripe) return back(req, "unavailable");
    return back(req, await refundAndMail(db, stripe, { id }, now));
  }
  return back(req, "bad-action");
}
