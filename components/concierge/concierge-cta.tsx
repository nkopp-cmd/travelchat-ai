import Link from "next/link";
import { CONCIERGE_PRICE_CENTS } from "@/lib/concierge/request";
import { SEOUL_BOOK_PATH, SEOUL_BOOK_VENUES, takesTableBookings, venueForSpot, venuePath, verdict } from "@/lib/seoul-book/venues";

const LINK = "font-semibold text-foreground underline underline-offset-2";

/**
 * CN1: small server-rendered link to the Seoul table booking page (0 KB JS).
 * B8 (localley-seoul-book.md): a spot that is a checked venue leads with its booking answer;
 * every other Seoul table spot gets one line to the checker under the concierge card.
 */
export function ConciergeCta({ venue, spotId, className }: { venue: string; spotId?: string; className?: string }) {
  const checked = venueForSpot(spotId);
  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      {checked ? (
        <Link prefetch={false} data-testid="spot-book-answer" href={venuePath(checked.slug)}
          className="block rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-surface/80">
          <span className="block text-sm font-semibold text-foreground">How to book {checked.nameEn} as a foreigner</span>
          <span className="mt-1 block text-sm text-muted-foreground">{verdict(checked)}</span>
        </Link>
      ) : null}
      {checked && !takesTableBookings(checked) ? null : (
        <Link prefetch={false} data-testid="concierge-cta" href={`/seoul/reservations?venue=${encodeURIComponent(venue)}`}
          className="block rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-surface/80">
          <span className="block text-sm font-semibold text-foreground">Need a table here? We book it for you</span>
          <span className="mt-1 block text-sm text-muted-foreground">
            We book in Korean and confirm within 24 h. USD {CONCIERGE_PRICE_CENTS / 100}, refunded if we cannot.
          </span>
        </Link>
      )}
      {checked ? null : (
        <p data-testid="spot-book-checker" className="px-1 text-sm leading-6 text-muted-foreground">
          Saved another Seoul restaurant?{" "}
          <Link prefetch={false} href={SEOUL_BOOK_PATH} className={LINK}>See how {SEOUL_BOOK_VENUES.length} restaurants take bookings</Link>.
        </p>
      )}
    </div>
  );
}

/** Push OD3: one-line link to /seoul/reservations for the Seoul hub and the Korea help guide (0 KB JS). B8 adds the checker. */
export function ConciergeLine({ source, className }: { source: "hub" | "help"; className?: string }) {
  return (
    <p data-testid={`concierge-line-${source}`} className={className ?? "mt-3 text-sm leading-6 text-muted-foreground"}>
      Saved a Seoul restaurant?{" "}
      <Link prefetch={false} data-testid={`book-checker-${source}`} href={SEOUL_BOOK_PATH} className={LINK}>
        Check how it takes bookings
      </Link>
      . Want a table held?{" "}
      <Link prefetch={false} href="/seoul/reservations" className={LINK}>
        We book it in Korean for USD {CONCIERGE_PRICE_CENTS / 100}
      </Link>
      , refunded if we cannot.
    </p>
  );
}
