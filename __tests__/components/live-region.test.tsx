import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveRegion } from "@/components/accessibility/live-region";

afterEach(() => {
    vi.useRealTimers();
});

it("keeps the same live region and cancels the previous announcement timer", () => {
    vi.useFakeTimers();
    const { rerender } = render(<LiveRegion message="Loading" />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("Loading");
    expect(region.getAttribute("aria-live")).toBe("polite");
    vi.advanceTimersByTime(600);
    rerender(<LiveRegion message="Ready" politeness="assertive" />);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.getAttribute("aria-live")).toBe("assertive");
    vi.advanceTimersByTime(999);
    expect(region.textContent).toBe("Ready");
    vi.advanceTimersByTime(1);
    expect(region.textContent).toBe("");
});

it("clears immediately on empty input and can repeat a persistent message", () => {
    vi.useFakeTimers();
    const { rerender, unmount } = render(<LiveRegion message="Saved" clearAfter={0} />);
    const region = screen.getByRole("status");
    vi.advanceTimersByTime(5000);
    expect(region.textContent).toBe("Saved");
    rerender(<LiveRegion message="" />);
    expect(region.textContent).toBe("");
    rerender(<LiveRegion message="Saved" />);
    expect(region.textContent).toBe("Saved");
    unmount();
    vi.advanceTimersByTime(1000);
    expect(region.textContent).toBe("Saved");
});
