import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Does `pathname` resolve to an App Router page (literal folder first, then a [param] folder)? */
function hasPage(pathname: string, dir = "app"): boolean {
  const [head, ...rest] = pathname.split("/").filter(Boolean);
  if (head === undefined) return existsSync(join(dir, "page.tsx"));
  const dirs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  // Route groups "(x)" add no URL segment.
  if (dirs.some((d) => /^\(.+\)$/.test(d) && hasPage(pathname, join(dir, d)))) return true;
  if (dirs.includes(head) && hasPage(rest.join("/"), join(dir, head))) return true;
  return dirs.some((d) => /^\[[^.\]]+\]$/.test(d) && hasPage(rest.join("/"), join(dir, d)));
}

const links = [...readFileSync("public/llms.txt", "utf8").matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => new URL(m[1]));

describe("public/llms.txt", () => {
  it("links only to www.localley.io pages that exist", () => {
    expect(links.length).toBeGreaterThan(20);
    for (const url of links) {
      expect(url.origin, url.href).toBe("https://www.localley.io");
      expect(hasPage(url.pathname), url.href).toBe(true);
    }
  });

  it("lists the money and sign-up entry pages", () => {
    const paths = links.map((u) => u.pathname + u.search);
    for (const p of ["/pricing", "/itineraries/new", "/newsletter", "/vs/wanderlog", "/spots/city/tokyo?category=Beauty"]) {
      expect(paths).toContain(p);
    }
    // The preview page is noindex: answer engines must get the indexable planner instead.
    expect(paths).not.toContain("/itineraries/preview");
  });

  it("would catch a dead link", () => {
    expect(hasPage("/spots/city/seoul")).toBe(true);
    expect(hasPage("/planner")).toBe(false);
  });
});
