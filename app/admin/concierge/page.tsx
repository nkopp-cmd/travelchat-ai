import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { conciergeDb, listRecent } from "@/lib/concierge/store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Concierge requests | Localley admin", robots: { index: false, follow: false } };

const when = (s: number | null) => (s ? new Date(s * 1000).toISOString().slice(0, 16).replace("T", " ") + "Z" : "-");

export default async function AdminConciergePage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const admin = await verifyAdminAuth();
  if (!admin.authorized) notFound();
  const { done } = await searchParams;
  const db = conciergeDb();
  const rows = db ? await listRecent(db) : [];
  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-24 pt-6">
      <h1 className="text-2xl font-semibold">Seoul table booking requests</h1>
      <p className="mt-1 text-sm text-muted-foreground">Paid rows refund automatically 48 h after payment unless confirmed here.</p>
      {done && <p role="status" className="mt-4 rounded-lg bg-primary/10 px-3 py-2 text-sm">Result: {done}</p>}
      {!db && <p className="mt-4 text-sm">No database binding.</p>}
      <ul className="mt-6 grid gap-4">
        {rows.map((r) => (
          <li key={r.id} className="rounded-2xl bg-surface p-4 shadow-surface">
            <p className="font-medium break-words">{r.venue}</p>
            <p className="text-sm text-muted-foreground">
              {r.visit_date} · {r.time_window} · {r.party_size} people · {r.email} · <strong>{r.status}</strong> · paid {when(r.paid_at)}
            </p>
            {r.note && <p className="mt-1 text-sm break-words">Note: {r.note}</p>}
            {r.confirm_note && <p className="mt-1 text-sm break-words">Sent: {r.confirm_note}</p>}
            {r.status === "paid" && (
              <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                <form method="post" action="/api/concierge/admin" className="contents">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="action" value="confirm" />
                  <Input name="note" required minLength={2} maxLength={500} placeholder="Confirmed time, deposit, venue rules" />
                  <Button type="submit">Confirm + email</Button>
                </form>
                <form method="post" action="/api/concierge/admin">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="action" value="refund" />
                  <Button type="submit" variant="outline">Refund</Button>
                </form>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
