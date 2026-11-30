import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import axe from "axe-core";
import { BlogMarkdown } from "@/lib/blog/markdown";
import { BLOG_POSTS } from "@/lib/blog/posts";

// Push FE1: blog price tables scroll sideways on a 390 px phone. The scroll box must be a named,
// focusable region so a keyboard user can scroll it (axe scrollable-region-focusable, WCAG 2.1.1),
// and each row names itself with a row header. jsdom has no layout, so the attributes are
// asserted directly and axe runs for the rest of the table markup.
const SOURCE = [
  "Intro line.",
  "",
  "| Dish | Typical price | Where to try it |",
  "|---|---|---|",
  "| **Odeng** fish cake | ₩500–₩1,500 | [Any market](/spots) |",
  "| Hotteok | ₩1,000–₩2,500 | Namdaemun |",
].join("\n");

describe("blog table accessibility (Push FE1)", { timeout: 30_000 }, () => {
  it("wraps the table in a focusable region named by its headers", () => {
    const { container } = render(<BlogMarkdown source={SOURCE} />);
    const region = container.querySelector('[role="region"]');
    expect(region).not.toBeNull();
    expect(region!.getAttribute("tabindex")).toBe("0");
    expect(region!.getAttribute("aria-label")).toBe("Table: Dish, Typical price, Where to try it");
    expect(region!.querySelector("table")).not.toBeNull();
  });

  it("gives each body row a row header and keeps column headers", () => {
    const { container } = render(<BlogMarkdown source={SOURCE} />);
    expect([...container.querySelectorAll('th[scope="col"]')].map((th) => th.textContent)).toEqual(["Dish", "Typical price", "Where to try it"]);
    expect([...container.querySelectorAll('tbody th[scope="row"]')].map((th) => th.textContent)).toEqual(["Odeng fish cake", "Hotteok"]);
    expect(container.querySelectorAll("tbody td")).toHaveLength(4);
  });

  it("has no serious or critical axe violation", async () => {
    const { container } = render(<main><BlogMarkdown source={SOURCE} /></main>);
    const result = await axe.run(container, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"],
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  });

  it("every bundled post with a table renders it as a focusable region", () => {
    const withTable = BLOG_POSTS.filter((p) => /^\|.*\|\s*$/m.test(p.body));
    expect(withTable.length).toBeGreaterThan(0);
    for (const post of withTable) {
      const { container, unmount } = render(<BlogMarkdown source={post.body} />);
      const regions = container.querySelectorAll('[role="region"][tabindex="0"]');
      expect(regions.length, post.slug).toBeGreaterThan(0);
      regions.forEach((r) => expect(r.getAttribute("aria-label"), post.slug).toMatch(/^Table: \S/));
      unmount();
    }
  });
});
