// Push TJ3: every redirect_url the code builds for /sign-up and /sign-in is accepted by the auth forms'
// safeRedirect (so a new account lands on the page it came from, not on the /dashboard fallback) and never
// points back to an auth page (no loop). fast-check over arbitrary input paths.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { returnPath, signInGateHref, signUpGateHref } from "@/lib/auth/gate-href";
import { safeRedirect } from "@/lib/auth/redirect";
import { authReturnHref } from "@/lib/blog/markdown";
import { checkoutSignUpUrl } from "@/lib/pricing-checkout";
import { PLANNER_RESUME_PATH } from "@/lib/trips/planner-draft";

const AUTH_PAGE = /^\/(?:sign-in|sign-up)(?:[/?#]|$)/;
const FALLBACK = "\u0000fallback";

function target(href: string): string {
  const url = new URL(href, "https://www.localley.io");
  expect(["/sign-up", "/sign-in"]).toContain(url.pathname);
  const back = url.searchParams.get("redirect_url");
  expect(back).not.toBeNull();
  return back as string;
}

function expectSafeReturn(back: string) {
  expect(safeRedirect(back, FALLBACK)).toBe(back);
  expect(AUTH_PAGE.test(back)).toBe(false);
}

const safeChar = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789-_/.?=&%#".split(""));
const goodPath = fc
  .string({ unit: safeChar, maxLength: 40 })
  .map((rest) => `/${rest}`)
  .filter((p) => !p.startsWith("//") && !p.startsWith("/_") && !AUTH_PAGE.test(p));

describe("auth return links (Push TJ3)", () => {
  it("gate hrefs: any input -> a same-site, non-auth return that safeRedirect keeps", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: "binary" }), goodPath.map((p) => p + "\\x"), fc.constant(null)), (input) => {
        for (const build of [signUpGateHref, signInGateHref]) expectSafeReturn(target(build(input)));
      }),
      { numRuns: 500 },
    );
  });

  it("gate hrefs keep a normal page path unchanged", () => {
    fc.assert(
      fc.property(goodPath, (p) => {
        expect(returnPath(p)).toBe(p);
        expect(target(signUpGateHref(p))).toBe(p);
      }),
      { numRuns: 300 },
    );
  });

  it("pricing checkout sign-up returns to /pricing with the plan kept", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("pro", "premium" as const),
        fc.constantFrom("monthly", "yearly" as const),
        fc.option(fc.record({ resets: fc.option(fc.oneof(fc.string(), fc.date({ noInvalidDate: true }).map((d) => d.toISOString()))) })),
        (tier, cycle, limit) => {
          const back = target(checkoutSignUpUrl(tier as "pro" | "premium", cycle as "monthly" | "yearly", limit));
          expectSafeReturn(back);
          expect(back).toMatch(/^\/pricing[/?]/);
          expect(back).toContain(`checkout=${tier}-${cycle}`);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("Journal body links to the auth forms return to the post", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("/sign-up", "/sign-in", "/sign-up?plan=free", "/sign-in#top"),
        fc.stringMatching(/^[a-z0-9-]{1,30}$/),
        (href, slug) => {
          const back = target(authReturnHref(href, `/blog/${slug}`));
          expectSafeReturn(back);
          expect(back).toBe(`/blog/${slug}`);
        },
      ),
    );
  });

  it("the planner resume target is a safe return", () => {
    expectSafeReturn(PLANNER_RESUME_PATH);
    expect(target(signUpGateHref(PLANNER_RESUME_PATH))).toBe(PLANNER_RESUME_PATH);
  });
});
