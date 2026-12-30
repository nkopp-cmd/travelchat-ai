import Link from "next/link";
import { FAQJsonLd } from "@/components/seo/json-ld";
import { TIER_CONFIGS } from "@/lib/subscription";
import type { PlannerCity } from "@/lib/cities-catalog";
import { getTemplateById } from "@/lib/templates";

// Push PG1: Google lists /itineraries/new as "Crawled - currently not indexed" (145 words, one H1 "Where to?").
// This server-rendered guide under the wizard says what the free planner gives, how it works and what Pro adds.
// No client JS: plain HTML in the cached page. Limits and prices come from TIER_CONFIGS, so they never drift.
// Push PG3 (URL Inspection 2026-12-09: still "Crawled - currently not indexed"): the intro and one sample day
// from the Foodie Tour template now come first in the HTML and sit above the city grid on desktop
// (app/itineraries/new/page.tsx); on phones the wizard stays first and the intro follows it.

/** Longest single-city trip the duration step allows (step-duration.tsx maxDays outside corridor mode). */
export const PLANNER_MAX_DAYS = 7;

const FREE = TIER_CONFIGS.free.limits;
const PRO = TIER_CONFIGS.pro;

const CITY_LIST = new Intl.ListFormat("en", { type: "conjunction" });

export type PlannerFaq = { question: string; answer: string };

/** The FAQ shown on the page and sent as FAQPage schema (same text in both). */
export function plannerFaq(cities: PlannerCity[] | null): PlannerFaq[] {
  return [
    {
      question: "Is the trip planner really free?",
      answer: `Yes. Your first plan needs no account and no card. A free account then plans ${FREE.itinerariesPerMonth} trip a month. Saving spots is free, with no limit.`,
    },
    {
      question: "Which cities can I plan?",
      answer: cities?.length
        ? `You can plan trips in ${CITY_LIST.format(cities.map((city) => city.name))}.`
        : "Check the destination picker above for the cities you can plan.",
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
      answer: `Pro plans every trip you want, shows full addresses for taxis and gives you ${PRO.limits.chatMessagesPerDay} chat questions a day. It costs $${PRO.price} a month or $${PRO.yearlyPrice} a year.`,
    },
  ];
}

const STEPS = [
  { title: "Pick a city", body: "Choose where you go. The list shows how many rated spots each city has." },
  { title: "Set days and interests", body: "Food, cafes, nightlife, art, nature or shopping, at a relaxed or a packed pace." },
  { title: "Get your day-by-day plan", body: "Each day groups spots that are near each other, so you walk less and see more." },
];

/** Day 1 of the Foodie Tour template in its sample city. Every stop is a spot page on Localley (live ids). */
export const PLANNER_SAMPLE_DAY = {
  templateId: "foodie-tour",
  templateName: "Foodie Tour",
  city: "Bangkok",
  title: "Old Town to Chinatown",
  stops: [
    { time: "Morning", name: "Tha Tien Community", spotId: "c16450be-8239-4bf5-8b19-c4d9b1101340", note: "Walk the old pier lanes next to Wat Pho while the shophouses open." },
    { time: "Lunch", name: "Pad Thai Thipsamai", spotId: "9056399b-3c4e-481d-aad6-92fa767eb23e", note: "The best-known pad Thai in Bangkok. Come early, the queue grows fast." },
    { time: "Afternoon", name: "Hong Sieng Kong in Talat Noi", spotId: "ab702e06-2db3-4f37-a5c3-6000ce5f92f6", note: "A riverside cafe in an old Chinese house, full of antiques." },
    { time: "Evening", name: "Chinatown Yaowarat Road", spotId: "02373374-6b60-4039-a990-124061fdc550", note: "The street food strip comes alive after dark. Graze from stall to stall." },
    { time: "Late", name: "Pak Khlong Flower Market", spotId: "a0874248-815a-40f2-ad18-286f3068714e", note: "The wholesale flower market is busiest at night. End the day here." },
  ],
} as const;

export function plannerSampleDayHref() {
  const params = new URLSearchParams({ template: PLANNER_SAMPLE_DAY.templateId, city: PLANNER_SAMPLE_DAY.city });
  return `/itineraries/new?${params.toString()}`;
}

/** Intro + sample day. First in the HTML; above the city grid on desktop, under the wizard on phones. */
export function PlannerIntro({ cities }: { cities: PlannerCity[] | null }) {
  const day = PLANNER_SAMPLE_DAY;
  return (
    <section data-testid="planner-intro" aria-labelledby="planner-intro-title" className="mx-auto w-full max-w-3xl px-4 pt-10 text-foreground sm:px-6 lg:max-w-6xl lg:pb-2 lg:pt-6">
      <h2 id="planner-intro-title" className="text-2xl font-semibold leading-tight sm:text-3xl">Free trip planner for Asia</h2>
      <p className="mt-3 text-base leading-7 text-muted-foreground">
        Tell Localley where you go and what you like. You get a day-by-day plan built only from spots locals rate.
        {cities?.length ? (
          <> Choose a destination such as {CITY_LIST.format(cities.slice(0, 3).map((city) => city.name))}.</>
        ) : null}
        {" "}Your first plan is free and needs no sign-up.
      </p>

      <div data-testid="planner-sample-day" className="mt-5 rounded-2xl bg-raised p-4 sm:p-5">
        <h3 className="text-lg font-semibold">
          Sample day: {day.templateName} template, {day.city}, day 1
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">{day.title}. Each stop is close to the next, so you walk less and eat more.</p>
        <ol className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {day.stops.map((stop) => (
            <li key={stop.spotId} className="rounded-xl bg-background/60 p-3">
              <span className="block text-xs font-semibold uppercase tracking-wide text-primary">{stop.time}</span>
              <Link href={`/spots/${stop.spotId}`} prefetch={false} className="mt-1 block font-semibold underline-offset-2 hover:underline">{stop.name}</Link>
              <span className="mt-1 block text-sm leading-6 text-muted-foreground">{stop.note}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm">
          <Link href={plannerSampleDayHref()} prefetch={false} className="font-semibold text-foreground underline underline-offset-2">
            Plan all {getTemplateById(day.templateId)?.days ?? 4} days of this trip
          </Link>
        </p>
      </div>
    </section>
  );
}

export function PlannerGuide({ cities }: { cities: PlannerCity[] | null }) {
  const faq = plannerFaq(cities);
  return (
    <section data-testid="planner-guide" aria-labelledby="planner-guide-title" className="mx-auto w-full max-w-3xl px-4 pb-16 pt-8 text-foreground sm:px-6">
      <FAQJsonLd items={faq} />
      <h2 id="planner-guide-title" className="text-xl font-semibold leading-tight sm:text-2xl">How the free planner works</h2>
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
            First plan with no account. Then {FREE.itinerariesPerMonth} plan a month, free saved spots and{" "}
            {FREE.chatMessagesPerDay} questions a day to a local guide.
          </span>
        </li>
        <li className="rounded-2xl bg-raised p-4">
          <span className="block font-semibold">Pro, ${PRO.price} a month</span>
          <span className="mt-1 block text-sm leading-6 text-muted-foreground">
            Plans for every trip, full addresses to show a taxi driver, {PRO.limits.chatMessagesPerDay} chat questions a day.{" "}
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
