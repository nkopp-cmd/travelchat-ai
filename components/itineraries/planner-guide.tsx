import Link from "next/link";
import { FAQJsonLd } from "@/components/seo/json-ld";
import { TIER_CONFIGS } from "@/lib/subscription";
import type { PlannerCity } from "@/lib/cities-catalog";

// Push PG1: Google lists /itineraries/new as "Crawled - currently not indexed" (145 words, one H1 "Where to?").
// This server-rendered guide under the wizard says what the free planner gives, how it works and what Pro adds.
// No client JS: plain HTML in the cached page. Limits and prices come from TIER_CONFIGS, so they never drift.

/** Longest single-city trip the duration step allows (step-duration.tsx maxDays outside corridor mode). */
export const PLANNER_MAX_DAYS = 7;

const FREE = TIER_CONFIGS.free.limits;
const PRO = TIER_CONFIGS.pro;

function cityList(cities: PlannerCity[] | null): string {
  const names = (cities ?? []).slice(0, 8).map((c) => c.name);
  if (!names.length) return "Seoul, Tokyo, Osaka, Bangkok, Singapore and more cities in Asia";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export type PlannerFaq = { question: string; answer: string };

/** The FAQ shown on the page and sent as FAQPage schema (same text in both). */
export function plannerFaq(cities: PlannerCity[] | null): PlannerFaq[] {
  return [
    {
      question: "Is the trip planner really free?",
      answer: `Yes. Your first plan needs no account and no card. A free account then plans ${FREE.itinerariesPerMonth} trip a month and saves up to ${FREE.savedSpotsLimit} spots.`,
    },
    {
      question: "Which cities can I plan?",
      answer: `${cityList(cities)}. Each city in the list has enough rated spots to fill a full day plan.`,
    },
    {
      question: "Where do the spots in my plan come from?",
      answer: "Only from the spots on Localley for that city: places locals and our editors rate, each with its own page, map pin and opening notes. The planner does not invent places.",
    },
    {
      question: "How long can my trip be?",
      answer: `From 1 to ${PLANNER_MAX_DAYS} days in one city. Pick your interests and pace, and every day groups spots that are close to each other.`,
    },
    {
      question: "What does Pro add?",
      answer: `Pro plans every trip you want, shows full addresses for taxis and exports a clean PDF or email. It costs $${PRO.price} a month or $${PRO.yearlyPrice} a year.`,
    },
  ];
}

const STEPS = [
  { title: "Pick a city", body: "Choose where you go. The list shows how many rated spots each city has." },
  { title: "Set days and interests", body: "Food, cafes, nightlife, art, nature or shopping, at a relaxed or a packed pace." },
  { title: "Get your day-by-day plan", body: "Each day groups spots that are near each other, so you walk less and see more." },
];

export function PlannerGuide({ cities }: { cities: PlannerCity[] | null }) {
  const faq = plannerFaq(cities);
  return (
    <section data-testid="planner-guide" aria-labelledby="planner-guide-title" className="mx-auto w-full max-w-3xl px-4 pb-16 pt-10 text-foreground sm:px-6">
      <FAQJsonLd items={faq} />
      <h2 id="planner-guide-title" className="text-2xl font-semibold leading-tight sm:text-3xl">Free trip planner for Asia</h2>
      <p className="mt-3 text-base leading-7 text-muted-foreground">
        Tell Localley where you go and what you like. You get a day-by-day plan built only from spots locals rate in{" "}
        {cityList(cities)}. Your first plan is free and needs no sign-up.
      </p>

      <h3 className="mt-8 text-lg font-semibold">How it works</h3>
      <ol className="mt-3 grid gap-3 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="rounded-2xl bg-raised p-4">
            <span className="text-sm font-semibold text-primary">Step {i + 1}</span>
            <span className="mt-1 block font-semibold">{step.title}</span>
            <span className="mt-1 block text-sm leading-6 text-muted-foreground">{step.body}</span>
          </li>
        ))}
      </ol>

      <h3 className="mt-8 text-lg font-semibold">Free or Pro</h3>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        <li className="rounded-2xl bg-raised p-4">
          <span className="block font-semibold">Free</span>
          <span className="mt-1 block text-sm leading-6 text-muted-foreground">
            First plan with no account. Then {FREE.itinerariesPerMonth} plan a month, {FREE.savedSpotsLimit} saved spots and{" "}
            {FREE.chatMessagesPerDay} questions a day to a local guide.
          </span>
        </li>
        <li className="rounded-2xl bg-raised p-4">
          <span className="block font-semibold">Pro, ${PRO.price} a month</span>
          <span className="mt-1 block text-sm leading-6 text-muted-foreground">
            Plans for every trip, full addresses to show a taxi driver, clean PDF and email export.{" "}
            <Link href="/pricing" prefetch={false} className="font-semibold text-foreground underline underline-offset-2">Compare plans</Link>
          </span>
        </li>
      </ul>

      <h3 className="mt-8 text-lg font-semibold">Questions</h3>
      <dl className="mt-3 space-y-4">
        {faq.map((item) => (
          <div key={item.question}>
            <dt className="font-semibold">{item.question}</dt>
            <dd className="mt-1 text-sm leading-6 text-muted-foreground">{item.answer}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-8 text-sm text-muted-foreground">
        Want a ready route?{" "}
        <Link href="/templates" prefetch={false} className="font-semibold text-foreground underline underline-offset-2">Start from a trip template</Link>
        {" "}or{" "}
        <Link href="/spots" prefetch={false} className="font-semibold text-foreground underline underline-offset-2">browse spots by city</Link>.
      </p>
    </section>
  );
}
