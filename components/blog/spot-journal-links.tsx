import Link from "next/link";
import { cityJournalPosts, plannerHref, spotJournalPosts } from "@/lib/blog/posts";

/**
 * FD3: "In the Journal" on a spot page — the posts that link this spot, from the bundled posts (no DB call, no request).
 * Push FG1: a spot that no post links falls back to its city's Journal guides (max 3, paying-in-<city> first) plus a
 * "Plan it" link when the planner offers that city, so Google reaches the posts from every indexed spot page.
 */
export function SpotJournalLinks({ spotId, city, planCity }: {
  spotId: string;
  city?: { name: string; slug: string } | null;
  planCity?: string;
}) {
  const spotPosts = spotJournalPosts(spotId);
  const posts = spotPosts.length > 0 ? spotPosts : city ? cityJournalPosts(city, undefined, 3) : [];
  if (posts.length === 0) return null;
  const heading = spotPosts.length > 0 ? "In the Journal" : `${city!.name} guides from the Journal`;
  return (
    <section data-testid="spot-journal" aria-labelledby="spot-journal-heading" className="space-y-2">
      <h2 id="spot-journal-heading" className="text-base font-semibold text-foreground">{heading}</h2>
      <ul className="space-y-1.5 text-sm">
        {posts.map((post) => (
          <li key={post.slug}>
            <Link href={`/blog/${post.slug}`} prefetch={false} className="text-foreground underline underline-offset-2">{post.title}</Link>
          </li>
        ))}
      </ul>
      {spotPosts.length === 0 && planCity && (
        <p className="text-sm">
          <Link href={plannerHref(planCity)} prefetch={false} data-testid="spot-journal-plan"
            className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2 hover:text-primary/80">
            Plan it: a free day-by-day {planCity} trip →
          </Link>
        </p>
      )}
    </section>
  );
}
