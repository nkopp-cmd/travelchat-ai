import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  LandingExploreLink,
  LandingPlanner,
  LandingPresets,
  LandingSearch,
  LandingTripBuilder,
} from "@/components/landing/planner";
import { HERO_PINS, LandingHero } from "@/components/landing/hero";
import { spotPhotoPinPath } from "@/lib/spots/own-photo";
import { HeroHelperLinks, LANDING_HELPERS } from "@/components/landing/helpers";
import { existsSync } from "node:fs";
import { LandingPresetPhoto } from "@/components/landing/preset-photo";
import { readFile } from "node:fs/promises";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import LandingPage from "@/app/page";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props} href={String(href)} data-prefetch={String(prefetch)} />
  ),
}));
vi.mock("@/lib/seo/home-links-snapshot", () => ({
  homeLinkRows: () => Array.from({ length: 14 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, lastmod: null, hub: i % 2 ? "Seoul" : "Tokyo", name: `Guide spot ${i}`,
  })),
  homeHubNames: () => ["Seoul", "Tokyo"],
}));
vi.mock("@/components/ui/city-image", () => ({
  CityImageAvatar: () => <span />,
}));

const cities = [
  { name: "Seoul", slug: "seoul", vibe: "Coffee and food" },
  { name: "Tokyo", slug: "tokyo", vibe: "Small streets" },
  { name: "Bangkok", slug: "bangkok", vibe: "Markets" },
];

describe("helper-first landing entry", () => {
  it("leads with the helper promise and keeps planning second", async () => {
    const html = renderToStaticMarkup(await LandingPage());
    const doc = new DOMParser().parseFromString(html, "text/html");
    // localley-seoul-book B5: the Seoul booking promise leads; the hero's first button opens the checker.
    expect(doc.querySelector("h1")?.textContent).toBe("Get a table at the Seoul restaurant you saved.");
    expect(doc.querySelector('[data-testid="hero-book-check"]')?.getAttribute("href")).toBe("/seoul/book");
    const text = doc.body.textContent ?? "";
    for (const helper of LANDING_HELPERS) expect(text).toContain(helper.title);
    // The helper section comes before the planner section.
    expect(html.indexOf('id="landing-helpers"')).toBeGreaterThan(0);
    expect(html.indexOf('id="landing-helpers"')).toBeLessThan(html.indexOf(">Then plan the day<"));
    // Planning stays one tap away and still opens the planner directly.
    const links = Array.from(doc.querySelectorAll("a")).filter(link => link.textContent?.trim() === "Start planning");
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) expect(new URL(link.getAttribute("href")!, "https://localley.io").pathname).toBe("/itineraries/new");
  });

  it("links 12 guide spots and the hubs as plain server HTML, without sort=local", async () => {
    const html = renderToStaticMarkup(await LandingPage());
    expect(html.match(/href="\/spots\/[0-9a-f-]{36}"/g)?.length).toBe(12);
    expect(html).toContain('href="/spots/city/seoul"');
    expect(html).not.toContain("sort=local");
    for (const helper of LANDING_HELPERS) expect(helper.href).not.toContain("sort=local");
  });

  it("says the first plan is free and shows Pro right after the planner (revenue push L3)", async () => {
    const html = renderToStaticMarkup(await LandingPage());
    expect(html).toContain("First plan free · no sign-up");
    expect(html).not.toContain(">Paid only<");
    const pro = html.indexOf('data-testid="landing-pro"');
    expect(pro).toBeGreaterThan(html.indexOf(">Then plan the day<"));
    expect(pro).toBeLessThan(html.indexOf(">Cities live now<"));
    // Above the preset cards, so it sits above y=4000 at 390 px (it was at 4560 below them).
    expect(pro).toBeLessThan(html.indexOf("One night in Seoul"));
    expect(html.slice(pro)).toContain('href="/pricing"');
  });

  it("points every helper at a live route", () => {
    const routes: Record<string, string> = {
      "/help": "app/help/page.tsx", "/help/korea/menu": "app/help/[country]/menu/page.tsx",
      "/help/korea/pay": "app/help/[country]/pay/page.tsx", "/help/korea/open": "app/help/[country]/open/page.tsx",
      "/spots": "app/spots/page.tsx", "/spots/city/seoul": "app/spots/city/[city]/page.tsx",
    };
    for (const helper of LANDING_HELPERS) {
      const file = routes[new URL(helper.href, "https://localley.io").pathname];
      expect(file, helper.href).toBeDefined();
      expect(existsSync(file), file).toBe(true);
    }
  });
});

describe("landing preset photo delivery", () => {
  it.each(["Seoul", "Tokyo", "Bangkok"])(
    "ships both real CDN variants for %s without an optimization proxy",
    async (city) => {
      const html = renderToStaticMarkup(<LandingPresetPhoto city={city} />);
      const doc = new DOMParser().parseFromString(html, "text/html");
      const image = doc.querySelector("img")!;
      expect(image.getAttribute("loading")).toBe("lazy");
      expect(image.getAttribute("decoding")).toBe("async");
      expect(image.getAttribute("alt")).toBe("");
      expect(doc.querySelector("link[rel=preload]")).toBeNull();
      expect(html).not.toMatch(/https?:|_next\/image/);

      const headers = await readFile(resolve("public/_headers"), "utf8");
      expect(headers).toContain(
        `/images/landing/${city.toLowerCase()}-preset-v1-*\n  Cache-Control: public, max-age=31536000, immutable`,
      );

      const variants = image.getAttribute("srcset")!.split(", ");
      expect(variants).toHaveLength(2);
      for (const variant of variants) {
        const [url, size] = variant.split(" ");
        const width = Number(size.slice(0, -1));
        expect([480, 960]).toContain(width);
        expect(url).toBe(`/images/landing/${city.toLowerCase()}-preset-v1-${width}.webp`);
        const bytes = await readFile(resolve("public", url.slice(1)));
        expect(bytes.length).toBeLessThan(100_000);
        expect(bytes.length).toBeGreaterThan(1_000);
        const metadata = await sharp(bytes).metadata();
        expect(metadata).toMatchObject({ format: "webp", width, height: width / 3 });
      }
    },
  );

  it("does not invent photos for unknown or inherited object names", () => {
    for (const city of ["Unknown city", "toString", "__proto__"]) {
      expect(renderToStaticMarkup(<LandingPresetPhoto city={city} />)).toBe("");
    }
  });
});

function mount() {
  return render(
    <LandingPlanner cities={cities}>
      <LandingExploreLink className="recovery-button" />
      <LandingSearch />
      <LandingTripBuilder />
      <LandingPresets />
    </LandingPlanner>,
  );
}
function tripParams() {
  return new URL(
    screen.getByRole("link", { name: "Start planning" }).getAttribute("href")!,
    "https://localley.io",
  ).searchParams;
}

describe("landing planner islands", () => {
  it("preserves initial trip and browse parameters", () => {
    mount();
    expect(Object.fromEntries(tripParams())).toEqual({
      city: "Seoul",
      days: "3",
      interests: "Food & Dining,Cafes & Coffee",
      pace: "moderate",
      budget: "moderate",
      localness: "4",
    });
    expect(
      screen
        .getByRole("link", { name: "Browse local spots" })
        .getAttribute("href"),
    ).toBe("/spots/city/seoul?category=Food");
  });
  it("shares selected city and duration across controls", () => {
    mount();
    fireEvent.click(
      screen.getByRole("button", { name: /^Tokyo\s*Small streets$/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "2d" }));
    expect(tripParams().get("city")).toBe("Tokyo");
    expect(tripParams().get("days")).toBe("2");
    expect(tripParams().get("pace")).toBe("active");
    expect(
      screen
        .getByRole("link", { name: "Browse local spots" })
        .getAttribute("href"),
    ).toContain("/spots/city/tokyo");
  });
  it.each([
    ["One night in Seoul", "Seoul", "1", "active", "Food & Dining,Nightlife & Bars"],
    ["Tokyo cafe weekend", "Tokyo", "2", "active", "Cafes & Coffee,Art & Culture"],
    ["Bangkok street-food run", "Bangkok", "3", "moderate", "Street Food,Food & Dining"],
  ])("opens %s from the card without a second trip to the builder", (title, city, days, pace, interests) => {
    mount();
    const card = screen.getByRole("link", { name: new RegExp(title) });
    expect(card.getAttribute("target")).toBeNull();
    const url = new URL(card.getAttribute("href")!, location.origin);
    expect(url.pathname).toBe("/itineraries/new");
    expect(Object.fromEntries(url.searchParams)).toEqual({ city, days, interests, pace, budget: "moderate", localness: "4" });
  });
  it("retains at least one interest and at most three", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Cafes" }));
    fireEvent.click(screen.getByRole("button", { name: "Food" }));
    expect(tripParams().get("interests")).toBe("Food & Dining");
    for (const name of ["Cafes", "Culture", "Street food"])
      fireEvent.click(screen.getByRole("button", { name }));
    expect(tripParams().get("interests")?.split(",")).toHaveLength(3);
  }, 15_000);
  it("encodes a search without changing the route contract", () => {
    mount();
    push.mockClear();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "  Tokyo coffee & food  " },
    });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(push).toHaveBeenCalledWith(
      "/spots?search=Tokyo%20coffee%20%26%20food",
    );
  });
  it("uses the current browse filters for an empty search", () => {
    mount();
    push.mockClear();
    fireEvent.click(
      screen.getByRole("button", { name: /^Tokyo\s*Small streets$/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Food" }));
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(push).toHaveBeenCalledWith(
      "/spots/city/tokyo?category=Cafes",
    );
  });
  it("passes button styling through and prevents speculative navigation", () => {
    const { container } = mount();
    expect(
      screen.getByRole("link", { name: "Browse local spots" }).className,
    ).toBe("recovery-button");
    for (const link of container.querySelectorAll("a"))
      expect(link.getAttribute("data-prefetch")).toBe("false");
  });
});

describe("landing map hero", () => {
  const html = renderToStaticMarkup(<LandingHero />);
  const doc = new DOMParser().parseFromString(html, "text/html");

  it("preloads exactly the AVIF poster each breakpoint shows", () => {
    const preloads = [...doc.querySelectorAll('link[rel="preload"]')];
    const sources = [...doc.querySelectorAll('picture > source[type="image/avif"]')];
    expect(preloads).toHaveLength(2);
    for (const preload of preloads) {
      expect(preload.getAttribute("type")).toBe("image/avif");
      expect(preload.getAttribute("fetchpriority")).toBe("high");
      const media = preload.getAttribute("media");
      const source = sources.find((item) => (item.getAttribute("media") ?? "(min-width: 768px)") === media)!;
      expect(preload.getAttribute("imagesrcset")).toBe(source.getAttribute("srcset"));
      expect(preload.getAttribute("imagesizes")).toBe(source.getAttribute("sizes"));
    }
    const image = doc.querySelector("picture > img")!;
    // One poster image; pin photos are CSS backgrounds, never a second image element or high-priority fetch.
    expect(doc.querySelectorAll("img")).toHaveLength(1);
    expect(doc.querySelectorAll('img[fetchpriority="high"]')).toHaveLength(1);
    expect(image.getAttribute("fetchpriority")).toBe("high");
    expect(image.getAttribute("alt")).toBe("");
    // AT1: the LCP poster paints in the frame it arrives; 1.75x phones get the 720 px file.
    expect(image.hasAttribute("decoding")).toBe(false);
    expect(doc.querySelector('picture > source[type="image/avif"][media]')!.getAttribute("srcset"))
      .toBe("/images/landing/seoul-map-v1-m-720.avif 720w, /images/landing/seoul-map-v1-m-828.avif 828w");
    expect(html).not.toMatch(/unsplash\.com|background-image|<script/);
  });

  it("shows real catalog spots as decorative pins, one with a looping card", () => {
    expect(doc.querySelector(".ll-hero-scene")?.getAttribute("aria-hidden")).toBe("true");
    expect(doc.querySelectorAll(".ll-hero-pin")).toHaveLength(HERO_PINS.length);
    for (const pin of HERO_PINS) {
      expect(pin.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(pin.d[0]).toBeGreaterThanOrEqual(0);
      expect(pin.d[0]).toBeLessThanOrEqual(100);
    }
    const featured = doc.querySelector(".ll-hero-pin[data-featured]")!;
    expect(featured.querySelector(".ll-hero-card-title")?.textContent).toBe("Sindang-dong Tteokbokki Town");
    // Pins cut off by the phone crop are hidden there instead of half-drawn.
    expect(doc.querySelectorAll('.ll-hero-pin[data-mobile="hidden"]').length).toBeGreaterThan(0);
    expect(doc.querySelectorAll(".ll-hero-pin:not([data-mobile])").length).toBeGreaterThanOrEqual(5);
    // A pin high on the phone poster would sit on the subtitle (2026-11-02 390 px shot).
    HERO_PINS.forEach((pin, index) => {
      if (pin.m[1] < 48) expect(doc.querySelectorAll(".ll-hero-pin")[index].getAttribute("data-mobile")).toBe("hidden");
    });
  });

  it("gives every hero pin our own photo of the place over the category icon (no Places call per visitor)", () => {
    const pins = doc.querySelectorAll(".ll-hero-pin");
    HERO_PINS.forEach((pin, index) => {
      const face = pins[index].querySelector(".ll-pin-face")!;
      const photo = face.querySelector("span.ll-hero-pin-photo") as HTMLElement;
      // A background (not an <img>), so a failed photo shows no broken-image mark over the icon.
      expect(photo.style.getPropertyValue("--ll-pin-photo"))
        .toBe(`url(${spotPhotoPinPath(pin.photo)})`);
      expect(pin.photo).toMatch(new RegExp(`^/media/spot/${pin.id}/[0-9a-f]{64}\\.webp$`));
      // The icon stays under the photo as the fallback tile.
      expect(face.querySelector("svg")).not.toBeNull();
    });
    expect(readFileSync("app/globals.css", "utf8")).toMatch(/\.ll-pin-face \.ll-hero-pin-photo \{\s*position: absolute;\s*inset: 0;[^}]*background: var\(--ll-pin-photo\)/);
  });

  it("links each hero shortcut to its helper", () => {
    const chips = new DOMParser().parseFromString(renderToStaticMarkup(<HeroHelperLinks />), "text/html");
    const hrefs = [...chips.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(LANDING_HELPERS.map(({ href }) => href));
  });

  it("respects reduced motion for the pins and the card loop", () => {
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.ll-hero-pin \.ll-pin, \.ll-hero-pin\[data-featured\] \.ll-pin-face \{ animation: none; \}/);
  });
});

describe("landing map poster variants", () => {
  it.each([["m", 720, 22_000], ["m", 828, 40_000], ["d", 1280, 45_000], ["d", 1920, 90_000]])("%s %ipx is a real AVIF under %i bytes", async (kind, width, maxBytes) => {
    const file = `public/images/landing/seoul-map-v1-${kind}-${width}.avif`;
    const metadata = await sharp(file).metadata();
    expect(metadata).toMatchObject({ format: "heif", compression: "av1", width });
    expect(statSync(file).size).toBeLessThan(maxBytes);
  });
});
