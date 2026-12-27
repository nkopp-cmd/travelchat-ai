import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StoryDialog } from "@/components/itineraries/story-dialog";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("story generation options", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("shows one generic generation control and credit cost without exposing providers", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (url: string) => new Response(JSON.stringify(
      url === "/api/images/story-background" ? { sources: { ai: true }, models: [
        { provider: "flux", label: "FLUX", credits: 1, available: true },
        { provider: "seedream", label: "Seedream", credits: 2, available: true },
        { provider: "gemini", label: "Gemini Nano Banana", credits: 3, available: true },
      ] } : url === "/api/user/tier" ? { tier: "pro" } : { limits: { aiImagesPerMonth: 15 }, usage: { aiImagesThisMonth: 0 } }
    ), { headers: { "content-type": "application/json" } })));
    render(<StoryDialog itineraryId="controlled-trip" itineraryTitle="Seoul day" totalDays={1} city="Seoul" />);
    fireEvent.click(screen.getByRole("button", { name: "Stories" }));
    await waitFor(() => expect(screen.getByText(/This story will use ~9 credits/)).not.toBeNull());
    expect((screen.getByRole("button", { name: "Generate 3 Slides" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByText(/FLUX|Seedream|Gemini|Nano Banana|GPT|Luna/i)).toBeNull();
  });

  it("makes no status requests until the dialog is opened, then exactly three once", async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response("{}", { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetcher);
    render(<StoryDialog itineraryId="lazy-trip" itineraryTitle="Seoul day" totalDays={1} city="Seoul" />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stories" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(["/api/images/story-background", "/api/subscription/status", "/api/user/tier"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Stories" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it.each(["mouse", "touch"])("keeps the fullscreen buttons usable while the dialog is open (%s)", async (pointerType) => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (url: string) =>
      new Response(url.includes("/story?") ? "png" : "{}", { headers: { "content-type": url.includes("/story?") ? "image/png" : "application/json" } })));
    render(<StoryDialog itineraryId="fullscreen-trip" itineraryTitle="Hanoi day" totalDays={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Stories" }));
    fireEvent.click(await screen.findByRole("button", { name: "Generate 3 Slides" }));
    const previews = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].filter((button) => button.className.includes("aspect-[9/16]"));
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    fireEvent.click(previews[previews.length - 1]);

    const save = (await screen.findByText("Save Image")).closest("button")!;
    const view = save.parentElement!;
    // Radix turns pointer events off on <body>: without its own setting no button here gets a click.
    expect(document.body.style.pointerEvents).toBe("none");
    for (const target of [save, view.querySelector("button")!, view.querySelector("img")!]) {
      expect(getComputedStyle(target).pointerEvents).not.toBe("none");
    }
    // A press here is outside the dialog; the dialog under it must stay.
    await new Promise((resolve) => setTimeout(resolve, 20));
    fireEvent.pointerDown(view.querySelector("button")!, { button: 0, pointerType });
    fireEvent.click(view.querySelector("button")!);
    await waitFor(() => expect(screen.queryByText("Save Image")).toBeNull());
    expect(screen.getByRole("dialog")).not.toBeNull();
  });
});
