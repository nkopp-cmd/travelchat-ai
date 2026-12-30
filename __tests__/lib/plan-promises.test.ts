// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Plan copy may name only what the code keeps. No code does any of these, or it is free on every plan.
const BROKEN = /priority support|booking deals|exclusive deals|richer maps?|weather-aware|unlimited saved spots|unlimited spots/i;
const FILES = [
  "app/page.tsx", "app/pricing/layout.tsx", "app/pricing/pricing-page.tsx", "app/pricing/pricing-plans.tsx",
  "app/profile/page.tsx", "app/settings/page.tsx", "components/itineraries/planner-guide.tsx",
  "components/subscription/limit-exceeded-modal.tsx", "components/subscription/subscription-badge.tsx",
  "emails/subscription-email.tsx", "lib/auth/auth-copy.ts", "lib/seo/pricing-line.ts",
];

describe("plan promises", () => {
  it.each(FILES)("%s sells nothing that no code keeps", (file) => {
    expect(readFileSync(file, "utf8").match(BROKEN)?.[0]).toBeUndefined();
  });
});
