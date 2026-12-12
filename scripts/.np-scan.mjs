import { chromium } from "playwright";
const B = "https://www.localley.io";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const paths = process.argv.slice(2);
for (const p of paths) {
  const r = await page.goto(B + p, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(1500);
  const d = await page.evaluate(() => {
    const y = (e) => Math.round(e.getBoundingClientRect().top + scrollY);
    const nl = document.querySelector('form[action*="newsletter"]');
    const plan = [...document.querySelectorAll('a[href*="/itineraries/new"], a[href*="/sign-up"], a[href*="/pricing"]')].map((a) => [y(a), a.getAttribute("href").slice(0, 60), a.textContent.trim().slice(0, 40)]).slice(0, 5);
    const imgsNoAlt = [...document.querySelectorAll("img")].filter((i) => !i.hasAttribute("alt")).length;
    const btnNoName = [...document.querySelectorAll("button, a")].filter((b) => !b.textContent.trim() && !b.getAttribute("aria-label") && !b.querySelector("img[alt]:not([alt=''])") && !b.getAttribute("title")).length;
    const h1 = [...document.querySelectorAll("h1")].map((h) => h.textContent.trim().slice(0, 60));
    return { h: document.documentElement.scrollHeight, nlY: nl ? y(nl) : null, plan, imgsNoAlt, btnNoName, h1 };
  });
  console.log(p, r.status(), JSON.stringify(d));
}
await browser.close();
