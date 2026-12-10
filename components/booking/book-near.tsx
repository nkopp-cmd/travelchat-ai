import { BedDouble, Ticket } from "lucide-react";
import { bookNearRows, type BookNearSource } from "@/lib/booking/book-near";

/**
 * Push BK1: "Book near this spot" (spot pages) and "Book your stay" (city hubs). Server HTML only (no client chunk),
 * below the fold, fixed row height, so it adds no JS and no layout shift. Null when no partner id is set.
 */
export function BookNear({
  city, countryCode, coords, area, spotId, source,
}: {
  city: string | null | undefined;
  countryCode?: string | null;
  coords?: { lat: number; lng: number } | null;
  area?: string | null;
  spotId?: string | null;
  source: BookNearSource;
}) {
  const rows = bookNearRows({ city, countryCode, coords, area, spotId }, source);
  if (rows.length === 0) return null;
  const heading = source === "book-spot" ? "Book near this spot" : `Book your ${rows[0].kind === "stay" ? "stay" : "tours"} in ${city}`;
  return (
    <section aria-labelledby={`book-near-${source}`} data-testid="book-near" className="mt-8 rounded-2xl bg-surface p-4 shadow-surface sm:p-5">
      <h2 id={`book-near-${source}`} className="text-lg font-semibold text-foreground">{heading}</h2>
      <ul className="mt-3 space-y-2">
        {rows.map((row) => {
          const Icon = row.kind === "stay" ? BedDouble : Ticket;
          return (
            <li key={row.kind}>
              <a
                href={row.href}
                target="_blank"
                rel="sponsored nofollow noopener noreferrer"
                data-testid={`book-near-${row.kind}`}
                data-partner={row.partner}
                className="flex min-h-16 items-center gap-3 rounded-2xl bg-raised p-3 text-foreground transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary" aria-hidden="true">
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-snug">{row.title}</span>
                  <span className="block text-sm text-muted-foreground">{row.detail}</span>
                </span>
                <span className="shrink-0 text-sm font-semibold text-primary">{row.kind === "stay" ? "See stays" : "See tours"}</span>
              </a>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">We may earn a commission when you book.</p>
    </section>
  );
}
