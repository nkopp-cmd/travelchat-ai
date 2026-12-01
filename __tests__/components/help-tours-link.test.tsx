import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { HELP_COUNTRIES } from "@/lib/help/phrases";
import { PostToursLink } from "@/components/blog/post-tours-link";

describe("help guide tours link (Push GC3)", () => {
  it("every help country name gives a valid /go/gyg link with the help source", async () => {
    const { gygCityToursUrl } = await import("@/lib/booking/gyg");
    for (const c of HELP_COUNTRIES) expect(gygCityToursUrl(c.name, "AB12CDE", "help"), c.slug).not.toBeNull();
  });

  it("renders one sponsored link and tracks the click as help", () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchMock);
    render(<PostToursLink city="South Korea" slug="help-korea" placement="help" />);
    const link = screen.getByTestId("post-gyg-link");
    expect(link.getAttribute("href")).toBe("/go/gyg?city=South+Korea&src=help");
    expect(link.getAttribute("rel")).toContain("sponsored");
    expect(screen.getByRole("heading", { name: "Book a tour in South Korea" })).toBeTruthy();
    link.click();
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.trackingId).toBe("getyourguide-help-korea-help");
    vi.unstubAllGlobals();
  });
});
