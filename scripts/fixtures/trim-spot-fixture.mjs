#!/usr/bin/env node
// Push NX5: cut the spot critical-CSS template to the first screen.
//
// The build matches the CSS rules against scripts/fixtures/spot-critical.html (scripts/cf-static-public-html.mjs).
// With the whole page as template, 7.5 KB gzip of rules went inline into every spot HTML, most of them for content
// below the fold that the async full sheet styles long before anyone scrolls to it. This script keeps only:
//   - every element before the first content that starts below 1.2 screens, on a 412x915 phone AND a 1350x940
//     desktop (the later cut of the two wins, so hidden md:/lg: twins next to first-screen content stay), and
//   - every fixed or sticky element (header, bottom nav, chat button) with its subtree.
// Elements after the cut are removed; their ancestors stay, so the layout chain of the first screen is intact.
//
// Usage (after a spot redesign): refresh the full fixture from a live /spots/<uuid> (strip <script> and preload
// tags), save it as scripts/fixtures/spot-full.html, then
//   node scripts/fixtures/trim-spot-fixture.mjs scripts/fixtures/spot-full.html scripts/fixtures/spot-critical.html
// The stylesheets are loaded from https://www.localley.io (same hrefs as the fixture).
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: trim-spot-fixture.mjs <full-fixture.html> <out.html>");
  process.exit(2);
}
const ORIGIN = "https://www.localley.io";
const VIEWPORTS = [{ width: 412, height: 915 }, { width: 1350, height: 940 }];
const FOLD = 1.2;
const html = await readFile(input, "utf8");

const browser = await chromium.launch();
try {
  // Index of the first below-the-fold element in document order, per viewport.
  const cuts = [];
  for (const viewport of VIEWPORTS) {
    const page = await browser.newPage({ viewport });
    await page.route(`${ORIGIN}/__fixture`, (route) => route.fulfill({ contentType: "text/html", body: html }));
    await page.route(/\.(?:js|woff2?|avif|webp|jpe?g|png)(?:\?|$)/, (route) => route.abort());
    await page.goto(`${ORIGIN}/__fixture`, { waitUntil: "load" });
    cuts.push(await page.evaluate((limit) => {
      const all = [...document.body.querySelectorAll("*")];
      const pinned = (el) => {
        for (let n = el; n && n !== document.body; n = n.parentElement) {
          const p = getComputedStyle(n).position;
          if (p === "fixed" || p === "sticky") return true;
        }
        return false;
      };
      for (let i = 0; i < all.length; i++) {
        const el = all[i];
        if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || pinned(el)) continue;
        if (r.top + window.scrollY >= limit) return i;
      }
      return all.length;
    }, viewport.height * FOLD));
    await page.close();
  }
  const cut = Math.max(...cuts);

  const page = await browser.newPage({ viewport: VIEWPORTS[0] });
  await page.route(`${ORIGIN}/__fixture`, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.route(/\.(?:js|woff2?|avif|webp|jpe?g|png)(?:\?|$)/, (route) => route.abort());
  await page.goto(`${ORIGIN}/__fixture`, { waitUntil: "load" });
  const result = await page.evaluate((cutIndex) => {
    const all = [...document.body.querySelectorAll("*")];
    const isPinned = (el) => ["fixed", "sticky"].includes(getComputedStyle(el).position);
    const keepTree = new Set();
    for (const el of all) if (isPinned(el)) for (const n of [el, ...el.querySelectorAll("*")]) keepTree.add(n);
    const holdsPinned = (el) => [...keepTree].some((n) => el.contains(n));
    const cutEl = all[cutIndex];
    let removed = 0;
    if (cutEl) {
      for (const el of all.slice(cutIndex)) {
        if (!el.isConnected || keepTree.has(el) || holdsPinned(el)) continue;
        // Ancestors of first-screen content precede the cut in document order; never remove them.
        if (el.compareDocumentPosition(cutEl) & Node.DOCUMENT_POSITION_CONTAINED_BY) continue;
        if (el !== cutEl && !(cutEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        el.remove();
        removed++;
      }
    }
    return { removed, cut: cutEl ? cutEl.outerHTML.slice(0, 120) : null, html: "<!DOCTYPE html>" + document.documentElement.outerHTML };
  }, cut);
  await writeFile(output, result.html);
  console.log(JSON.stringify({ cuts, removedTopLevel: result.removed, cutAt: result.cut, bytes: result.html.length }));
} finally {
  await browser.close();
}
