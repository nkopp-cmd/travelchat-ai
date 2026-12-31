import type { ReactNode } from "react";
import type { TripPhotoCredit } from "@/lib/itineraries/photo-credits";

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="nofollow noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
      {children}
    </a>
  );
}

/** One small line at the page end that opens the credits. Plain HTML: no script, and the credits are always in the page. */
export function TripPhotoCredits({ credits }: { credits: TripPhotoCredit[] }) {
  if (credits.length === 0) return null;
  return (
    <details id="credits" data-testid="trip-photo-credits" className="text-sm text-muted-foreground">
      <summary className="mx-auto w-fit cursor-pointer py-3 underline underline-offset-2">Photo and map credits</summary>
      <ul className="mt-2 space-y-2 break-words">
        {credits.map((credit) => (
          <li key={credit.page ?? `${credit.author}|${credit.licence}|${credit.place}`}>
            {credit.place ? `${credit.place}: ` : null}
            {credit.author}, {credit.licenceUrl ? <Out href={credit.licenceUrl}>{credit.licence}</Out> : credit.licence}
            {credit.page ? <>, <Out href={credit.page}>source</Out></> : null}
          </li>
        ))}
        <li>
          Map: <Out href="https://openfreemap.org">OpenFreeMap</Out>, <Out href="https://openmaptiles.org/">© OpenMapTiles</Out>,{" "}
          <Out href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</Out>
        </li>
      </ul>
    </details>
  );
}
