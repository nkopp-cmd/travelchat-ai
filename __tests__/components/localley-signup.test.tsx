// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { LocalleySignup, NEWSLETTER_SUBSCRIBE_ACTION } from "@/components/newsletter/localley-signup";
import { cleanSource } from "@/lib/newsletter/store";
import { NEWSLETTER_STATES } from "@/lib/newsletter/states";
import NewsletterStatePage from "@/app/newsletter/[state]/page";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("LocalleySignup", () => {
  it("names the newsletter on the payment guide button and keeps its source", () => {
    const html = renderToStaticMarkup(<LocalleySignup source="help-pay" />);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Subscribe to newsletter<\/button>/);
    expect(html).toContain('name="source" value="help-pay"');
    expect(html).toContain("About twice a month, free.");
    expect(html).toContain("We send a confirmation link first.");
  });

  it("is a plain no-JS form posting to the double opt-in API with a hidden honeypot", () => {
    const html = renderToStaticMarkup(<LocalleySignup source="city-hub" city="seoul" />);
    expect(html).toContain(`action="${NEWSLETTER_SUBSCRIBE_ACTION}"`);
    expect(html).toContain('method="post"');
    expect(html).toMatch(/<input type="email"[^>]*required=""[^>]*name="email"/);
    expect(html).toContain('name="source" value="city-hub"');
    expect(html).toContain('name="city" value="seoul"');
    expect(html).toMatch(/<div aria-hidden="true"[^>]*><label[^>]*>Website<\/label><input[^>]*tabindex="-1"[^>]*name="website"/);
    expect(html).toContain('href="/privacy"');
    expect(html).not.toMatch(/seoul-living|nilsgroove/i);
    // Push N3: the only script is the inline Turnstile loader (api.js loads on first focus, never at page load).
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toMatch(/<script[^>]*src=/);
    expect(html).toContain('data-turnstile=""');
    expect(html).toContain('data-action="newsletter-signup"');
  });

  it("links the /newsletter page from every form except the one on that page (Push EK1)", () => {
    expect(renderToStaticMarkup(<LocalleySignup source="home" />)).toContain('href="/newsletter"');
    expect(renderToStaticMarkup(<LocalleySignup source="help-index" />)).toContain('href="/newsletter"');
    expect(renderToStaticMarkup(<LocalleySignup source="newsletter-page" />)).not.toContain('href="/newsletter"');
  });

  it("the home footer links the trip templates and the newsletter, and wraps on phones (Push EK1)", () => {
    const home = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");
    const footer = home.slice(home.indexOf('<nav aria-label="Footer"'), home.indexOf("</nav>", home.indexOf('<nav aria-label="Footer"')));
    expect(footer).toContain('href="/templates"');
    expect(footer).toContain('href="/newsletter"');
    expect(footer).toContain("flex-wrap");
  });

  it("omits the city field when no city is given", () => {
    expect(renderToStaticMarkup(<LocalleySignup source="trending" />)).not.toContain('name="city"');
  });
});

describe("A-Z city hub sign-up (Push DP1)", () => {
  it("every /spots/a-z/<city> hub renders the sign-up with source city-az and the city slug", () => {
    const page = readFileSync(join(process.cwd(), "app/spots/a-z/[city]/page.tsx"), "utf8");
    expect(page).toMatch(/<LocalleySignup source="city-az" city=\{city\.slug\}/);
    expect(cleanSource("city-az")).toBe("city-az");
  });
});

describe("sign-up sources and answer pages", () => {
  // A source that fails the store rule is stored as "site": list analytics then lose the page.
  it("every LocalleySignup source used in app/ passes the store source rule", () => {
    const sources: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), "app"))) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/<LocalleySignup\b[^>]*?source=(\{[^}]*\}|"[^"]*")/g)) {
        const raw = m[1];
        if (raw.startsWith('"')) sources.push(raw.slice(1, -1));
        else if (raw.includes("newsletter-${key}")) sources.push(...Object.keys(NEWSLETTER_STATES).map((k) => `newsletter-${k}`));
        else {
          const literals = [...raw.matchAll(/"([^"]*)"/g)].map((x) => x[1]);
          expect(literals.length, `${file}: unknown dynamic source ${raw}`).toBeGreaterThan(0);
          sources.push(...literals);
        }
      }
    }
    expect(sources).toContain("preview");
    expect(sources.length).toBeGreaterThanOrEqual(6);
    for (const source of sources) expect(cleanSource(source), source).toBe(source);
  });

  it("every newsletter answer page links to the free planner", async () => {
    for (const state of Object.keys(NEWSLETTER_STATES)) {
      const html = renderToStaticMarkup(await NewsletterStatePage({ params: Promise.resolve({ state }) }));
      expect(html.match(/href="\/itineraries\/new"/g), state).toHaveLength(1);
      expect(html, state).toContain('href="/spots"');
    }
  });
});

describe("A-Z city hub planner CTA (Push DQ1)", () => {
  it("every /spots/a-z/<city> hub links to the free planner prefilled with the city, gated by planner cities", () => {
    const page = readFileSync(join(process.cwd(), "app/spots/a-z/[city]/page.tsx"), "utf8");
    expect(page).toMatch(/plannerCities\(\)/);
    expect(page).toMatch(/\/itineraries\/new\?\$\{new URLSearchParams\(\{ city: planCity \}\)\}/);
    expect(page).toMatch(/Plan a free \$\{planCity\} trip/);
    expect(page).toMatch(/data-testid="az-plan-trip"/);
  });
});
