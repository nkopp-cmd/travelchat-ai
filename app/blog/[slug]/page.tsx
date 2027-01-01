import { EntryReady } from "@/components/landing/entry-ready";
import { ENTRY_POSTS } from "@/lib/landing/entry-posts.mjs";
import type { Metadata } from "next";
import { clip } from "@/lib/seo/meta";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "@/components/ui/icons";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { PostPlannerLink } from "@/components/blog/post-planner-link";
import { PostToursInline, PostToursLink } from "@/components/blog/post-tours-link";
import { BlogMarkdown, TripStoryFigure, headingId } from "@/lib/blog/markdown";
import { BLOG_POSTS, blogPost, formatPostDate, relatedPosts, postPlan, postBookingCity, postToc, splitFirstSection, splitLead } from "@/lib/blog/posts";
import { spotPhotoSrcSet } from "@/lib/spots/own-photo";
import { blogBreadcrumbJsonLd, blogFaqJsonLd, blogPostingJsonLd, jsonLdHtml, postImage, postUrl } from "@/lib/blog/seo";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return BLOG_POSTS.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const post = blogPost((await params).slug);
  if (!post) return {};
  const image = postImage(post);
  const own = post.image ? undefined : post.photo ?? post.illustration;
  const size = own ? { width: own.width, height: own.height } : { width: 1200, height: 630 };
  const alt = own?.alt ?? post.imageAlt;
  const shareImage = { url: image, ...size, alt };
  // " | Localley" (11 chars) only when the whole title still fits 65 chars; long post titles stand alone.
  return {
    title: post.title.length + 11 <= 65 ? post.title : { absolute: clip(post.title, 65) },
    description: post.description,
    alternates: { canonical: postUrl(post), types: { "application/rss+xml": "https://www.localley.io/blog/rss.xml" } },
    openGraph: {
      title: post.title, description: post.description, url: postUrl(post), type: "article",
      publishedTime: post.published, modifiedTime: post.updated, images: [shareImage],
    },
    twitter: { card: "summary_large_image", title: post.title, description: post.description, images: [shareImage] },
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const post = blogPost((await params).slug);
  if (!post) notFound();
  const plan = postPlan(post);
  const { lead, rest } = splitLead(plan.body);
  // Push CI1: lead + first section come before the photo, so the phone LCP is text (the lazy photo starts below the fold).
  const { first, after } = splitFirstSection(rest);
  const related = relatedPosts(post, undefined, 14);
  const toc = postToc(post.body, headingId);
  const faq = blogFaqJsonLd(post);
  const hero = post.hero;
  const heroSrcSet = (base: string, format: "avif" | "webp") =>
    `${base}-640.${format} 640w, ${base}-1280.${format} 1280w, ${base}.${format} 1920w`;
  const heroSizes = "(min-width: 768px) 720px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)";
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 [overflow-wrap:anywhere] sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(blogPostingJsonLd(post)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(blogBreadcrumbJsonLd(post)) }} />
      {faq && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(faq) }} />}
      <Link href="/blog" prefetch={false} className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Journal
      </Link>
      {ENTRY_POSTS.has(post.slug) && <EntryReady />}
      <article>
        <h1 className="text-3xl font-bold leading-tight text-foreground sm:text-4xl">{post.title}</h1>
        <p className="mt-3 text-lg leading-7 text-muted-foreground">{post.description}</p>
        {lead && <BlogMarkdown source={lead} returnPath={`/blog/${post.slug}`} />}
        <PostPlannerLink city={post.plannerCity} plan={plan} />
        {toc.length > 0 && (
          <nav aria-labelledby="post-toc" className="mt-6 rounded-2xl bg-surface p-4 shadow-surface">
            <h2 id="post-toc" className="text-sm font-semibold text-foreground">On this page</h2>
            <ol className="mt-2 grid gap-1 text-sm">
              {toc.map((t) => (
                <li key={t.id}><a href={`#${t.id}`} className="inline-flex min-h-8 items-center text-primary underline-offset-2 hover:underline">{t.text}</a></li>
              ))}
            </ol>
          </nav>
        )}
        {first && <BlogMarkdown source={first} returnPath={`/blog/${post.slug}`} />}
        {/* Push PW1: booking step after the first section (the end box sat 7-11 phone screens down). */}
        <PostToursInline city={postBookingCity(post)} />
        {post.photo && (
          <figure className="mt-6">
            {/* eslint-disable-next-line @next/next/no-img-element -- own immutable R2 WebP with its 480/960 px copies; no image optimizer */}
            <img
              src={post.photo.src}
              srcSet={spotPhotoSrcSet(post.photo.src, post.photo.width)}
              sizes="(min-width: 768px) 720px, 100vw"
              width={post.photo.width}
              height={post.photo.height}
              alt={post.photo.alt}
              loading="lazy"
              decoding="async"
              className="h-auto w-full rounded-2xl bg-muted object-cover"
            />
          </figure>
        )}
        {hero ? (
          <figure className="mt-6">
            <picture>
              <source type="image/avif" srcSet={heroSrcSet(hero.base, "avif")} sizes={heroSizes} />
              <img src={`${hero.base}-640.webp`} srcSet={heroSrcSet(hero.base, "webp")} sizes={heroSizes}
                width={1920} height={1080} alt={hero.alt} loading="lazy" decoding="async"
                className="h-auto w-full rounded-2xl bg-muted" />
            </picture>
          </figure>
        ) : post.illustration && <TripStoryFigure sha={post.illustration.sha} alt={post.illustration.alt} />}
        {/* Push NS1: the form sat on the last phone screen (9296 of 9620 px), below every exit; it now follows the
            first section and photo, where readers who came for the guide still are. One form per page. */}
        <LocalleySignup source="blog-inline" heading="More Asia trip guides by email" className="mt-8" />
        {after && <BlogMarkdown source={after} returnPath={`/blog/${post.slug}`} />}
        {/* Nils 2026-12-07: no credit line under photos. The licence credit (CC BY / BY-SA) stays reachable
            through one small "Photo credits" link at the end, the same as on spot pages. */}
        <p className="mt-10 text-sm text-muted-foreground">
          Last updated <time dateTime={post.updated}>{formatPostDate(post.updated)}</time>
          {post.photo && <> · <Link href="/credits" prefetch={false} className="underline-offset-2 hover:underline">Photo credits</Link></>}
        </p>
      </article>
      {post.plannerCity && plan.href && (
        <section className="mt-10 rounded-2xl bg-surface p-5 shadow-surface">
          <h2 className="text-xl font-semibold text-foreground">Plan your {post.plannerCity} days</h2>
          <p className="mt-2 text-base leading-7 text-muted-foreground">
            Get a free day-by-day {post.plannerCity} plan built from spots locals rate. Your first plan needs no account.
          </p>
          <Link href={plan.href} prefetch={false}
            className="mt-4 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Plan a free {post.plannerCity} trip
          </Link>
        </section>
      )}
      <PostToursLink city={postBookingCity(post)} />
      {related.length > 0 && (
        <nav aria-labelledby="more-journal" className="mt-10">
          <h2 id="more-journal" className="text-xl font-semibold text-foreground">More from the Journal</h2>
          <ul className="mt-3 grid gap-3">
            {related.map((p) => (
              <li key={p.slug}>
                <Link href={`/blog/${p.slug}`} prefetch={false} className="block min-h-11 rounded-2xl bg-surface p-4 shadow-surface hover:bg-surface/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                  <span className="block text-base font-medium text-foreground">{p.title}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{p.description}</span>
                </Link>
              </li>
            ))}
          </ul>
          {/* Push EL3: crawl path from indexed posts to the templates and the trending list. */}
          <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {post.plannerCity && plan.href && (
              <Link href={plan.href} prefetch={false} data-testid="related-plan" className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-2 hover:underline">Plan it: a free {post.plannerCity} trip</Link>
            )}
            <Link href="/templates" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-2 hover:underline">Ready-made trip templates</Link>
            <Link href="/trending" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-2 hover:underline">See spots in the news</Link>
          </p>
        </nav>
      )}
    </div>
  );
}
