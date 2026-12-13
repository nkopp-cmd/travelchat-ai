import Link from "next/link";
import { CONCIERGE_PRICE_CENTS } from "@/lib/concierge/request";

/** CN1: small server-rendered link to the Seoul table booking page (0 KB JS). */
export function ConciergeCta({ venue, className }: { venue: string; className?: string }) {
  return (
    <Link prefetch={false} data-testid="concierge-cta" href={`/seoul/reservations?venue=${encodeURIComponent(venue)}`}
      className={`block rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-surface/80 ${className ?? ""}`}>
      <span className="block text-sm font-semibold text-foreground">Need a table here? We book it for you</span>
      <span className="mt-1 block text-sm text-muted-foreground">
        We book in Korean and confirm within 24 h. USD {CONCIERGE_PRICE_CENTS / 100}, refunded if we cannot.
      </span>
    </Link>
  );
}

/** Push OD3: one-line link to /seoul/reservations for the Seoul hub and the Korea help guide (0 KB JS). */
export function ConciergeLine({ source, className }: { source: "hub" | "help"; className?: string }) {
  return (
    <p data-testid={`concierge-line-${source}`} className={className ?? "mt-3 text-sm leading-6 text-muted-foreground"}>
      Want a table held?{" "}
      <Link prefetch={false} href="/seoul/reservations" className="font-semibold text-foreground underline underline-offset-2">
        We book it in Korean for USD {CONCIERGE_PRICE_CENTS / 100}
      </Link>
      , refunded if we cannot.
    </p>
  );
}
