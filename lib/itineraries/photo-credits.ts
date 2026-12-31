/**
 * Credits of the photos in a social post, shown on the shared trip page of that post.
 * They travel as `photoCredits` on the first day of the saved trip, so no table or column is needed.
 * Any signed-in user can save a trip, so nothing here is trusted: plain text and https links only, with caps.
 */
export interface TripPhotoCredit {
  author: string;
  licence: string;
  /** Terms of the licence, from our own list; null when the name is not on it. */
  licenceUrl: string | null;
  /** Source page of the photo; null for our own photos. */
  page: string | null;
  place: string | null;
}

const MAX_CREDITS = 40;

/** Where the terms of a licence stand. The link never comes from the saved trip. */
export function licenceUrl(licence: string): string | null {
  const name = licence.trim();
  if (/^CC0\b/i.test(name)) return "https://creativecommons.org/publicdomain/zero/1.0/";
  if (/^public domain$/i.test(name)) return "https://creativecommons.org/publicdomain/mark/1.0/";
  const cc = /^CC BY(-SA)?(?: ([1-4]\.\d))?$/i.exec(name);
  // Without a version the exact terms are unknown: link the overview, not a version we guess.
  if (cc) return cc[2] ? `https://creativecommons.org/licenses/by${cc[1] ? "-sa" : ""}/${cc[2]}/` : "https://creativecommons.org/licenses/";
  const kogl = /\bKOGL Type ([1-4])$/i.exec(name);
  return kogl ? `https://www.kogl.or.kr/info/licenseType${kogl[1]}.do` : null;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function tripPhotoCredits(dailyPlans: unknown): TripPhotoCredit[] {
  const first: unknown = Array.isArray(dailyPlans) ? dailyPlans[0] : null;
  const raw = first && typeof first === "object" ? (first as { photoCredits?: unknown }).photoCredits : null;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const credits: TripPhotoCredit[] = [];
  for (const entry of raw.slice(0, MAX_CREDITS)) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const author = text(item.author, 160);
    const licence = text(item.licence, 80);
    if (!author || !licence) continue;
    const page = httpsUrl(item.page);
    const place = text(item.place, 120) || null;
    const key = page ?? `${author}|${licence}|${place}`;
    if (seen.has(key)) continue;
    seen.add(key);
    credits.push({ author, licence, licenceUrl: licenceUrl(licence), page, place });
  }
  return credits;
}
