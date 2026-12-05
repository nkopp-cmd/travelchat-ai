import { describe, expect, it } from "vitest";
import {
  canQuickStart,
  showsQuickStartOffer,
  getQuickStartLabel,
  QUICK_START_OFFER,
  getTemplateFooterCityLabel,
  getTemplateFooterControlsClass,
  getTemplateFooterLayoutClass,
  getTemplateGenerateLabel,
  WIZARD_GENERATE_LABEL,
} from "@/components/itineraries/wizard";

describe("template wizard footer copy", () => {
  it("makes sample-city confirmation explicit before one-tap generation", () => {
    expect(getTemplateFooterCityLabel("Seoul")).toBe("Confirm city: Seoul");
    expect(getTemplateGenerateLabel("Seoul")).toBe("Generate for Seoul");
  });

  it("keeps the last-step generate label short enough for 360 px", () => {
    expect(WIZARD_GENERATE_LABEL).toBe("Generate trip");
    expect(WIZARD_GENERATE_LABEL.length).toBeLessThanOrEqual(13);
  });

  it("falls back to city-picking copy when no city is selected", () => {
    expect(getTemplateFooterCityLabel("")).toBe("Pick a city");
    expect(getTemplateGenerateLabel("")).toBe("Generate");
  });

  it("keeps template footer controls primary-first and stable on mobile", () => {
    expect(getTemplateFooterLayoutClass(true)).toContain("grid");
    expect(getTemplateFooterLayoutClass(true)).toContain("sm:flex");
    expect(getTemplateFooterControlsClass(true)).toContain(
      "grid-cols-[minmax(0,1fr)_auto_auto]",
    );
    expect(getTemplateFooterControlsClass(true)).toContain("sm:contents");
  });
});

describe("quick-start free plan offer (2026-11-06)", () => {
  const base = { currentStep: 0, templateApplied: false, city: "Seoul", tripMode: "single" as const };

  it("offers one-tap generation once a single city is picked on step 0", () => {
    expect(canQuickStart(base)).toBe(true);
    expect(getQuickStartLabel(3)).toBe("Free 3-day plan");
    expect(getQuickStartLabel(3).length).toBeLessThanOrEqual(16);
    expect(QUICK_START_OFFER).toContain("free");
  });

  it("keeps the normal form for no city, later steps, templates and multi-city", () => {
    expect(canQuickStart({ ...base, city: "" })).toBe(false);
    expect(canQuickStart({ ...base, currentStep: 1 })).toBe(false);
    expect(canQuickStart({ ...base, templateApplied: true })).toBe(false);
    expect(canQuickStart({ ...base, tripMode: "multi" })).toBe(false);
  });
});

describe("free offer before the first tap (push M, 2026-11-15)", () => {
  const base = { currentStep: 0, templateApplied: false, tripMode: "single" as const };
  it("shows the offer on step 1 of a plain single-city plan, with or without a city", () => {
    expect(showsQuickStartOffer(base)).toBe(true);
  });
  it("hides it on later steps, for templates and for multi-city trips", () => {
    expect(showsQuickStartOffer({ ...base, currentStep: 1 })).toBe(false);
    expect(showsQuickStartOffer({ ...base, templateApplied: true })).toBe(false);
    expect(showsQuickStartOffer({ ...base, tripMode: "multi" })).toBe(false);
  });
});
