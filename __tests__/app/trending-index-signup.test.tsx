import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const events = vi.hoisted(() => ({ list: [] as Array<{ slug: string; label: string; spots: unknown[]; articleCount: number }> }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/trending",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/viral/events", () => ({ fetchViralEvents: vi.fn(async () => events.list) }));

import TrendingPage from "@/app/trending/page";
import { NEWSLETTER_SUBSCRIBE_ACTION } from "@/components/newsletter/localley-signup";

const formSelector = `form[action="${NEWSLETTER_SUBSCRIBE_ACTION}"]`;
const event = (n: number) => ({ slug: `event-${n}`, label: `Event ${n}`, spots: [{}], articleCount: 2 });

// Push NU3: on phones the form sat in the last screen of /trending (y=2395 of 2719).
describe("/trending newsletter form", () => {
  it("follows the first 3 events, once, with source trending", async () => {
    events.list = Array.from({ length: 8 }, (_, i) => event(i + 1));
    const { container } = render(await TrendingPage());
    const forms = container.querySelectorAll(formSelector);
    expect(forms).toHaveLength(1);
    expect(forms[0].querySelector<HTMLInputElement>('input[name="source"]')?.value).toBe("trending");
    const items = [...container.querySelectorAll("ul > li")];
    expect(items[3].querySelector(formSelector)).not.toBeNull();
    expect(items.slice(0, 3).map((li) => li.querySelector("a")?.getAttribute("href"))).toEqual([
      "/trending/event-1",
      "/trending/event-2",
      "/trending/event-3",
    ]);
  });

  it("follows the last event when there are fewer than 3", async () => {
    events.list = [event(1), event(2)];
    const { container } = render(await TrendingPage());
    const items = [...container.querySelectorAll("ul > li")];
    expect(container.querySelectorAll(formSelector)).toHaveLength(1);
    expect(items[2].querySelector(formSelector)).not.toBeNull();
  });

  it("still shows the form when there are no events", async () => {
    events.list = [];
    const { container } = render(await TrendingPage());
    expect(container.querySelectorAll(formSelector)).toHaveLength(1);
    // Only the guide links (StarterGuideLinks) stay: no event list.
    expect(container.querySelectorAll('ul:not([data-testid="starter-guides"] ul)')).toHaveLength(0);
    expect(container.querySelector('a[href="/blog/seoul-hidden-gems"]')).not.toBeNull();
  });
});
