// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getModelCredits, TIER_MODELS } from "@/lib/model-credits";
import { aiPictures, TIER_CONFIGS } from "@/lib/subscription";

// Plan copy may name only what the code keeps. No code does any of these, or it is free on every plan.
const BROKEN = /priority support|booking deals|exclusive deals|richer maps?|weather-aware|unlimited saved spots|unlimited spots/i;
const FILES = [
  "app/page.tsx", "app/pricing/layout.tsx", "app/pricing/pricing-page.tsx", "app/pricing/pricing-plans.tsx",
  "app/profile/page.tsx", "app/settings/page.tsx", "components/itineraries/planner-guide.tsx",
  "components/subscription/limit-exceeded-modal.tsx", "components/subscription/subscription-badge.tsx",
  "emails/subscription-email.tsx", "lib/auth/auth-copy.ts", "lib/seo/pricing-line.ts",
  "components/layout/sidebar.tsx", "lib/vs/wanderlog.ts", "marketing/README.md",
];

describe("plan promises", () => {
  it.each(FILES)("%s sells nothing that no code keeps", (file) => {
    expect(readFileSync(file, "utf8").match(BROKEN)?.[0]).toBeUndefined();
  });

  it.each(["pro", "premium"] as const)("%s: the picture count fits the monthly credits", (tier) => {
    const limit = TIER_CONFIGS[tier].limits.aiImagesPerMonth;
    for (const model of TIER_MODELS[tier]) {
      const cost = getModelCredits(model);
      expect(aiPictures(limit) * cost).toBeLessThanOrEqual(limit);
      expect((aiPictures(limit) + 1) * cost).toBeGreaterThan(limit);
    }
  });

  it.each(FILES)("%s never shows credits as a number of pictures", (file) => {
    const text = readFileSync(file, "utf8");
    expect(text).not.toMatch(/limits\.aiImagesPerMonth\} AI/);
    expect(text).not.toMatch(/\b(50|200) AI\b/);
  });
});
