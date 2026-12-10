import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ConciergeForm } from "@/components/concierge/concierge-form";
import { Utensils } from "@/components/ui/icons";
import { ReservationsGuide } from "@/components/concierge/reservations-guide";
import { CONCIERGE_NOTICES as NOTICES } from "@/lib/concierge/request";


export const dynamic = "force-static";
export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(NOTICES).map((state) => ({ state }));
export const metadata: Metadata = { title: "Seoul table booking | Localley", robots: { index: false, follow: true } };

export default async function NoticePage({ params }: { params: Promise<{ state: string }> }) {
  const { state } = await params;
  const message = (NOTICES as Record<string, string>)[state];
  if (!message) notFound();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6">
      <PageHeader eyebrow="Seoul table booking" eyebrowIcon={Utensils} title="We book your Seoul table" />
      <p role="status" data-testid="concierge-notice" className="mt-6 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-[15px]">
        {message}
      </p>
      <ConciergeForm className="mt-6" />
      <ReservationsGuide />
    </div>
  );
}
