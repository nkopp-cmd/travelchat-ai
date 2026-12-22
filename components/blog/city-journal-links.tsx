import Link from "next/link";
import { cityJournalPosts, plannerHref } from "@/lib/blog/posts";

/**
 * Push 2026-11-30 internal links: the city hub (/spots/city/seoul) links every Journal guide for that city, plus a
 * "Plan it" link to the planner. Built from the post bundle at build time: no DB call, no extra request.
 */
export function CityJournalLinks({ city, planCity }: { city: { name: string; slug: string }; planCity?: string }) {
  const posts = cityJournalPosts(city, undefined, 14);
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="hub-journal" className="mt-10" data-testid="hub-journal">
      <h2 id="hub-journal" className="text-xl font-black text-foreground">{city.name} guides from the Journal</h2>
      <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {posts.map((post) => (
          <li key={post.slug} className="min-w-0">
            <Link prefetch={false} href={`/blog/${post.slug}`}
              className="flex min-h-11 min-w-0 items-center rounded-lg bg-raised px-4 py-2 font-semibold text-foreground transition hover:bg-overlay">
              <span className="truncate">{post.title}</span>
            </Link>
          </li>
        ))}
      </ul>
      {planCity && (
        <p className="mt-4 text-sm">
          <Link prefetch={false} href={plannerHref(planCity)} data-testid="hub-journal-plan"
            className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2 hover:text-primary/80">
            Plan it: put these {planCity} spots into a free day-by-day trip →
          </Link>
        </p>
      )}
    </section>
  );
}
