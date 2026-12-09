import type { NewsletterIssue } from "../../../emails/newsletter-issue-email";

// Issue 2, 2026-12-09: announces spot chat, photos and reviews (shared/plans/localley-spot-live-community.md item 8).
// Features verified on production d2580161 by claude-work/localley-spot-journey/journey.mjs (2026-12-09).
const SITE = "https://www.localley.io";
const utm = (path: string) => `${SITE}${path}${path.includes("?") ? "&" : "?"}utm_source=newsletter&utm_medium=email&utm_campaign=2026-12-spot-chat`;
const spot = (id: string) => utm(`/spots/${id}`);

// Approval tag for the list send (PRIME RULE 4: publish + Telegram preview; Nils' "no" blocks).
export const approval = "NL-20261209";

export const issue: NewsletterIssue = {
  subject: "New on Localley: ask the people who are at the spot right now",
  preview: "Every spot page now has a live chat, photos and reviews from travellers and locals.",
  title: "Ask the people who are there now",
  intro:
    "Is the market busy? Is the view clear today? Every spot page on Localley now has a live chat. Ask people who are there, share a photo, and read reviews from travellers and locals.",
  hero: { photo: "seoul", alt: "Neon signs in a Seoul side street at night", credit: "Photo: Unsplash" },
  trend: {
    icon: "pin",
    eyebrow: "New · Spot chat",
    title: "A live chat on every spot page",
    body: "Open a spot and scroll to the chat. Messages arrive in about one second. Add a photo of the queue, the weather or the menu. Anyone can read; sign up to write.",
    url: spot("0372dfe5-4d92-458a-a1b1-287ad3a3430f"),
    linkLabel: "Try it at Sajik Park, Seoul",
  },
  tip: {
    icon: "fire",
    eyebrow: "New · Reviews with photos",
    title: "Rate a place after your visit",
    body: "Give 1 to 5 stars, write what helped you, and add up to six photos. The spot page shows the average and the newest reviews first. Your posts are listed on your profile.",
    url: utm("/spots?city=seoul"),
    linkLabel: "Find a Seoul spot to review",
  },
  picks: [
    {
      city: "Safety",
      title: "Report anything that is wrong",
      body: "Every message, photo and review has a Report button. We check reports and hide content that breaks the rules. We remove location data from photos before they are shown.",
      url: utm("/spots?city=seoul"),
      linkLabel: "Explore Seoul",
    },
  ],
  cta: { label: "Open a spot and say hello", url: spot("0372dfe5-4d92-458a-a1b1-287ad3a3430f") },
  sources: "Photo: Unsplash. Features live since 9 Dec 2026.",
};
