import { freePlannerHref } from "@/lib/planner-href";
import bundle from "./posts.generated.json";
import { tripStoryAlt } from "./trip-story";
import { ENABLED_CITIES, getCityByName, getCityBySlug } from "@/lib/cities";

/** Weekly blog (shared/plans/weekly-blog.md): Markdown files in content/blog, bundled by scripts/blog-index.mjs. */
export type BlogPost = {
  slug: string;
  file: string;
  title: string;
  description: string;
  published: string;
  updated: string;
  image?: string;
  imageAlt?: string;
  hero?: { base: string; alt: string };
  photo?: BlogPhoto;
  /** Trip-story plan T2: our own AI story image as the post's top image (4:5, no credit line). */
  illustration?: BlogIllustration;
  body: string;
  /** City of the post's own planner link (`/itineraries/new?city=<City>`), for the planner button under the post. */
  plannerCity?: string;
};

// "%2C" covers names with a region, e.g. "Ubud, Bali".
const PLANNER_CITY = /\(\/itineraries\/new\?city=([A-Z][A-Za-z]*(?:(?:%2C)?%20[A-Z][A-Za-z]*)*)\)/;

/**
 * Push CA4: the lead paragraphs (the answer) come before the photo, the rest after it (content first). On a phone the
 * photo then starts near the fold, so the first paint already shows the answer and the photo does not hold up LCP.
 * No "## " section -> the whole body is the lead.
 */
export function splitLead(body: string): { lead: string; rest: string } {
  const at = body.search(/^## /m);
  if (at <= 0) return at === 0 ? { lead: "", rest: body } : { lead: body, rest: "" };
  return { lead: body.slice(0, at).trimEnd(), rest: body.slice(at) };
}

/** Push CI1: the first "## " section of `rest`, then everything after it (the photo goes between, below the phone fold). */
export function splitFirstSection(rest: string): { first: string; after: string } {
  const at = rest.slice(3).search(/^## /m);
  if (!rest.startsWith("## ") || at < 0) return { first: rest, after: "" };
  // Push PX2: a first section with several "###" parts (seoul-street-food: 4 markets) put the top booking link at
  // 4.4 phone screens; cut it before its second "###" part, so the link follows the first part.
  const section = rest.slice(0, at + 3);
  const subs = [...section.matchAll(/^### /gm)];
  const cut = subs.length > 1 ? subs[1].index : at + 3;
  return { first: rest.slice(0, cut).trimEnd(), after: rest.slice(cut) };
}

/** Push BL2: the first planner link in the body names the post's city; none -> undefined. */
export function postPlannerCity(body: string): string | undefined {
  const match = PLANNER_CITY.exec(body);
  return match ? decodeURIComponent(match[1]) : undefined;
}

/** Planner URL for one city (the planner reads ?city= and opens at the trip-length step). */
export function plannerHref(city: string): string {
  return `/itineraries/new?city=${encodeURIComponent(city)}`;
}

// These stories explicitly describe a slow or easy trip. A walking route alone
// doesn't imply a pace. Leave ordinary city guides and multi-option articles alone.
const relaxedStories = new Set([
  "three-easy-days-in-chiang-mai-for-first-time-visitors",
  "singapore-at-a-slow-pace-for-four-days",
  "seoul-in-one-day-antiques-and-hillside-walks",
  "osaka-in-3-days-at-an-easy-pace",
  "tokyo-at-walking-pace-a-two-day-first-visit",
  "a-slow-one-day-trip-around-kuala-lumpur-chinatown",
  "bali-in-3-days-slow-paths-gardens-and-sea",
]);

export function postPlan(post: BlogPost) {
  const city = post.plannerCity;
  if (!city) return { body: post.body };
  const original = plannerHref(city);
  // Only illustrated trip stories have a fixed sequence of days. Never infer
  // a length from numbers in the title (prices, dates, alternative trips).
  const days = post.illustration ? post.body.match(/^## Day \d+:/gm)?.length
    : post.slug === "seoul-trip-cost" ? 5 : undefined;
  const pace = relaxedStories.has(post.slug) ? "relaxed" : undefined;
  const href = days ? freePlannerHref(city, days, pace) : original;
  return {
    href,
    days,
    pace,
    body: post.body.replaceAll(`](${original})`, `](${href})`),
  };
}

/** One own place photo (R2, /media/spot) at the top of a post, with its credit line. */
export type BlogPhoto = { src: string; alt: string; credit: string; width: number; height: number };

const OWN_PHOTO = /^\/media\/spot\/[0-9a-f-]{36}\/[0-9a-f]{64}\.webp$/;
const SIZE = /^(\d{2,5})x(\d{2,5})$/;

function parsePhoto(file: string, meta: Record<string, string>): BlogPhoto | undefined {
  if (!meta.photo) return undefined;
  if (!OWN_PHOTO.test(meta.photo)) throw new Error(`${file}: photo must be an own /media/spot/<id>/<sha>.webp path`);
  const size = SIZE.exec(meta.photoSize ?? "");
  if (!meta.photoAlt || !meta.photoCredit || !size) throw new Error(`${file}: photo needs photoAlt, photoCredit and photoSize (<w>x<h>)`);
  return { src: meta.photo, alt: meta.photoAlt, credit: meta.photoCredit, width: Number(size[1]), height: Number(size[2]) };
}

/** Own AI trip-story image (R2 trip-story/<sha>-1080|540.avif|webp, 1080x1350). Never captioned as a photo. */
export type BlogIllustration = { sha: string; alt: string; width: 1080; height: 1350 };

const SHA = /^[0-9a-f]{64}$/;
const HERO = /^\/share\/photo-v2-[a-z0-9]+(?:-[a-z0-9]+)*-hero$/;

function parseHero(file: string, meta: Record<string, string>): BlogPost["hero"] {
  if (!meta.hero) return undefined;
  if (!HERO.test(meta.hero) || !meta.imageAlt || meta.photo) {
    throw new Error(`${file}: hero needs a /share/photo-v2-…-hero path and imageAlt, and cannot be used with photo`);
  }
  return { base: meta.hero, alt: tripStoryAlt(meta.imageAlt) };
}

function parseIllustration(file: string, meta: Record<string, string>): BlogIllustration | undefined {
  if (!meta.illustration) return undefined;
  if (!SHA.test(meta.illustration)) throw new Error(`${file}: illustration must be a trip-story image sha (64 hex)`);
  if (meta.photo) throw new Error(`${file}: use photo or illustration, not both`);
  try {
    return { sha: meta.illustration, alt: tripStoryAlt(meta.illustrationAlt ?? ""), width: 1080, height: 1350 };
  } catch (error) {
    throw new Error(`${file}: illustrationAlt: ${(error as Error).message}`);
  }
}

const FILE = /^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parses one post file: a `---` front matter block of `key: value` lines, then Markdown. */
export function parsePost(file: string, source: string): BlogPost {
  const name = FILE.exec(file);
  if (!name) throw new Error(`${file}: name must be <yyyy-mm-dd>-<slug>.md`);
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
  if (!match) throw new Error(`${file}: missing front matter`);
  const meta: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  for (const key of ["title", "description", "published", "updated"]) {
    if (!meta[key]) throw new Error(`${file}: front matter needs ${key}`);
  }
  if (!DATE.test(meta.published) || !DATE.test(meta.updated)) throw new Error(`${file}: dates must be yyyy-mm-dd`);
  if (meta.published !== name[1]) throw new Error(`${file}: published must match the file date`);
  if (meta.updated < meta.published) throw new Error(`${file}: updated is before published`);
  return {
    slug: name[2], file, title: meta.title, description: meta.description,
    published: meta.published, updated: meta.updated,
    image: meta.image || undefined, imageAlt: meta.imageAlt || undefined,
    hero: parseHero(file, meta), photo: parsePhoto(file, meta),
    illustration: parseIllustration(file, meta), body: match[2].trim(),
    plannerCity: postPlannerCity(match[2]),
  };
}

/** All posts, newest first. */
export const BLOG_POSTS: BlogPost[] = (bundle as { file: string; source: string }[]).map((p) => parsePost(p.file, p.source));

export function blogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug);
}

export const BLOG_URL = "https://www.localley.io/blog";
export const BLOG_TITLE = "Localley Journal";
export const BLOG_DESCRIPTION = "Practical guides for travellers in Seoul and Asia: paying, getting around, eating and planning a day like a local.";

export function formatPostDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Cities the posts plan for, newest post first, each once. */
export function blogPlannerCities(posts: readonly BlogPost[] = BLOG_POSTS): string[] {
  return [...new Set(posts.flatMap((p) => (p.plannerCity ? [p.plannerCity] : [])))];
}

const SPOT_LINK = /\]\(\/spots\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[)#?]/g;

/** FD3: spot id -> the posts whose body links /spots/<id>, newest first, each post once. Pure: built from the bundled post bodies. */
export function spotJournalMap(posts: readonly BlogPost[] = BLOG_POSTS): Map<string, BlogPost[]> {
  const map = new Map<string, BlogPost[]>();
  const sorted = [...posts].sort((a, b) => b.published.localeCompare(a.published));
  for (const post of sorted) {
    for (const id of new Set(Array.from(post.body.matchAll(SPOT_LINK), (m) => m[1]))) {
      const list = map.get(id);
      if (list) list.push(post); else map.set(id, [post]);
    }
  }
  return map;
}

let bundledSpotJournal: Map<string, BlogPost[]> | undefined;

/** FD3: the Journal posts that link one spot (at most limit), from the bundled posts; no DB call. */
export function spotJournalPosts(spotId: string, limit = 4, posts?: readonly BlogPost[]): BlogPost[] {
  const map = posts ? spotJournalMap(posts) : (bundledSpotJournal ??= spotJournalMap());
  return (map.get(spotId.toLowerCase()) ?? []).slice(0, limit);
}

/** Trip-story plan T7: the newest trip-story post (own illustration + planner link) for one city, for its city pages. */
export function cityTripStory(cityName: string, posts: readonly BlogPost[] = BLOG_POSTS): BlogPost | undefined {
  return posts
    .filter((p) => p.illustration && p.plannerCity === cityName)
    .sort((a, b) => b.published.localeCompare(a.published))[0];
}

/** "paying-in-seoul" -> "paying-in" (a city tail of 1-2 words); other slugs have no series. */
export function postSeries(slug: string): string | undefined {
  const m = /^(.+-in)-[a-z]+(?:-[a-z]+)?$/.exec(slug);
  return m?.[1];
}

/**
 * Push EE1: "More from the Journal" under a post, so every post is linked from every other indexed post (crawl path
 * for posts Google has not found). Same planner city first (at most limit - 1), then same series (paying-in-* -> the other paying-in-*, at most limit - 1), then
 * the next older post (wrapping to the newest), then the newest others; the non-series part shows newest first.
 * The "next older" slot guarantees every post is linked by its newer neighbour, however many posts share a date.
 * Never the post itself, each post once, at most `limit`.
 */
export function relatedPosts(post: BlogPost, posts: readonly BlogPost[] = BLOG_POSTS, limit = 3): BlogPost[] {
  const max = Math.max(0, limit);
  const all = [...posts].sort((a, b) => b.published.localeCompare(a.published));
  const others = all.filter((p) => p.slug !== post.slug);
  if (max === 0 || others.length === 0) return [];
  // Push 2026-11-30 internal links: the other guides for the same planner city come first (each Seoul post links
  // the Seoul articles), then the series; both leave one slot for the "next older" post.
  // Guides (no trip-story illustration) come before trip stories, so a daily trip story never pushes a guide out.
  const sameCity = post.plannerCity ? others.filter((p) => p.plannerCity === post.plannerCity) : [];
  const city = [...sameCity.filter((p) => !p.illustration), ...sameCity.filter((p) => p.illustration)].slice(0, max - 1);
  const series = postSeries(post.slug);
  const same = series
    ? others.filter((p) => !city.includes(p) && postSeries(p.slug) === series).slice(0, Math.max(0, max - 1 - city.length))
    : [];
  const at = all.findIndex((p) => p.slug === post.slug);
  const next = at < 0 ? others[0] : all[(at + 1) % all.length];
  const picked = new Set<BlogPost>([...city, ...same]);
  picked.add(next);
  for (const p of others) {
    if (picked.size >= max) break;
    picked.add(p);
  }
  const rest = others.filter((p) => picked.has(p) && !city.includes(p) && !same.includes(p));
  return [...city, ...same, ...rest].slice(0, max);
}

/** ISO country of a post: its planner city, else the city tail of a "paying-in-<city>" slug, else a country tail. */
export function postCountryCode(post: Pick<BlogPost, "slug" | "plannerCity">): string | undefined {
  const city = post.plannerCity ? getCityByName(post.plannerCity) : undefined;
  if (city) return city.countryCode;
  const tail = /^paying-in-([a-z]+(?:-[a-z]+)?)$/.exec(post.slug)?.[1];
  const byCity = tail ? getCityBySlug(tail)?.countryCode : undefined;
  if (byCity) return byCity;
  // Country guides (e.g. "how-to-plan-a-trip-to-korea") link the plain planner; the slug's country tail maps them.
  const country = /-([a-z]+)$/.exec(post.slug)?.[1];
  return country ? HELP_COUNTRY_CODE[country] : undefined;
}

/** Push PX1: city for the booking links: the planner city, else the first enabled city of the post's country
 *  (a country guide such as "how-to-plan-a-trip-to-korea" links the plain planner and had no booking link). */
export function postBookingCity(post: Pick<BlogPost, "slug" | "plannerCity">): string | undefined {
  if (post.plannerCity) return post.plannerCity;
  const code = postCountryCode(post);
  return code ? ENABLED_CITIES.find((c) => c.countryCode === code)?.name : undefined;
}

/** Push EF2: Journal posts for one country (help pages link them); "paying-in" posts first, then the newest post of each city, then the rest. */
export function countryPosts(countryCode: string, posts: readonly BlogPost[] = BLOG_POSTS, limit = 3): BlogPost[] {
  const mine = posts.filter((p) => postCountryCode(p) === countryCode).sort((a, b) => b.published.localeCompare(a.published));
  const paying = mine.filter((p) => postSeries(p.slug) === "paying-in");
  // One post per city before a second post of the same city: several Bangkok posts must not push the only Chiang Mai
  // post out of the short list (2026-12-22).
  const rest = mine.filter((p) => !paying.includes(p));
  const newestOfCity = rest.filter((p, i) => rest.findIndex((o) => o.plannerCity === p.plannerCity) === i);
  return [...paying, ...newestOfCity, ...rest.filter((p) => !newestOfCity.includes(p))].slice(0, Math.max(0, limit));
}

/** Help country slug -> ISO code of lib/cities (push EF2 on /pay, EI2 on the indexed country guides). */
export const HELP_COUNTRY_CODE: Readonly<Record<string, string>> = { korea: "KR", japan: "JP", thailand: "TH", vietnam: "VN", taiwan: "TW", singapore: "SG" };

/** Push EI2: Journal posts for one /help/<country> slug. */
export function helpCountryPosts(slug: string, posts: readonly BlogPost[] = BLOG_POSTS, limit = 3): BlogPost[] {
  return countryPosts(HELP_COUNTRY_CODE[slug] ?? "", posts, limit);
}

/**
 * Push 2026-12-28: guides that Google did not know yet (URL Inspection), linked from the indexed pages that had no guide
 * link (/trending, /templates). Swap a slug when `scripts/seo/index-status.mjs` reports it as indexed.
 */
export const STARTER_GUIDE_SLUGS = ["seoul-hidden-gems", "bangkok-local-spots", "paying-in-seoul", "paying-in-singapore"] as const;

export function starterGuides(posts: readonly BlogPost[] = BLOG_POSTS): BlogPost[] {
  return STARTER_GUIDE_SLUGS.flatMap((slug) => posts.find((p) => p.slug === slug) ?? []);
}

/** Push EI2: every "paying-in" post, newest first (the indexed /help page links them all). */
export function payingPosts(posts: readonly BlogPost[] = BLOG_POSTS): BlogPost[] {
  return posts.filter((p) => postSeries(p.slug) === "paying-in").sort((a, b) => b.published.localeCompare(a.published));
}

/**
 * Push EL1: the Journal posts for one city page (planner city, or the "paying-in-<city>" slug), newest first, without
 * the trip-story post that CityTripStoryCard already shows. Gives the indexed A-Z hubs a crawl path to the posts.
 */
export function cityJournalPosts(city: { name: string; slug: string }, posts: readonly BlogPost[] = BLOG_POSTS, limit = 3): BlogPost[] {
  const story = cityTripStory(city.name, posts)?.slug;
  // The paying-in-<city> guide stays pinned first: it is the evergreen practical guide, and newer city posts
  // must not push it out of the short list (Push FC1, 2026-11-30).
  const paying = `paying-in-${city.slug}`;
  return posts
    .filter((p) => p.slug !== story && (p.plannerCity === city.name || p.slug === paying))
    .sort((a, b) => Number(b.slug === paying) - Number(a.slug === paying) || b.published.localeCompare(a.published))
    .slice(0, Math.max(0, limit));
}

/**
 * R2 2026-12-22: the Journal links of one spot page. Posts that link the spot come first, then guides for its city, then
 * guides for its country. The city and country guides rotate by spot id: before, every spot page linked the same three
 * newest posts (or only the posts that name the spot), and Google did not know 13 of 22 posts.
 */
export function spotPagePosts(spotId: string, city?: { name: string; slug: string } | null, limit = 4, posts?: readonly BlogPost[]): BlogPost[] {
  const max = Math.max(0, limit);
  const own = spotJournalPosts(spotId, max, posts);
  if (!city) return own;
  const all = [...(posts ?? BLOG_POSTS)].sort((a, b) => b.published.localeCompare(a.published));
  const seed = Array.from(spotId.toLowerCase()).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rotate = (list: BlogPost[]) => (list.length ? [...list.slice(seed % list.length), ...list.slice(0, seed % list.length)] : list);
  const inCity = all.filter((p) => p.plannerCity === city.name || p.slug === `paying-in-${city.slug}`);
  const code = getCityBySlug(city.slug)?.countryCode;
  const inCountry = code ? all.filter((p) => !inCity.includes(p) && postCountryCode(p) === code) : [];
  return [...new Set([...own, ...rotate(inCity), ...rotate(inCountry)])].slice(0, max);
}

/** ARTICLE.md: the FAQ section of a post ("## Questions travellers ask", "## FAQ", "## ... questions"). */
const FAQ_HEADING = /^## (?:FAQ|.*\bquestions\b.*)$/im;
const stripInline = (s: string) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim();

/** Push SEO 2026-11-30: `### question` + following paragraph(s) inside the FAQ section, as plain text for FAQPage JSON-LD. */
export function postFaq(body: string): { question: string; answer: string }[] {
  const at = body.search(FAQ_HEADING);
  if (at < 0) return [];
  const section = body.slice(at).split("\n").slice(1).join("\n");
  const end = section.search(/^## /m);
  const items: { question: string; answer: string }[] = [];
  for (const part of (end < 0 ? section : section.slice(0, end)).split(/^### /m).slice(1)) {
    const [q, ...rest] = part.split("\n");
    const answer = stripInline(rest.join(" ").replace(/\s+/g, " "));
    if (q.trim() && answer) items.push({ question: stripInline(q), answer });
  }
  return items;
}

/** Push SEO 2026-11-30: table of contents (H2 text + anchor) when a post has 4 or more H2 sections; else empty. */
export function postToc(body: string, headingId: (text: string) => string): { text: string; id: string }[] {
  const heads = [...body.matchAll(/^## (.+)$/gm)].map((m) => stripInline(m[1]));
  return heads.length >= 4 ? heads.map((text) => ({ text, id: headingId(text) })) : [];
}
