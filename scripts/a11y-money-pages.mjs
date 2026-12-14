#!/usr/bin/env node
// Push BV3: axe on the pages a payer walks through, at phone and desktop width.
// Push EA2: `--wide` also covers every /help/<country> and /trending/<slug> page (read live) and the legal pages.
// Push DJ3: `--wide` adds every city list page linked from /spots (read live, so a new city needs no edit here)
// plus the other public browse pages; a page that fails to load now counts as a failure instead of an empty "ok".
// Push DX2: `--wide` also takes the first spot detail page linked from /spots and the first post linked from /blog
// (read live, no fixed slug), the content pages that bring the first visitors.
// Push ZA3: the spot comes from the spot sitemap first (index, follow pages only), the /spots link is the fallback.
// Usage: node scripts/a11y-money-pages.mjs [--wide] [base-url]   (default https://www.localley.io)
// Exit 1 on any serious/critical violation or failed page load, exit 2 when the tools are missing.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pacer } from "./seo/click-depth-lib.mjs";

export const PAGES = ["/", "/pricing", "/sign-up?redirect_url=%2Fpricing", "/sign-in", "/forgot-password", "/itineraries/new", "/spots",
    // Push OE2: the paid USD 15 Seoul table-booking form.
    "/seoul/reservations"];
export const BROWSE_PAGES = ["/trending", "/templates", "/help", "/help/korea", "/help/korea/pay", "/blog", "/vs/wanderlog", "/credits", "/privacy", "/terms"];
export const VIEWPORTS = [["mobile", 390, 844], ["desktop", 1280, 900]];
const BLOCKING = new Set(["serious", "critical"]);
const CITY_LINK = /href="(\/spots\/(?:city|a-z)\/[a-z0-9-]+)"/g;
const SPOT_LINK = /href="(\/spots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/;
const SITEMAP_SPOT = /<loc>https?:\/\/[^<\/]+(\/spots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})<\/loc>/;
const POST_LINK = /href="(\/blog\/[a-z0-9]+(?:-[a-z0-9]+)*)"/;
// Push EA2: the country help pages and the trending detail pages are entry pages from Google; read every one live.
const HELP_LINK = /href="(\/help\/[a-z]+(?:-[a-z]+)*)"/g;
const TRENDING_LINK = /href="(\/trending\/[a-z0-9]+(?:-[a-z0-9]+)*)"/g;

/** Every /help/<country> link in the /help HTML and every /trending/<slug> link in the /trending HTML, each once. */
export function entryPages(helpHtml = "", trendingHtml = "") {
    const all = (html, re) => [...new Set([...html.matchAll(re)].map((m) => m[1]))].sort();
    return [...all(helpHtml, HELP_LINK), ...all(trendingHtml, TRENDING_LINK)];
}

/** The first indexable spot (spot sitemap, else the /spots HTML) and the first blog post, or none. */
export function contentPages(spotsHtml = "", blogHtml = "", spotSitemapXml = "") {
    const spot = spotSitemapXml.match(SITEMAP_SPOT)?.[1] ?? spotsHtml.match(SPOT_LINK)?.[1];
    return [spot, blogHtml.match(POST_LINK)?.[1]].filter(Boolean);
}

/** The page list: the money walk, plus (wide) the browse pages, every city link in the /spots HTML, one spot and one post. */
export function pagesFor(wide, spotsHtml = "", blogHtml = "", helpHtml = "", trendingHtml = "", spotSitemapXml = "") {
    if (!wide) return [...PAGES];
    const cities = [...new Set([...spotsHtml.matchAll(CITY_LINK)].map((m) => m[1]))].sort();
    return [...new Set([...PAGES, ...BROWSE_PAGES, ...cities, ...contentPages(spotsHtml, blogHtml, spotSitemapXml), ...entryPages(helpHtml, trendingHtml)])];
}

async function main() {
    const args = process.argv.slice(2);
    const wide = args.includes("--wide");
    const base = (args.find((a) => !a.startsWith("--")) || "https://www.localley.io").replace(/\/$/, "");
    const require = createRequire(import.meta.url);
    let chromium, axeSource;
    try {
        ({ chromium } = await import("@playwright/test"));
        axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
    } catch (error) {
        console.error(`a11y-money-pages: tools missing (npm ci, npx playwright install chromium): ${error.message}`);
        return 2;
    }
    // Our own check: the funnel skips it (lib/check-traffic.ts).
    const headers = { "X-Localley-Check": "1" };
    let spotsHtml = "";
    let blogHtml = "";
    let helpHtml = "";
    let trendingHtml = "";
    let spotSitemapXml = "";
    let spotsStatus = 0;
    if (wide) {
        const response = await fetch(`${base}/spots`, { headers });
        spotsStatus = response.status;
        spotsHtml = response.ok ? await response.text() : "";
        const blog = await fetch(`${base}/blog`, { headers });
        blogHtml = blog.ok ? await blog.text() : "";
        const help = await fetch(`${base}/help`, { headers });
        helpHtml = help.ok ? await help.text() : "";
        const trending = await fetch(`${base}/trending`, { headers });
        trendingHtml = trending.ok ? await trending.text() : "";
        const sitemap = await fetch(`${base}/sitemaps/spots-1.xml`, { headers });
        spotSitemapXml = sitemap.ok ? await sitemap.text() : "";
    }
    const pages = pagesFor(wide, spotsHtml, blogHtml, helpHtml, trendingHtml, spotSitemapXml);
    if (wide && pages.length === pagesFor(true, "").length) {
        console.error(`a11y-money-pages: no city links on ${base}/spots (HTTP ${spotsStatus})`);
        return 1;
    }
    if (wide && contentPages(spotsHtml, blogHtml, spotSitemapXml).length < 2) {
        console.error(`a11y-money-pages: no spot link on ${base}/spots or no post link on ${base}/blog`);
        return 1;
    }
    if (wide && entryPages(helpHtml, "").length < 2) {
        console.error(`a11y-money-pages: fewer than 2 country links on ${base}/help`);
        return 1;
    }
    const pace = pacer(2);
    const browser = await chromium.launch();
    let blocking = 0;
    try {
        for (const [name, width, height] of VIEWPORTS) {
            const page = await browser.newPage({ viewport: { width, height }, extraHTTPHeaders: headers });
            // Push DM2: link prefetches (?_rsc=) render dozens of Worker pages per check page and are not part of
            // the audit; pages load at most 2 per second.
            await page.route((url) => url.searchParams.has("_rsc"), (route) => route.abort());
            for (const path of pages) {
                await pace();
                const response = await page.goto(base + path, { waitUntil: "networkidle", timeout: 30_000 }).catch((error) => error);
                if (response instanceof Error || !response || response.status() >= 400) {
                    blocking += 1;
                    console.log(`FAIL ${name} ${path}: load ${response instanceof Error ? response.message.split("\n")[0] : response?.status()}`);
                    continue;
                }
                await page.addScriptTag({ content: axeSource });
                const violations = await page.evaluate(async () =>
                    (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] })).violations
                        .map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, targets: v.nodes.slice(0, 2).map((n) => n.target.join(" ")) })));
                const hard = violations.filter((v) => BLOCKING.has(v.impact));
                blocking += hard.length;
                console.log(`${hard.length ? "FAIL" : "ok  "} ${name} ${path}`);
                for (const v of violations) console.log(`     ${v.impact} ${v.id} x${v.count}: ${v.targets.join(" | ")}`);
            }
            await page.close();
        }
    } finally {
        await browser.close();
    }
    console.log(blocking ? `a11y-money-pages: ${blocking} serious/critical or failed loads (${pages.length} pages)` : `a11y-money-pages: all ok (${pages.length} pages)`);
    return blocking ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(await main());
