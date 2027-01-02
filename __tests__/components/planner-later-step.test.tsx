import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/itineraries/wizard/step-duration", () => ({ StepDuration: () => <h2>Days</h2> }));
vi.mock("@/components/itineraries/wizard/step-interests", () => ({ StepInterests: () => <h2>Interests</h2> }));
vi.mock("@/components/itineraries/wizard/step-preferences", () => ({ StepPreferences: () => <h2>Pace</h2> }));
import { LaterStep, preloadStep } from "@/components/itineraries/wizard/later-step";

describe("planner steps after the city", () => {
  afterEach(cleanup);

  it("shows a step without a loading text when its file was fetched before the tap", async () => {
    preloadStep(2);
    await vi.dynamicImportSettled();
    render(<LaterStep index={2} />);
    expect(screen.getByRole("heading").textContent).toBe("Interests");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("loads the file itself when nothing was fetched before", async () => {
    render(<LaterStep index={1} />);
    expect(screen.getByRole("status").textContent).toContain("Loading trip options");
    expect((await screen.findByRole("heading")).textContent).toBe("Days");
  });

  it("ignores a step that does not exist", () => {
    expect(() => preloadStep(4)).not.toThrow();
  });

  it("keeps the later steps out of React lazy parts, which wait 300 ms after their fallback", () => {
    expect(readFileSync("components/itineraries/wizard/index.tsx", "utf8")).not.toMatch(/dynamic\(\(\) => import\("\.\/step-/);
  });
});
