import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/client", () => ({ useAuth: () => ({ isSignedIn: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import { ReviewForm } from "@/components/spots/review-form";

afterEach(() => { cleanup(); window.localStorage.clear(); });

// Push QE1: a signed-out submit keeps the review and offers sign-up instead of a dead-end toast.
describe("review form signed out", () => {
  it("saves rating + text, links to sign-up and restores them after return", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<ReviewForm spotId="s1" />);
    fireEvent.click(screen.getByRole("button", { name: "Rate 4 stars" }));
    fireEvent.change(screen.getByLabelText("Your review"), { target: { value: "Short queue, great broth and kind staff." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Review" }));
    const link = (await screen.findByTestId("review-signup")).querySelector("a");
    expect(link?.textContent).toBe("Sign up to post your review");
    expect(link?.getAttribute("href")).toMatch(/^\/sign-up\?redirect_url=/);
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
    render(<ReviewForm spotId="s1" />);
    expect((screen.getByLabelText("Your review") as HTMLTextAreaElement).value).toBe("Short queue, great broth and kind staff.");
    expect(screen.getByRole("button", { name: "Rate 4 stars" }).getAttribute("aria-pressed")).toBe("true");
    vi.unstubAllGlobals();
  });
});
