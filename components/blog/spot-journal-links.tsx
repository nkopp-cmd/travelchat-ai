import Link from "next/link";
import { plannerHref, spotJournalPosts, spotPagePosts } from "@/lib/blog/posts";

/**
 * FD3: "In the Journal" on a spot page — the posts that link this spot, from the bundled posts (no DB call, no request).
 * R2 2026-12-22: free places (max 4 links) go to the city's and country's guides, rotated by spot id (spotPagePosts), so
 * every post gets links from spot pages. A spot that no post links also gets a "Plan it" link when the planner offers
 * that city (push FG1).
 */
export function SpotJournalLinks({ spotId, city, planCity }: {
  spotId: string;
  city?: { name: string; slug: string } | null;
  planCity?: string;
}) {
  const spotPosts = spotJournalPosts(spotId);
  const posts = spotPagePosts(spotId, city);
  if (posts.length === 0) return null;
  const heading = spotPosts.length > 0 ? "In the Journal" : "Travel guides from the Journal";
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
