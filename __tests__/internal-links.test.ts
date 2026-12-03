// @vitest-environment node
// Push TJ1: every literal internal link in the code must point to a real route, app file or public file.
// The planner (/itineraries/new), /pricing and /sign-up are linked from ~70 literal hrefs; a renamed or
// removed route would otherwise turn them into 404s with no failing check.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const appDir = path.join(root, "app");
const SKIP_DIRS = new Set(["node_modules", ".next", ".open-next"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const appFiles = walk(appDir);

// Route segments of every page/route handler; route groups "(x)" and parallel slots "@x" add no URL segment.
const routes: string[][] = appFiles
  .filter((file) => /[\\/](page|route)\.(tsx?|jsx?)$/.test(file))
  .map((file) =>
    path
      .relative(appDir, path.dirname(file))
      .split(path.sep)
      .filter((seg) => seg && !/^\(.*\)$/.test(seg) && !seg.startsWith("@")),
  );

// Metadata files (sitemap.xml/, icon.png, favicon.ico ...) and public/ assets are served by path.
const staticPaths = new Set<string>([
  ...appFiles.filter((file) => !/\.(tsx?|jsx?|css)$/.test(file)).map((file) => "/" + path.relative(appDir, file).split(path.sep).join("/")),
  ...walk(path.join(root, "public")).map((file) => "/" + path.relative(path.join(root, "public"), file).split(path.sep).join("/")),
]);

function routeExists(pathname: string): boolean {
  if (staticPaths.has(pathname)) return true;
  const segs = pathname.split("/").filter(Boolean);
  return routes.some((route) => {
    for (let i = 0; i < route.length; i++) {
      const seg = route[i];
      if (/^\[\[\.\.\./.test(seg)) return true; // optional catch-all
      if (/^\[\.\.\./.test(seg)) return i < segs.length; // catch-all needs one segment
      if (i >= segs.length) return false;
      if (seg.startsWith("[")) continue;
      if (seg !== segs[i]) return false;
    }
    return route.length === segs.length;
  });
}

// href="/x", href={"/x"}, href: "/x", path: '/x', url: `/x` (no ${} inside), with an optional ?query or #hash.
const LINK = /\b(?:href|path|url)\s*[:=]\s*\{?\s*(["'`])(\/[A-Za-z0-9/_.-]*)(?:[?#][^"'`$]*)?\1/g;

function literalLinks() {
  const sources = ["app", "components", "lib"]
    .flatMap((dir) => walk(path.join(root, dir)))
    .filter((file) => /\.(tsx?|jsx?)$/.test(file) && !/\.(test|spec)\./.test(file));
  const links: { file: string; href: string }[] = [];
  for (const file of sources) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(LINK)) {
      const href = match[2];
      // API handlers, Next internals and protocol-relative URLs are not pages.
      if (href.startsWith("//") || href.startsWith("/api/") || href.startsWith("/_next/") || href.startsWith("/cdn-cgi/")) continue;
      links.push({ file: path.relative(root, file), href });
    }
  }
  return links;
}

describe("internal links (Push TJ1)", () => {
  const links = literalLinks();

  it("finds the money links (guards the scanner itself)", () => {
    const hrefs = new Set(links.map((link) => link.href));
    for (const money of ["/itineraries/new", "/pricing"]) expect(hrefs).toContain(money);
    expect(links.length).toBeGreaterThan(100);
  });

  it("resolves dynamic, catch-all and static paths", () => {
    expect(routeExists("/spots/city/seoul")).toBe(true);
    expect(routeExists("/sitemap.xml")).toBe(true);
    expect(routeExists("/pricing/does-not-exist-tj1")).toBe(false);
    expect(routeExists("/no-such-page-tj1")).toBe(false);
  });

  it("every literal internal link points to a real route", () => {
    const broken = links.filter((link) => !routeExists(link.href)).map((link) => `${link.file}: ${link.href}`);
    expect(broken).toEqual([]);
  });
});
