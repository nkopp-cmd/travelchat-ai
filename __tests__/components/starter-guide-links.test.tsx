// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { StarterGuideLinks } from "@/components/blog/starter-guide-links";
import { STARTER_GUIDE_SLUGS, starterGuides } from "@/lib/blog/posts";

it("links every starter guide and the paid Seoul booking page", () => {
  expect(starterGuides().map((p) => p.slug)).toEqual([...STARTER_GUIDE_SLUGS]);
  const { container } = render(<StarterGuideLinks />);
  const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(hrefs).toEqual([...STARTER_GUIDE_SLUGS.map((s) => `/blog/${s}`), "/seoul/reservations"]);
});
