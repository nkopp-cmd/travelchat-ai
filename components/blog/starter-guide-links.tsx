import Link from "next/link";
import { starterGuides } from "@/lib/blog/posts";

/** Push 2026-12-28: plain guide links on indexed pages (/trending, /templates), built from the post bundle: no DB call. */
export function StarterGuideLinks({ className = "mt-10" }: { className?: string }) {
  const links = [
    ...starterGuides().map((post) => ({ href: `/blog/${post.slug}`, title: post.title })),
    { href: "/seoul/reservations", title: "Seoul restaurant reservations, booked for you" },
  ];
  return (
    <nav aria-labelledby="starter-guides" className={className} data-testid="starter-guides">
      <h2 id="starter-guides" className="text-xl font-black text-foreground">Guides for your trip</h2>
      <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {links.map((link) => (
          <li key={link.href} className="min-w-0">
            <Link prefetch={false} href={link.href}
              className="flex min-h-11 min-w-0 items-center rounded-lg bg-raised px-4 py-2 font-semibold text-foreground transition hover:bg-overlay">
              {link.title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
