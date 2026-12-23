import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { BreadcrumbJsonLd, FAQJsonLd } from "@/components/seo/json-ld";
import { BookFilter } from "@/components/seoul-book/book-filter";
import { Utensils } from "@/components/ui/icons";
import { CONCIERGE_PRICE_CENTS } from "@/lib/concierge/request";
import { pageMeta } from "@/lib/seo/meta";
import { SEOUL_BOOK_CHECKED, categoryLabel, SEOUL_BOOK_PATH, SEOUL_BOOK_VENUES, searchText } from "@/lib/seoul-book/venues";

export const metadata: Metadata = pageMeta({
  title: "Can I book this Seoul restaurant? Free booking checker",
  absoluteTitle: true,
  description: "Type a Seoul restaurant and see how foreigners get a table: online without a Korean number, Korean phone only, waitlist or walk-in. Checked against sources, with dates.",
  path: SEOUL_BOOK_PATH,
});

// Static HTML (served as an asset, scripts/cf-static-public-html.mjs). The list is server HTML; BookFilter (client)
// filters it and reads ?q= (links from TikTok and spot pages).
export const dynamic = "force-static";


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

      <BookFilter priceUsd={CONCIERGE_PRICE_CENTS / 100} items={SEOUL_BOOK_VENUES.map((v) => ({
        slug: v.slug, nameEn: v.nameEn, nameKo: v.nameKo, district: v.district, category: categoryLabel(v.category), method: v.bookingMethod, q: searchText(v),
      }))} />
      <p className="mt-6 text-xs text-muted-foreground">Last check {SEOUL_BOOK_CHECKED}. Rules change; check the booking page before you go.</p>

      <section className="mt-10 space-y-4 text-[15px] leading-7 text-muted-foreground [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground">
        <h2>How booking works in Seoul</h2>
        <p>Seoul restaurants use four ways in. <strong className="text-foreground">Catchtable Global</strong> is the international version of Korea&apos;s main booking app and works with a foreign phone number or email. Korean <strong className="text-foreground">Catchtable</strong> and <strong className="text-foreground">Naver Booking</strong> usually ask for a Korean phone number. Many small places take bookings only by phone, in Korean. Popular casual spots take no bookings: you queue, or join a waitlist on a kiosk at the door.</p>
        {FAQ.map((f) => (<div key={f.question}><h3 className="font-semibold text-foreground">{f.question}</h3><p>{f.answer}</p></div>))}
        <p>Want a table held without the Korean? <Link prefetch={false} href="/seoul/reservations" className="font-semibold text-foreground underline underline-offset-2">We book it for you</Link>.</p>
      </section>
    </div>
  );
}
