import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TemplatePicker, getTemplateUrl } from "@/components/templates/template-picker";
import type { ItineraryTemplate } from "@/lib/templates";

function makeTemplate(
  overrides: Partial<ItineraryTemplate> & Pick<ItineraryTemplate, "id" | "name">,
): ItineraryTemplate {
  return {
    id: overrides.id,
    name: overrides.name,
    description: overrides.description || "Off-the-beaten-path experiences like a local",
    icon: overrides.icon || "key",
    emoji: overrides.emoji || "key",
    days: overrides.days || 5,
    pace: overrides.pace || "moderate",
    focus: overrides.focus || ["Hidden Gems", "Local Neighborhoods"],
    activitiesPerDay: overrides.activitiesPerDay || 4,
    targetAudience: overrides.targetAudience || "Seasoned travelers",
    prompt: overrides.prompt || "Build an authentic local itinerary.",
    tags: overrides.tags || ["Local", "Hidden Gems"],
    color: overrides.color || "from-violet-500 to-purple-500",
  };
}

const template = makeTemplate({
  id: "local-authentic",
  name: "Local's Guide",
  emoji: "L",
});

const templates: ItineraryTemplate[] = [
  template,
  makeTemplate({
    id: "foodie",
    name: "Food Crawl",
    emoji: "F",
    pace: "relaxed",
    days: 3,
  }),
  makeTemplate({
    id: "active-weekend",
    name: "Active Weekend",
    emoji: "A",
    pace: "active",
    days: 2,
  }),
];

describe("getTemplateUrl", () => {
  it("preloads the template and its sample city for one-tap generation", () => {
    const url = getTemplateUrl(template);

    expect(url).toBe("/itineraries/new?template=local-authentic&city=Tokyo");
  });
});

describe("TemplatePicker", () => {
  it("disables the pace controls until hydration and keeps the planner links available", () => {
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(<TemplatePicker templates={templates} />);

    const controls = within(within(container).getByRole("group", { name: "Travel pace" }));
    expect(controls.getAllByRole("button").every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(within(container).getByRole("link", { name: /Active Weekend/ }).getAttribute("href"))
      .toBe(getTemplateUrl(templates[2]));

    render(<TemplatePicker templates={templates} />, { container, hydrate: true });
    const active = controls.getByRole<HTMLButtonElement>("button", { name: "Active" });
    expect(active.disabled).toBe(false);
    fireEvent.click(active);

    expect(active.getAttribute("aria-pressed")).toBe("true");
    expect(within(screen.getByTestId("template-mobile-cta")).getByRole("link").getAttribute("href"))
      .toBe(getTemplateUrl(templates[2]));
  });

  it("announces the selected pace when the filter changes", () => {
    render(<TemplatePicker templates={templates} />);

    const filters = within(screen.getByRole("group", { name: "Travel pace" }));
    expect(filters.getByRole("button", { name: "All", pressed: true })).toBeTruthy();

    fireEvent.click(filters.getByRole("button", { name: "Active" }));

    expect(filters.getByRole("button", { name: "Active", pressed: true })).toBeTruthy();
    expect(filters.getByRole("button", { name: "All", pressed: false })).toBeTruthy();
  });

  it("keeps template cards compact and leaves room for the sticky mobile CTA", () => {
    render(<TemplatePicker templates={templates} />);

    expect(screen.getByTestId("template-picker-shell").className).toContain(
      "pb-[calc(8rem+env(safe-area-inset-bottom,0px))]",
    );
    expect(screen.getByTestId("template-picker-shell").className).toContain(
      "lg:grid-cols-[minmax(0,1fr)_21rem]",
    );
    expect(screen.getByTestId("template-picker-shell").className).toContain(
      "lg:pb-0",
    );
    expect(screen.getByTestId("template-picker-grid").className).toContain(
      "grid-cols-2",
    );
    expect(screen.getByTestId("template-picker-grid").className).toContain(
      "gap-1.5",
    );
    expect(screen.getByTestId("template-picker-grid").className).toContain(
      "min-[430px]:grid-cols-3",
    );
    expect(screen.getByTestId("template-picker-grid").className).toContain(
      "xl:grid-cols-4",
    );
    expect(screen.getAllByTestId("template-card-content")[0].className).toContain(
      "p-1.5",
    );
    expect(screen.getAllByTestId("template-card-content")[0].className).toContain(
      "sm:p-2",
    );
    expect(screen.getByTestId("template-mobile-cta").className).toContain(
      "fixed",
    );
    expect(screen.getByTestId("template-mobile-cta").className).toContain(
      "z-40",
    );
    expect(screen.getByTestId("template-mobile-cta").className).toContain(
      "bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))]",
    );
    expect(screen.getByTestId("template-mobile-cta").className).toContain(
      "md:bottom-0",
    );
    expect(screen.getByTestId("template-mobile-cta").className).toContain(
      "md:pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]",
    );
    expect(screen.getByTestId("template-mobile-cta").className).toContain(
      "lg:hidden",
    );
  });

  it("updates the one-tap mobile CTA when a different template is selected", () => {
    render(<TemplatePicker templates={templates} />);

    const mobileCta = screen.getByTestId("template-mobile-cta");
    expect(mobileCta.textContent).toContain("Local's Guide");
    expect(
      screen.getByRole("link", { name: /use template/i }).getAttribute("href"),
    ).toBe(
      "/itineraries/new?template=local-authentic&city=Tokyo",
    );

    fireEvent.focus(
      screen.getByRole("link", { name: /Active Weekend/ }),
    );

    expect(mobileCta.textContent).toContain("Active Weekend");
    expect(
      screen.getByRole("link", { name: /use template/i }).getAttribute("href"),
    ).toBe(
      "/itineraries/new?template=active-weekend&city=Tokyo",
    );
  });

  it("makes every template card a direct planner link (one tap, no JS needed)", () => {
    render(<TemplatePicker templates={templates} />);

    const cardLinks = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"))
      .filter((href): href is string => Boolean(href?.startsWith("/itineraries/new?template=")));

    for (const t of templates) {
      expect(cardLinks).toContain(getTemplateUrl(t));
    }
    expect(screen.queryByRole("button", { name: /Food Crawl/ })).toBeNull();
    expect(
      screen.getByRole("link", { name: /Food Crawl/ }).getAttribute("href"),
    ).toBe("/itineraries/new?template=foodie&city=Tokyo");
  });
});
