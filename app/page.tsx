import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  CreditCard,
  MapPin,
  Route,
  Search,
  Star,
} from "@/components/ui/icons";
import { LOGO_LINK_CLASS, LogoMark } from "@/components/brand/logo-mark";
import { Button } from "@/components/ui/button";
import { ENABLED_CITIES } from "@/lib/cities";
import type { Metadata } from "next";
import { OrganizationJsonLd, WebsiteJsonLd } from "@/components/seo/json-ld";
import { absoluteUrl, pageMeta } from "@/lib/seo/meta";
import { LandingPlanner, LandingExploreLink, LandingSearch, LandingTripBuilder, LandingPresets } from "@/components/landing/planner";
import { LandingHero } from "@/components/landing/hero";
import { HeroHelperLinks, LandingHelpers } from "@/components/landing/helpers";
import { WeekendPicks } from "@/components/landing/weekend-picks";
import { GuideSpotLinks } from "@/components/landing/guide-spot-links";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { homeHubNames, homeLinkRows } from "@/lib/seo/home-links-snapshot";
import { homeGuideSpots, homeHubLinks, homeJournalLinks } from "@/lib/seo/home-links";
import { BLOG_POSTS } from "@/lib/blog/posts";

const CITY_OPTIONS = ENABLED_CITIES.slice(0, 8);
const FEATURED_CITIES = ENABLED_CITIES.slice(0, 6);

const PRODUCT_STEPS = [
  {
    icon: Search,
    title: "Pick the city",
    text: "Start with Seoul, Tokyo, Bangkok, Singapore, Osaka, Kyoto, Taipei or another supported city.",
  },
  {
    icon: Star,
    title: "Set your taste",
    text: "Food, cafes, culture, nightlife, markets, parks, shopping, vintage, street food, or a mix.",
  },
  {
    icon: Route,
    title: "Leave with a route",
    text: "Get a day-by-day plan with places, neighborhoods, timing, and notes that feel local.",
  },
];

function highQualityUnsplashUrl(imageUrl: string | undefined, width = 1200, quality = 90) {
  if (!imageUrl) return undefined;

  try {
    const url = new URL(imageUrl);
    if (url.hostname.includes("images.unsplash.com")) {
      url.searchParams.set("w", String(width));
      url.searchParams.set("q", String(quality));
      url.searchParams.set("auto", "format");
      url.searchParams.set("fit", "crop");
    }
    return url.toString();
  } catch {
    return imageUrl;
  }
}

// Self canonical lives here, not in the root layout: a root canonical is inherited by every page.
export const metadata: Metadata = pageMeta({
  title: "Localley - Your Local Friend in Asia",
  absoluteTitle: true,
  description: "Phrase cards, menu help, how to pay and spots open near you in Korea, Japan, Thailand, Vietnam, Taiwan and Singapore. Then a route through spots locals rate.",
  path: "/",
  image: absoluteUrl("/share/photo-v2-home.webp"),
  imageAlt: "Traveler with a backpack on a lantern-lit neighborhood street after rain",
});

export default function LandingPage() {
  // Static prerender ("/" ships as a static asset); the guide-spot links come from a committed snapshot of the live sitemap.
  const spotRows = homeLinkRows();
  return (
    <>
    <OrganizationJsonLd />
    <WebsiteJsonLd />
    <div className="min-h-screen bg-surface text-foreground selection:bg-primary/15 mobile-sticky-safe-space md:pb-0">
      <LandingPlanner cities={CITY_OPTIONS.map(({ name, slug, vibe }) => ({ name, slug, vibe }))}>

      <section className="relative overflow-hidden">
        <LandingHero />
        {/* Keep the copy readable on the left (desktop) and top/bottom (phone); the pins stay clear. */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background/85 via-background/10 to-background md:bg-gradient-to-r md:from-background md:from-25% md:via-background/70 md:via-40% md:to-transparent md:to-55%" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-background to-transparent" />

        <div className="container relative z-10 mx-auto flex min-h-[calc(100svh-4rem)] max-w-7xl flex-col justify-between gap-8 px-4 pb-28 pt-8 md:pb-10 md:justify-center md:px-6 lg:pb-16">
          <div data-hero-copy className="max-w-xl">
            <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-raised/85 px-3 py-1.5 text-sm font-semibold text-foreground backdrop-blur-sm">
              <MapPin className="h-4 w-4 text-primary" />
              Seoul restaurants, checked and dated
            </p>
            <h1 className="text-[2.5rem] font-black leading-[0.98] tracking-normal text-foreground min-[380px]:text-5xl min-[380px]:leading-[0.96] sm:text-6xl lg:text-7xl">
              Get a table at the Seoul restaurant you saved.
            </h1>
            {/* Phones get a two-line subtitle so the copy never reaches the pins; short phones drop it. */}
            <p className="mt-5 max-w-lg text-lg leading-7 text-foreground/90 md:hidden [@media(max-height:780px)]:hidden">
              See how foreigners book it. Or we book it for you.
            </p>
            <p className="mt-5 hidden max-w-lg text-xl leading-8 text-foreground/90 md:block">
              Type the restaurant you found on TikTok or Instagram. See if it books online without a Korean number, needs a Korean phone call, or takes walk-ins only. Hard cases? We book it in Korean for you.
            </p>
          </div>

          <div data-hero-copy className="max-w-xl space-y-4 md:space-y-5">
            <HeroHelperLinks />
            <div className="flex gap-3">
              <Button asChild size="lg" className="h-12 flex-1 whitespace-nowrap rounded-lg bg-primary px-4 sm:px-6 text-base sm:flex-none font-bold text-primary-foreground hover:bg-primary/90">
                <Link prefetch={false} href="/seoul/book" data-testid="hero-book-check">
                  Check a restaurant
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild size="lg" className="h-12 flex-1 whitespace-nowrap rounded-lg bg-raised/90 px-4 sm:px-6 text-base sm:flex-none font-semibold text-foreground backdrop-blur-sm hover:bg-overlay">
                <Link prefetch={false} href="/help">
                  Get help
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <LandingHelpers />

      {/* Push NT3: the email form sits right after the first helper section on phones (was y~8400 of 10944). */}
      <section className="ll-below-fold bg-surface px-4 py-8 md:px-6">
        <LocalleySignup source="home" className="mx-auto max-w-2xl" />
      </section>

      <section className="ll-below-fold bg-surface py-12">
        <div className="container mx-auto grid max-w-7xl items-start gap-8 px-4 md:grid-cols-[1fr_420px] md:px-6">
          <div className="max-w-xl">
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-primary">Then plan the day</p>
            <h2 className="mt-3 text-3xl font-black leading-tight text-foreground md:text-4xl">Pick a city and a vibe.</h2>
            <p className="mt-4 text-lg leading-8 text-muted-foreground">
              Localley finds the restaurants, cafes, alleys, markets and neighborhoods you would normally only hear about after you land.
            </p>
            <Button asChild variant="outline" size="lg" className="mt-6 h-12 rounded-lg bg-raised px-6 text-base font-semibold text-foreground hover:bg-overlay">
              <LandingExploreLink />
            </Button>
            <LandingSearch />
          </div>
          <LandingTripBuilder />
        </div>
      </section>

      <section data-testid="landing-pro" className="ll-below-fold bg-surface py-14">
        <div className="container mx-auto grid max-w-7xl gap-6 px-4 md:grid-cols-[1fr_0.9fr] md:px-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-foreground">Free first, Pro when you go</p>
            <h2 className="mt-3 text-3xl font-black leading-tight text-foreground md:text-5xl">
              Built for people with a ticket booked.
            </h2>
            <p className="mt-4 text-lg leading-8 text-muted-foreground">
              Your first trip plan is free with no sign-up. Pro plans every trip you want, with the full address of every stop.
            </p>
          </div>

          <div className="rounded-lg bg-raised p-5">
            <CreditCard className="mb-4 h-6 w-6 text-foreground" />
            <h3 className="text-2xl font-bold text-foreground">Pro starts at $9/month.</h3>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Pro is for regular travelers. Premium is for heavier planning, maps and high-capacity usage.
            </p>
            <Button asChild className="mt-5 h-12 w-full rounded-lg bg-primary text-primary-foreground hover:bg-primary/90">
              <Link prefetch={false} href="/pricing">
                Compare paid plans
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <LandingPresets />
      </LandingPlanner>



      <WeekendPicks />

      <section className="ll-below-fold bg-surface py-14 [--ll-h:900px] md:[--ll-h:490px] lg:[--ll-h:440px]">
        <div className="container mx-auto max-w-7xl px-4 md:px-6">
          <div className="max-w-2xl">
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-primary">The useful part</p>
            <h2 className="mt-3 text-3xl font-black leading-tight text-foreground md:text-5xl">
              Stop planning from 47 tabs.
            </h2>
            <p className="mt-4 max-w-2xl text-lg leading-8 text-muted-foreground">
              Localley turns scattered TikToks, blog posts, maps, and friend recommendations into one local-first route you can actually follow.
            </p>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {PRODUCT_STEPS.map((step) => (
              <div key={step.title} className="rounded-lg bg-raised p-5">
                <step.icon className="mb-4 h-6 w-6 text-primary" />
                <h3 className="text-xl font-bold text-foreground">{step.title}</h3>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{step.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="ll-below-fold bg-surface py-14 [--ll-h:1460px] md:[--ll-h:960px] lg:[--ll-h:770px]">
        <div className="container mx-auto max-w-7xl px-4 md:px-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.16em] text-foreground">Cities live now</p>
              <h2 className="mt-3 text-3xl font-black text-foreground md:text-5xl">Start where Localley is strongest.</h2>
            </div>
            <Button asChild variant="outline" className="h-11 rounded-lg bg-raised text-foreground hover:bg-overlay">
              <Link prefetch={false} href="/spots">See all spots</Link>
            </Button>
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURED_CITIES.map((city) => {
              const imageUrl = highQualityUnsplashUrl(city.heroImage, 1200, 90);

              return (
                <Link
                  prefetch={false}
                  key={city.slug}
                  href={`/spots/city/${city.slug}`}
                  className="group relative min-h-[180px] overflow-hidden rounded-lg bg-surface transition"
                >
                  {imageUrl && (
                    <Image
                      src={imageUrl}
                      alt=""
                      fill
                      className="object-cover transition duration-500 group-hover:scale-105"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      quality={90}
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/10" />
                  <div className="absolute inset-x-0 bottom-0 p-4">
                    <div className="flex items-center gap-2">
                      <span className="text-2xl">{city.emoji}</span>
                      <h3 className="text-xl font-black text-foreground">{city.name}</h3>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{city.vibe}</p>
                    <p className="mt-3 text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                      Browse local spots
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <GuideSpotLinks spots={homeGuideSpots(spotRows)} hubs={homeHubLinks(spotRows, homeHubNames())} posts={homeJournalLinks(BLOG_POSTS)} />

      <footer className="ll-below-fold bg-surface py-8">
        <div className="container mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 md:flex-row md:px-6">
          <Link href="/" prefetch={false} className={LOGO_LINK_CLASS}><LogoMark size="md" isLanding /></Link>
          <p className="text-sm text-muted-foreground">Your local friend in Asia.</p>
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            <Link href="/blog" className="hover:text-foreground">Journal</Link>
            {/* Push EK1: the indexed home page did not link the templates (a free-plan entry) or the newsletter. */}
            <Link href="/templates" prefetch={false} className="hover:text-foreground">Trip templates</Link>
            {/* Push PG2: /help/korea was "unknown to Google"; the home page only linked its /menu, /pay, /open children. */}
            <Link href="/help/korea" prefetch={false} className="hover:text-foreground">Korea travel help</Link>
            <Link href="/newsletter" prefetch={false} className="hover:text-foreground">Newsletter</Link>
            {/* Push EL2: no indexed page linked the comparison page. */}
            <Link href="/vs/wanderlog" prefetch={false} className="hover:text-foreground">Localley vs Wanderlog</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
          </nav>
        </div>
      </footer>
      <MobileSignupBar />
    </div>
    </>
  );
}

function MobileSignupBar() {
  return (
    <div className="fixed inset-x-0 bottom-0 z-50 bg-surface px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3 shadow-2xl shadow-black/40 backdrop-blur-xl md:hidden">
      <div className="mx-auto flex max-w-md items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-foreground">Your local friend in Asia</p>
          <p className="truncate text-xs text-foreground">Menus, paying, taxis, open now</p>
        </div>
        <Button asChild size="sm" className="h-11 shrink-0 rounded-lg bg-primary px-4 font-bold text-primary-foreground hover:bg-primary/90">
          <Link prefetch={false} href="/help">
            Get help
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>
    </div>
  );
}
