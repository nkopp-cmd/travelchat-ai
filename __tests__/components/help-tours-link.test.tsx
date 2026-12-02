import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { HELP_COUNTRIES } from "@/lib/help/phrases";
import { PostToursLink } from "@/components/blog/post-tours-link";

describe("help guide tours link (Push GC3)", () => {
  it("every help country name gives a valid /go/gyg link with the help source", async () => {
    const { gygCityToursUrl } = await import("@/lib/booking/gyg");
    for (const c of HELP_COUNTRIES) expect(gygCityToursUrl(c.name, "AB12CDE", "help"), c.slug).not.toBeNull();
  });

  it("renders one sponsored link as plain server HTML; the click sends no beacon (Push PJ1: /go/gyg is counted)", () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchMock);
    render(<PostToursLink city="South Korea" placement="help" />);
    const link = screen.getByTestId("post-gyg-link");
    expect(link.getAttribute("href")).toBe("/go/gyg?city=South+Korea&src=help");
    expect(link.getAttribute("rel")).toContain("sponsored");
    expect(screen.getByRole("heading", { name: "Book a tour in South Korea" })).toBeTruthy();
    link.addEventListener("click", (e) => e.preventDefault());
    link.click();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("is a server component: no client directive, no click beacon import", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/blog/post-tours-link.tsx", "utf8");
    expect(src).not.toMatch(/^["']use client["']/m);
    expect(src).not.toContain("trackClick");
  });
});
