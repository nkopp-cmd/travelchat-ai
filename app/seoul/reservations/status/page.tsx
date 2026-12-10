import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Utensils } from "@/components/ui/icons";
import { STATUS_TEXT } from "@/lib/concierge/request";
import { conciergeDb, findByToken, isStatusToken } from "@/lib/concierge/store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your Seoul table booking | Localley", robots: { index: false, follow: false } };

const LOST = { title: "Request not found", body: "Open the link from your confirmation email, or email hello@localley.io with the email address you used." };

export default async function StatusPage({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const { t } = await searchParams;
  const db = isStatusToken(t) ? conciergeDb() : null;
  const row = db && isStatusToken(t) ? await findByToken(db, t).catch(() => null) : null;
  const text = row ? STATUS_TEXT[row.status] : LOST;
  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-24 pt-6 sm:px-6">
      <PageHeader eyebrow="Seoul table booking" eyebrowIcon={Utensils} title={text.title} lede={text.body} />
      {row && (
        <dl data-testid="concierge-status" className="mt-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-2xl bg-surface p-5 text-[15px] shadow-surface">
          <dt className="text-muted-foreground">Restaurant</dt><dd className="break-words">{row.venue}</dd>
          <dt className="text-muted-foreground">Date</dt><dd>{row.visit_date}</dd>
          <dt className="text-muted-foreground">Time</dt><dd>{row.time_window}</dd>
          <dt className="text-muted-foreground">People</dt><dd>{row.party_size}</dd>
          {row.confirm_note && (<><dt className="text-muted-foreground">Details</dt><dd className="whitespace-pre-line break-words">{row.confirm_note}</dd></>)}
        </dl>
      )}
      <p className="mt-6 text-sm text-muted-foreground">
        Questions? Email <a className="text-primary underline" href="mailto:hello@localley.io">hello@localley.io</a>.{" "}
        <Link prefetch={false} className="text-primary underline" href="/spots/city/seoul">Find more places in Seoul</Link>.
      </p>
    </div>
  );
}
