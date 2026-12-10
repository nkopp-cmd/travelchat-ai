import "server-only";
import { authMailMode, sendCloudflareMail, type AuthEmailBinding, type OutboxDatabase } from "@/lib/auth/mail";
import { newsletterSiteOrigin } from "@/lib/newsletter/mail";
import type { ConciergeRow } from "./store";

/**
 * CN1 transactional mails (the customer just paid or asked): received, confirmed, refunded. Same Cloudflare Email
 * binding and outbox rule as sign-in links. Templated text only; the confirm note is the one free-text part and is
 * escaped.
 */
export type ConciergeMailKind = "received" | "confirmed" | "refunded";

export const conciergeStatusUrl = (token: string) => `${newsletterSiteOrigin()}/seoul/reservations/status?t=${token}`;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function conciergeMail(kind: ConciergeMailKind, row: ConciergeRow): { subject: string; lines: string[]; url: string } {
  const url = conciergeStatusUrl(row.status_token);
  const what = `${row.venue}, ${row.visit_date}, ${row.time_window}, ${row.party_size} ${row.party_size === 1 ? "person" : "people"}`;
  if (kind === "received") return {
    subject: "We are booking your Seoul table",
    url,
    lines: [
      "Thank you. We received your USD 15 payment and your request:",
      what,
      "We contact the restaurant now and email you when the table is confirmed, normally within 24 hours.",
      "If we cannot confirm it within 48 hours, we refund the full USD 15 automatically.",
      "If the restaurant asks for a no-show deposit, we tell you the exact amount first. You pay it at cost; we add nothing.",
    ],
  };
  if (kind === "confirmed") return {
    subject: "Your Seoul table is confirmed",
    url,
    lines: [
      "Good news: your table is confirmed.",
      what,
      ...(row.confirm_note ? [`From the restaurant: ${row.confirm_note}`] : []),
      "Please arrive on time. Seoul restaurants often give away a table after 10-15 minutes.",
    ],
  };
  return {
    subject: "Refund: we could not confirm your Seoul table",
    url,
    lines: [
      "We are sorry. We could not confirm this table in time:",
      what,
      "We refunded the full USD 15 to your card. Banks show the refund within 5-10 days.",
    ],
  };
}

export async function sendConciergeMail(kind: ConciergeMailKind, row: ConciergeRow) {
  const mail = conciergeMail(kind, row);
  const env = (globalThis as Record<symbol, { env?: { AUTH_DB?: OutboxDatabase; AUTH_EMAIL?: AuthEmailBinding } } | undefined>)[
    Symbol.for("__cloudflare-context__")]?.env;
  if (authMailMode() === "outbox") {
    if (!env?.AUTH_DB) throw new Error("Auth outbox database is not configured");
    await env.AUTH_DB.prepare('insert into "auth_mail_outbox" ("kind", "email", "url", "createdAt") values (?, ?, ?, ?)')
      .bind(`concierge-${kind}`, row.email, mail.url, Date.now()).run();
    return { sent: false, queued: true } as const;
  }
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#111">`
    + mail.lines.map((l) => `<p>${escape(l)}</p>`).join("")
    + `<p><a href="${mail.url}" style="color:#7c3aed;font-weight:600">See your request status</a></p>`
    + `<p style="color:#666;font-size:13px">Localley table booking, Seoul.</p></div>`;
  const text = `${mail.lines.join("\n\n")}\n\nStatus: ${mail.url}\n\nLocalley table booking, Seoul.`;
  await sendCloudflareMail(env?.AUTH_EMAIL, { to: row.email, url: mail.url, subject: mail.subject, html, text });
  return { sent: true } as const;
}
