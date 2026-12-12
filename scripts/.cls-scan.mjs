// usage: node cls.mjs <url> — logs layout shifts with source nodes at 390x844
import { chromium } from "playwright";
const url = process.argv[2];
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75 });
const p = await ctx.newPage();
await p.addInitScript(() => {
  window.__ls = [];
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      window.__ls.push({
        v: +e.value.toFixed(4), t: Math.round(e.startTime), input: e.hadRecentInput,
        src: (e.sources || []).map((s) => {
          const n = s.node; const d = n && n.nodeType === 1 ? n : n && n.parentElement;
          return { node: d ? (d.tagName + "." + String(d.className).slice(0, 60) + " | " + (d.textContent || "").slice(0, 50)) : "?",
            prev: [s.previousRect.y, s.previousRect.height, s.previousRect.width], cur: [s.currentRect.y, s.currentRect.height, s.currentRect.width] };
        }),
      });
    }
  }).observe({ type: "layout-shift", buffered: true });
});
await p.goto(url, { waitUntil: "load" });
await p.waitForTimeout(4000);
console.log(JSON.stringify(await p.evaluate(() => window.__ls), null, 1));
await b.close();
