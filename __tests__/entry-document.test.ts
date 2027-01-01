// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, expect, it } from "vitest";
// @ts-expect-error -- plain ESM build script without type declarations
import { entryDocument } from "../scripts/cf-static-public-html.mjs";
import { ICON_SPRITE } from "../components/ui/icon-glyphs/define-icon";
import { REFERRAL_BEACON_SCRIPT } from "../lib/referral-point";

const flight = "(self.__next_f=self.__next_f||[]).push([0])";
const fixture = `<!DOCTYPE html><html><head><script>${REFERRAL_BEACON_SCRIPT}</script>
<link rel="preload" as="script" href="/_next/static/app.js">
<script src="/_next/static/app.js" async></script></head><body>
<article><h1>Post</h1></article><h2 id="help-pay">How to pay</h2>
<img class="ll-hero-poster"><h2 id="pay-cards">Cards</h2>
<a href="/sign-up?redirect_url=%2F">Join free</a>
<script>${flight}</script><script>self.__next_f.push([1,"hello"])</script></body></html>`;

let dir: string;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it.each([
  "/", "/help/singapore/pay", "/help", "/blog/paying-in-bangkok",
  "/blog/three-easy-days-in-chiang-mai-for-first-time-visitors",
  "/blog/seoul-street-food", "/blog/singapore-at-a-slow-pace-for-four-days",
])("keeps the first view small and the ordered hydration data intact on %s", async route => {
  dir = await mkdtemp(join(tmpdir(), "entry-"));
  const html = await entryDocument(fixture, route, dir);
  expect(html).toContain(`<script>${REFERRAL_BEACON_SCRIPT}</script>`);
  expect(html).toContain('<a href="/sign-up?redirect_url=%2F">Join free</a>');
  expect(html).not.toMatch(/<script src=|<link[^>]*as="script"|self\.__next_f/);
  const src = html.match(/"(\/_next\/static\/chunks\/entry-[a-f0-9]+\.js)","\/_next\/static\/app.js"/)?.[1];
  expect(src).toBeTruthy();
  expect(await readFile(join(dir, src!), "utf8")).toBe(`${flight};\nself.__next_f.push([1,"hello"]);\n`);
  expect(gzipSync(html).length).toBeLessThan(30 * 1024);
});

it("leaves all other routes and unfamiliar Next output alone", async () => {
  for (const route of ["/blog/paying-in-seoul", "/help/japan/pay", "/pricing", "/seoul/book", "/seoul/book/venue", "/seoul/reservations"]) {
    expect(await entryDocument(fixture, route)).toBe(fixture);
  }
  for (const changed of [fixture.replace(flight, ""), fixture.replace(" async", ""), fixture.replace("ll-hero-poster", "")]) {
    expect(await entryDocument(changed, "/")).toBe(changed);
  }
});


it("prioritizes the unchanged map and embeds only the icons used on home", async () => {
  dir = await mkdtemp(join(tmpdir(), "entry-"));
  const hint = '<link rel="preload" as="image" imagesrcset="/images/landing/map.avif 828w">';
  const input = fixture.replace("</head>", '<style>.ll-hero-pin-photo{background:var(--ll-pin-photo) center / cover no-repeat;inset:0}</style></head>')
    .replace("<body>", `<body>${hint}<svg><use href="${ICON_SPRITE}#ArrowRight"/></svg>`);
  const html = await entryDocument(input, "/", dir);
  expect(html).toContain(hint + "<style>.ll-hero-pin-photo{inset:0}");
  expect(html).toContain('<use href="#ArrowRight"/>');
  expect(html).toContain(`data-entry-icons="${ICON_SPRITE}"`);
  expect(html).toContain('<symbol id="ArrowRight"');
  expect(html.match(/<symbol /g)).toHaveLength(1);
  expect(html).toContain("Phosphor Icons");
  expect(html).toContain("localley:entry-painted");
  expect(html).not.toContain("document.cookie");
});

it("keeps the original tab icon bytes and a no-script manifest only on the packaged home", async () => {
  dir = await mkdtemp(join(tmpdir(), "entry-"));
  const manifest = '<link rel="manifest" href="/manifest.json">';
  const icon = '<link rel="icon" href="/favicon.ico?favicon.hash.ico" sizes="48x48" type="image/x-icon">';
  const png = '<link rel="icon" href="/icon.png" sizes="192x192" type="image/png">';
  const input = fixture.replace("</head>", manifest + icon + png + "</head>");
  const home = await entryDocument(input, "/", dir);
  expect(home).toContain(`<link data-entry-manifest href="/manifest.json"><noscript>${manifest}</noscript>`);
  expect(home).toContain('data-entry-icon="/favicon.ico?favicon.hash.ico"');
  expect(home).not.toContain(icon);
  const bytes = home.match(/href="data:image\/x-icon;base64,([^"]+)"/)?.[1];
  expect(Buffer.from(bytes!, "base64")).toEqual(await readFile("app/favicon.ico"));
  expect(home).toContain(png);
  expect(await entryDocument(input, "/help", dir)).toContain(manifest + icon + png);
});
