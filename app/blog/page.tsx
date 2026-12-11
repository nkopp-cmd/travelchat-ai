import type { Metadata } from "next";
import Link from "next/link";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { PageHeader } from "@/components/layout/page-header";
import { Newspaper } from "@/components/ui/icons";
import { BLOG_DESCRIPTION, BLOG_POSTS, BLOG_TITLE, BLOG_URL, blogPlannerCities, formatPostDate, plannerHref } from "@/lib/blog/posts";
import { blogJsonLd, jsonLdHtml } from "@/lib/blog/seo";
import { absoluteUrl } from "@/lib/seo/meta";

const BLOG_IMAGE = {
  url: absoluteUrl("/share/photo-v2-journal.webp"),
  width: 1200,
  height: 630,
  alt: "Open travel notebook and paper map on a cafe table by a hanok alley window",
};

export const metadata: Metadata = {
  title: BLOG_TITLE,
  description: BLOG_DESCRIPTION,
  alternates: { canonical: BLOG_URL, types: { "application/rss+xml": `${BLOG_URL}/rss.xml` } },
  openGraph: { title: BLOG_TITLE, description: BLOG_DESCRIPTION, url: BLOG_URL, type: "website", images: [BLOG_IMAGE] },
  twitter: { card: "summary_large_image", title: BLOG_TITLE, description: BLOG_DESCRIPTION, images: [{ url: BLOG_IMAGE.url, alt: BLOG_IMAGE.alt }] },
};

export const dynamic = "force-static";

// Push BL2: one planner link per city the posts cover, so the tap lands on that city's trip-length step.
const PLANNER_CITIES = blogPlannerCities();
// Push NU2: the form sat in the last phone screen (y=4859 of 5183); it now follows the first 3 posts.
const SIGNUP_AFTER = Math.min(3, BLOG_POSTS.length) - 1;

export default function BlogIndexPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-6 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(blogJsonLd(BLOG_POSTS)) }} />
      <PageHeader eyebrow="Journal" eyebrowIcon={Newspaper} title={BLOG_TITLE} lede={BLOG_DESCRIPTION} />
      <ul className="mt-6 flex flex-col gap-3">
        {BLOG_POSTS.map((post, index) => [
          <li key={post.slug}>
            <Link href={`/blog/${post.slug}`} prefetch={false}
              className="flex flex-col gap-1 rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
              <span className="text-lg font-semibold text-foreground">{post.title}</span>
              <span className="text-base leading-7 text-muted-foreground">{post.description}</span>
              <time dateTime={post.published} className="text-sm text-muted-foreground">{formatPostDate(post.published)}</time>
            </Link>
          </li>,
          index === SIGNUP_AFTER ? <li key="newsletter-signup"><LocalleySignup source="blog-index" className="my-4" /></li> : null,
        ])}
      </ul>
      <p className="mt-8 text-base leading-7 text-foreground">
        Going soon? Plan a free day with local spots in{" "}
        {PLANNER_CITIES.map((city, i) => (
          <span key={city}>
            {i > 0 && (i === PLANNER_CITIES.length - 1 ? " or " : ", ")}
            <Link href={plannerHref(city)} prefetch={false} className="font-semibold text-primary underline underline-offset-2">{city}</Link>
          </span>
        ))}
        , or <Link href="/help" prefetch={false} className="font-semibold text-primary underline underline-offset-2">open the phrase cards</Link>.
      </p>
    </div>
  );
}
