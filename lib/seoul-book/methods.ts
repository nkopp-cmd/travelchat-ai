/** Booking method labels and tones: no data import, safe for client components (localley-seoul-book). */
export type BookingMethod =
  | "online-international" | "online-korean-only" | "phone-only" | "walk-in-queue" | "waitlist-app" | "mixed" | "unknown";

export const METHOD_LABEL: Record<BookingMethod, string> = {
  "online-international": "Book online, no Korean number needed",
  "online-korean-only": "Online booking needs a Korean phone number",
  "phone-only": "Booking by Korean phone call only",
  "walk-in-queue": "Walk in and queue",
  "waitlist-app": "Join the waitlist (app or kiosk)",
  mixed: "Several ways in",
  unknown: "Booking method not confirmed",
};

/** Traffic-light tone of a method: easy for a foreigner, needs effort, or needs Korean. */
export function methodTone(method: BookingMethod): "easy" | "effort" | "hard" {
  if (method === "online-international" || method === "walk-in-queue") return "easy";
  if (method === "waitlist-app" || method === "mixed") return "effort";
  return "hard";
}
