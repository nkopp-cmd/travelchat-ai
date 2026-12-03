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

function sourceFiles() {
  return ["app", "components", "lib"]
    .flatMap((dir) => walk(path.join(root, dir)))
    .filter((file) => /\.(tsx?|jsx?)$/.test(file) && !/\.(test|spec)\./.test(file));
}

function literalLinks() {
  const links: { file: string; href: string }[] = [];
  for (const file of sourceFiles()) {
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

// Push TJ2: template links (`/spots/city/${slug}`, `/itineraries/new?city=${c}`) - the static part before the
// first ${ must still lead to a route.
const TEMPLATE_LINK = /\b(?:href|path|url)\s*[:=]\s*\{?\s*`(\/[^`$]*)\$\{/g;

/** A route that starts with these segments and has at least one more (or a catch-all) exists. */
function routeHasChild(prefix: string[]): boolean {
  return routes.some((route) => {
    for (let i = 0; i < prefix.length; i++) {
      const seg = route[i];
      if (seg === undefined) return false;
      if (/^\[\[?\.\.\./.test(seg)) return true;
      if (!seg.startsWith("[") && seg !== prefix[i]) return false;
    }
    return route.length > prefix.length;
  });
}

/** `/a/b/` needs a child route of /a/b; `/a/b?x=` (query or hash started) needs /a/b itself; `/a/b` needs either. */
function templatePrefixResolves(prefix: string): boolean {
  const queryAt = prefix.search(/[?#]/);
  if (queryAt >= 0) return routeExists(prefix.slice(0, queryAt) || "/");
  const segs = prefix.split("/").filter(Boolean);
  if (prefix.endsWith("/")) return routeHasChild(segs);
  return routeExists(prefix) || routeHasChild(segs.slice(0, -1));
}

function templateLinks() {
  const links: { file: string; prefix: string }[] = [];
  for (const file of sourceFiles()) {
    for (const match of fs.readFileSync(file, "utf8").matchAll(TEMPLATE_LINK)) {
      const prefix = match[1];
      if (prefix.startsWith("//") || prefix.startsWith("/api/") || prefix.startsWith("/_next/")) continue;
      links.push({ file: path.relative(root, file), prefix });
    }
  }
  return links;
}

describe("template internal links (Push TJ2)", () => {
  const links = templateLinks();

  it("finds the city hub and planner-prefill templates (guards the scanner)", () => {
    const prefixes = new Set(links.map((link) => link.prefix));
    for (const money of ["/spots/city/", "/itineraries/new?city="]) expect(prefixes).toContain(money);
    expect(links.length).toBeGreaterThan(50);
  });

  it("resolves template prefixes", () => {
    expect(templatePrefixResolves("/spots/city/")).toBe(true);
    expect(templatePrefixResolves("/itineraries/new?city=")).toBe(true);
    expect(templatePrefixResolves("/spots/city/seoul/no-child-tj2/")).toBe(false);
    expect(templatePrefixResolves("/no-such-hub/")).toBe(false);
    expect(templatePrefixResolves("/no-such-page?x=")).toBe(false);
  });

  it("every template link prefix points to a real route", () => {
    const broken = links.filter((link) => !templatePrefixResolves(link.prefix)).map((link) => `${link.file}: ${link.prefix}`);
    expect(broken).toEqual([]);
  });
});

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
