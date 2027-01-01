import type { Metadata } from "next";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { DayPlanLink } from "@/components/help/help-plan-link";
import { BreadcrumbJsonLd } from "@/components/seo/json-ld";
import { absoluteUrl, pageMeta } from "@/lib/seo/meta";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ArrowLeft, Languages } from "@/components/ui/icons";
import { HELP_COUNTRIES, helpCountry, helpPhrases, type HelpCountry } from "@/lib/help/phrases";
import { helpCountryPosts } from "@/lib/blog/posts";
import { HelpJournalLinks } from "@/components/help/journal-links";
import { PostToursInline, PostToursLink } from "@/components/blog/post-tours-link";
import { ConciergeLine } from "@/components/concierge/concierge-cta";

// Static per country: the cards open with CSS :target only (no client JS), so they keep working without signal.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return HELP_COUNTRIES.map((country) => ({ country: country.slug }));
}

const shareImageAlt = {
  korea: "Korean side dishes and metal chopsticks on a restaurant table",
  japan: "A ceramic cup of green tea and a rice bowl on a red tray",
  thailand: "A bowl of Thai noodle soup with lime wedges and herbs",
  vietnam: "Vietnamese iced coffee and a metal coffee filter on a blue table",
  taiwan: "Steamed buns in a bamboo basket at an evening food stall",
  singapore: "Coffee and kaya toast on a green hawker-centre table",
} satisfies Record<HelpCountry["slug"], string>;

export async function generateMetadata({ params }: { params: Promise<{ country: string }> }): Promise<Metadata> {
  const country = helpCountry((await params).country);
  return country
    ? pageMeta({
      title: `Help me say this in ${country.languageName}`,
      description: `Show-to-staff ${country.languageName} phrase cards for ${country.name}: ordering, paying, directions, allergies and emergencies.`,
      path: `/help/${country.slug}`,
      image: absoluteUrl(`/share/photo-v2-help-${country.slug}.webp`),
      imageAlt: shareImageAlt[country.slug],
    })
    : {};
}

/** "{n}" marks a number the traveller points at or shows with fingers. */
function withBlank(text: string) {
  return text.split("{n}").flatMap((part, i) => (i === 0 ? [part] : [<span key={i} className="mx-1 inline-block h-[0.2em] min-w-[1.5em] rounded-full bg-current align-baseline" aria-label="number">&nbsp;</span>, part]));
}

export default async function HelpCountryPage({ params }: { params: Promise<{ country: string }> }) {
  const country = helpCountry((await params).country);
  if (!country) notFound();
  const groups = helpPhrases(country);
  // Korean wraps at spaces; Japanese and Chinese have none and must keep normal breaking.
  const wrap = country.language === "ko" ? "[word-break:keep-all]" : "";
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6" lang="en">
      <BreadcrumbJsonLd items={[{ name: "Home", url: "/" }, { name: "Help", url: "/help" }, { name: country.name, url: `/help/${country.slug}` }]} />
      <Link prefetch={false} href="/help" className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> All countries
      </Link>
      <PageHeader eyebrow={`${country.flag} ${country.name}`} eyebrowIcon={Languages} title="Help me say this"
        lede={`Tap a phrase to show it full screen in ${country.languageName}.`} />
      <Link prefetch={false} href={`/help/${country.slug}/menu`} className="mt-4 flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-surface p-4 font-semibold text-foreground shadow-surface hover:bg-raised">
        Help me order this <span className="text-sm font-normal text-muted-foreground">Menu photo to English</span>
      </Link>
      <Link prefetch={false} href={`/help/${country.slug}/pay`} className="mt-4 flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-surface p-4 font-semibold text-foreground shadow-surface hover:bg-raised">
        How can I pay here? <span className="text-sm font-normal text-muted-foreground">Cards, cash, wallets, transit</span>
      </Link>
      <Link prefetch={false} href={`/help/${country.slug}/open`} className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-surface p-4 font-semibold text-foreground shadow-surface hover:bg-raised">
        Find somewhere open nearby <span className="text-sm font-normal text-muted-foreground">Spots within 2 km, hours</span>
      </Link>
      {/* Push PZ2: the guide's only booking step was the end box. Server HTML, src help-top. */}
      <PostToursInline city={country.name} source="help-top" />
      {/* Push OD3: Korea guide links the Seoul table booking. Server HTML. */}
      {country.slug === "korea" ? <ConciergeLine source="help" /> : null}
      {/* Push NV2: the form sat in the last phone screen (y 5705 of 6029); it now follows the first phrase group. */}
      {groups.map((group, index) => [
        <section key={group.id} aria-labelledby={`h-${group.id}`} className="mt-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3">
            <h2 id={`h-${group.id}`} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{group.title}</h2>
            {index === 0 && <DayPlanLink countrySlug={country.slug} />}
          </div>
          <ul className="flex flex-col gap-2">
            {group.phrases.map((phrase) => (
              <li key={phrase.id}>
                <a id={`phrase-${phrase.id}`} href={`#card-${phrase.id}`}
                  className="block scroll-mt-24 rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                  <span lang={country.language} className={`block text-xl font-semibold leading-snug text-foreground ${wrap}`}>{withBlank(phrase.text)}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{phrase.en.replace("{n}", "…")}</span>
                </a>
                {/* Full-screen card: shown while its id is the URL fragment. */}
                <div id={`card-${phrase.id}`} data-fullscreen-card role="dialog" aria-modal="true"
                  aria-label={phrase.en.replace("{n}", "…")} tabIndex={-1}
                  className="fixed inset-0 z-[60] hidden flex-col overflow-y-auto bg-foreground p-6 text-background target:flex">
                  <a href={`#phrase-${phrase.id}`} className="ml-auto inline-flex min-h-11 items-center rounded-full bg-background px-5 text-base font-semibold text-foreground">Close</a>
                  <div className="flex flex-1 flex-col justify-center gap-6">
                    <p lang={country.language} className={`text-[clamp(2.5rem,9vw,4.5rem)] font-bold leading-tight ${wrap}`}>{withBlank(phrase.text)}</p>
                    {phrase.roman && <p className="text-xl text-background/75">{phrase.roman.replace("{n}", "…")}</p>}
                    <p className="text-lg text-background/60">{phrase.en.replace("{n}", "…")}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>,
        index === 0 ? <LocalleySignup key="newsletter-signup" source="help" className="mt-8" /> : null,
      ])}
      {groups.length ? null : <LocalleySignup source="help" className="mt-10" />}
      {/* Push GC3: one GetYourGuide country search; /go/gyg adds the partner id at click time. */}
      <PostToursLink city={country.name} placement="help" />
      {/* Push EI2: the country guide is indexable; the /pay tool that linked these posts is noindex. */}
      <HelpJournalLinks posts={helpCountryPosts(country.slug)} id="help-journal" />
      {!groups.length && <DayPlanLink countrySlug={country.slug} />}
    </div>
  );
}
