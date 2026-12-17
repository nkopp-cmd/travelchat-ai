import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { ConciergeForm } from "@/components/concierge/concierge-form";
import { ReservationsGuide } from "@/components/concierge/reservations-guide";
import { BreadcrumbJsonLd } from "@/components/seo/json-ld";
import { Utensils } from "@/components/ui/icons";
import { pageMeta } from "@/lib/seo/meta";

export const metadata: Metadata = pageMeta({
  title: "Seoul restaurant reservations, booked for you (USD 15)",
  description: "Hard-to-book Seoul restaurant or pop-up? We call or book it in Korean (Catchtable, Naver) and confirm within 24 hours. USD 15, full refund if we cannot confirm.",
  path: "/seoul/reservations",
});

// Public, static and edge-cached. The form posts to /api/concierge/request, which opens Stripe Checkout.
export const dynamic = "force-static";

export default function SeoulReservationsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6">
      <BreadcrumbJsonLd items={[{ name: "Home", url: "/" }, { name: "Seoul", url: "/spots/city/seoul" }, { name: "Reservations", url: "/seoul/reservations" }]} />
      <PageHeader eyebrow="Seoul table booking" eyebrowIcon={Utensils} title="We book your Seoul table"
        lede="Many Seoul restaurants take bookings only by Korean phone call, Naver Booking or Korean Catchtable, which need a Korean number. Tell us where and when. We book it for you and confirm within 24 hours." />
      <p className="mt-3 text-sm text-muted-foreground" data-testid="reservations-checker-link">
        Some places take foreign bookings on Catchtable Global.{" "}
        <Link prefetch={false} href="/seoul/book" className="font-semibold text-foreground underline underline-offset-2">Check your restaurant first</Link>, free.
      </p>
      <ConciergeForm className="mt-8" />
      <ReservationsGuide />
    </div>
  );
}
