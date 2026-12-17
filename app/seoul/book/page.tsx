import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { BreadcrumbJsonLd, FAQJsonLd } from "@/components/seo/json-ld";
import { MethodBadge } from "@/components/seoul-book/method-badge";
import { Utensils } from "@/components/ui/icons";
import { CONCIERGE_PRICE_CENTS } from "@/lib/concierge/request";
import { pageMeta } from "@/lib/seo/meta";
import { SEOUL_BOOK_CHECKED, categoryLabel, SEOUL_BOOK_PATH, SEOUL_BOOK_VENUES, searchText, venuePath } from "@/lib/seoul-book/venues";

export const metadata: Metadata = pageMeta({
  title: "Can I book this Seoul restaurant? Free booking checker",
  absoluteTitle: true,
  description: "Type a Seoul restaurant and see how foreigners get a table: online without a Korean number, Korean phone only, waitlist or walk-in. Checked by hand, with sources.",
  path: SEOUL_BOOK_PATH,
});

// Static HTML (served as an asset, scripts/cf-static-public-html.mjs). The filter is a tiny inline script; the list
// works without it. ?q= fills the box (links from TikTok and spot pages).
export const dynamic = "force-static";

const FILTER = `(()=>{const i=document.getElementById("book-q"),c=[...document.querySelectorAll("[data-book-q]")],n=document.getElementById("book-none"),a=document.getElementById("book-none-ask"),k=document.getElementById("book-count");if(!i)return;const run=()=>{const q=i.value.toLowerCase().trim();let s=0;for(const e of c){const m=!q||e.dataset.bookQ.includes(q);e.hidden=!m;if(m)s++}n.hidden=s>0;if(a)a.href="/seoul/reservations?venue="+encodeURIComponent(i.value.slice(0,300));k.textContent=s+" of "+c.length};const p=new URLSearchParams(location.search).get("q");if(p&&!i.value)i.value=p.slice(0,80);i.addEventListener("input",run);run()})()`;

const FAQ = [
  { question: "Can foreigners book Seoul restaurants without a Korean phone number?",
    answer: "Often yes. Catchtable Global and some official sites accept a foreign number or email. Korean Catchtable, Naver Booking and phone-only places usually need a Korean number or a Korean speaker." },
  { question: "What if the restaurant needs a Korean phone call?",
    answer: `Localley books it for you in Korean for USD ${CONCIERGE_PRICE_CENTS / 100} and confirms within 24 hours. If we cannot confirm a table within 48 hours, you get the full fee back.` },
];

export default function SeoulBookPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6" data-testid="seoul-book">
      <BreadcrumbJsonLd items={[{ name: "Home", url: "/" }, { name: "Seoul", url: "/spots/city/seoul" }, { name: "Restaurant booking checker", url: SEOUL_BOOK_PATH }]} />
      <FAQJsonLd items={FAQ} />
      <PageHeader eyebrow="Seoul restaurants" eyebrowIcon={Utensils} title="Can I book this Seoul restaurant?"
        lede="Saved a Seoul restaurant from TikTok or Instagram? Type its name. See how foreigners actually get a table: online, by phone, waitlist or walk-in." />

      <label htmlFor="book-q" className="mt-6 block text-sm font-medium text-foreground">Restaurant name (English or Korean)</label>
      <input id="book-q" type="search" autoComplete="off" enterKeyHint="search" maxLength={80} placeholder="e.g. Mingles, 진옥화, London Bagel"
        className="mt-2 min-h-12 w-full rounded-md bg-field px-3 text-base text-field-foreground outline-none placeholder:text-field-foreground/80 focus-visible:ring-[3px] focus-visible:ring-ring/50" />
      <p className="mt-2 text-xs text-muted-foreground"><span id="book-count">{SEOUL_BOOK_VENUES.length} of {SEOUL_BOOK_VENUES.length}</span> restaurants checked by hand · last check {SEOUL_BOOK_CHECKED}</p>

      <div id="book-none" hidden className="mt-4 rounded-2xl bg-surface p-4 shadow-surface" data-testid="book-none">
        <p className="font-semibold text-foreground">Not in our list yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          We can find out and book it for you in Korean for USD {CONCIERGE_PRICE_CENTS / 100}, refunded if we cannot confirm.{" "}
          <a id="book-none-ask" href="/seoul/reservations" className="font-semibold text-foreground underline underline-offset-2">Ask us to book it</a>
        </p>
      </div>

      <ul className="mt-4 space-y-2" data-testid="book-list">
        {SEOUL_BOOK_VENUES.map((v) => (
          <li key={v.slug} data-book-q={searchText(v)}>
            <Link prefetch={false} href={venuePath(v.slug)} className="block rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-surface/80">
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-foreground">{v.nameEn} <span className="font-normal text-muted-foreground">{v.nameKo}</span></span>
                <span className="text-xs text-muted-foreground">{v.district} · {categoryLabel(v.category)}</span>
              </span>
              <MethodBadge method={v.bookingMethod} className="mt-2" />
            </Link>
          </li>
        ))}
      </ul>
      <script dangerouslySetInnerHTML={{ __html: FILTER }} />

      <section className="mt-10 space-y-4 text-[15px] leading-7 text-muted-foreground [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground">
        <h2>How booking works in Seoul</h2>
        <p>Seoul restaurants use four ways in. <strong className="text-foreground">Catchtable Global</strong> is the international version of Korea&apos;s main booking app and works with a foreign phone number or email. Korean <strong className="text-foreground">Catchtable</strong> and <strong className="text-foreground">Naver Booking</strong> usually ask for a Korean phone number. Many small places take bookings only by phone, in Korean. Popular casual spots take no bookings: you queue, or join a waitlist on a kiosk at the door.</p>
        {FAQ.map((f) => (<div key={f.question}><h3 className="font-semibold text-foreground">{f.question}</h3><p>{f.answer}</p></div>))}
        <p>Want a table held without the Korean? <Link prefetch={false} href="/seoul/reservations" className="font-semibold text-foreground underline underline-offset-2">We book it for you</Link>.</p>
      </section>
    </div>
  );
}
