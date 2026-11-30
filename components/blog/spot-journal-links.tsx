import Link from "next/link";
import { spotJournalPosts } from "@/lib/blog/posts";

/** FD3: "In the Journal" on a spot page — the posts that link this spot, from the bundled posts (no DB call, no request). */
export function SpotJournalLinks({ spotId }: { spotId: string }) {
  const posts = spotJournalPosts(spotId);
  if (posts.length === 0) return null;
  return (
    <section data-testid="spot-journal" aria-labelledby="spot-journal-heading" className="space-y-2">
      <h2 id="spot-journal-heading" className="text-base font-semibold text-foreground">In the Journal</h2>
      <ul className="space-y-1.5 text-sm">
        {posts.map((post) => (
          <li key={post.slug}>
            <Link href={`/blog/${post.slug}`} prefetch={false} className="text-foreground underline underline-offset-2">{post.title}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
