import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BreadcrumbJsonLd, FAQJsonLd } from "@/components/seo/json-ld";
import { MethodBadge } from "@/components/seoul-book/method-badge";
import { CONCIERGE_PRICE_CENTS } from "@/lib/concierge/request";
import { pageMeta } from "@/lib/seo/meta";
import { shareLinks } from "@/lib/seoul-book/share";
import {
  NO_BOOKING_ANCHOR, SEOUL_BOOK_PATH, SEOUL_BOOK_VENUES, categoryLabel, conciergeHelps, sourceHost, takesTableBookings, venueBySlug, venueFaq, venuePath, venuePlanLink, venueTitle, verdict,
} from "@/lib/seoul-book/venues";

// One static page per checked venue (B3), served as an asset (scripts/cf-static-public-html.mjs). No client JS.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return SEOUL_BOOK_VENUES.map((v) => ({ slug: v.slug }));
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const v = venueBySlug((await params).slug);
  if (!v) return {};
  return pageMeta({ title: venueTitle(v), description: `${verdict(v)} Checked ${v.checkedAt}, with sources.`.slice(0, 158), path: venuePath(v.slug) });
}

const ROW = "grid gap-1 rounded-lg bg-surface/60 px-3 py-2 sm:grid-cols-[11rem_1fr]";

export default async function SeoulBookVenuePage({ params }: Props) {
  const v = venueBySlug((await params).slug);
  if (!v) notFound();
  const faq = venueFaq(v);
  const concierge = conciergeHelps(v);
  const plan = venuePlanLink(v);
  const notConfirmed = <span className="text-muted-foreground">Not confirmed</span>;
  return (
    <article className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 text-foreground sm:px-6" data-testid="seoul-book-venue">
      <BreadcrumbJsonLd items={[{ name: "Home", url: "/" }, { name: "Seoul restaurant booking checker", url: SEOUL_BOOK_PATH }, { name: v.nameEn, url: venuePath(v.slug) }]} />
      <FAQJsonLd items={faq} />
      <Link prefetch={false} href={SEOUL_BOOK_PATH} className="text-sm text-muted-foreground underline underline-offset-2">Check another restaurant</Link>
      <h1 className="mt-3 text-3xl font-semibold leading-tight sm:text-4xl">How to book {v.nameEn} <span className="text-muted-foreground">({v.nameKo})</span></h1>
      <p className="mt-2 text-sm text-muted-foreground">{categoryLabel(v.category)} · {v.district}, Seoul</p>

      {!takesTableBookings(v) && (
        <p id={NO_BOOKING_ANCHOR} data-testid="venue-no-booking" className="mt-5 hidden scroll-mt-24 rounded-xl bg-primary/10 px-4 py-3 text-[15px] target:block">
          Nothing was charged. {v.nameEn} seats guests from a same-day queue, so there is no table to book ahead. Here is how to get in.
        </p>
      )}

      <div className="mt-5 rounded-2xl bg-surface p-5 shadow-surface" data-testid="venue-verdict">
        <MethodBadge method={v.bookingMethod} />
        <p className="mt-3 text-base leading-7">{verdict(v)}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          {v.bookingUrl && (
            <a href={v.bookingUrl} rel="nofollow noopener" target="_blank" data-testid="venue-booking-link"
              className="inline-flex min-h-12 items-center rounded-md bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
              Open the booking page
            </a>
          )}
          {concierge && (
            <Link prefetch={false} href={`/seoul/reservations?venue=${encodeURIComponent(v.nameEn)}`} data-testid="venue-concierge"
              className={`inline-flex min-h-12 items-center rounded-md px-5 font-semibold ${v.bookingUrl ? "bg-secondary text-secondary-foreground hover:bg-accent" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}>
              Book it for me (USD {CONCIERGE_PRICE_CENTS / 100})
            </Link>
          )}
        </div>
        {concierge && <p className="mt-2 text-xs text-muted-foreground">We book in Korean and confirm within 24 hours. Full refund if we cannot.</p>}
      </div>

      <p className="mt-3 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground" data-testid="venue-share">
        <span className="mr-1">Share this:</span>
        {shareLinks(v).map((s) => (
          <a key={s.channel} href={s.href} rel="nofollow noopener" target={s.channel === "email" ? undefined : "_blank"}
            className="inline-flex min-h-11 items-center px-2 font-medium text-foreground underline underline-offset-4">{s.label}</a>
        ))}
      </p>

      <p className="mt-6 text-base leading-7 text-muted-foreground">{v.why}</p>

      <dl className="mt-6 space-y-1 text-[15px] leading-7">
        {v.priceLevel && <div className={ROW}><dt className="font-semibold">Price</dt><dd>{v.priceLevel}</dd></div>}
        <div className={ROW}><dt className="font-semibold">Korean phone number</dt><dd>{v.koreanPhoneRequired === "yes" ? "Needed" : v.koreanPhoneRequired === "no" ? "Not needed" : notConfirmed}</dd></div>
        <div className={ROW}><dt className="font-semibold">When slots open</dt><dd>{v.releaseRule ?? notConfirmed}</dd></div>
        <div className={ROW}><dt className="font-semibold">Deposit</dt><dd>{v.deposit ?? notConfirmed}</dd></div>
        <div className={ROW}><dt className="font-semibold">Walk-in</dt><dd>{v.walkIn ?? notConfirmed}</dd></div>
      </dl>

      <p className="mt-6 text-base" data-testid="venue-plan">
        <Link prefetch={false} href={plan.href} className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2 hover:text-primary/80">
          {plan.label}
        </Link>
        <span className="ml-1 text-muted-foreground">No account needed for your first plan.</span>
      </p>

      {v.tips.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">Tips</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] leading-7 text-muted-foreground">{v.tips.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
      )}

      <section className="mt-8 space-y-4 text-[15px] leading-7">
        <h2 className="text-lg font-semibold">Questions</h2>
        {faq.map((f) => (<div key={f.question}><h3 className="font-semibold">{f.question}</h3><p className="text-muted-foreground">{f.answer}</p></div>))}
      </section>

      <footer className="mt-10 text-xs leading-6 text-muted-foreground" data-testid="venue-sources">
        <p>Sources: {v.sourceUrls.map((u, i) => (<span key={u}>{i > 0 && " · "}<a href={u} rel="nofollow noopener" className="underline underline-offset-2">{sourceHost(u)}</a></span>))}</p>
        <p>Last checked {v.checkedAt}. Rules change; check the booking page before you go.</p>
      </footer>
    </article>
  );
}
