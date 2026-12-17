import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookFilter, type BookFilterItem } from "@/components/seoul-book/book-filter";

const items: BookFilterItem[] = [
  { slug: "mingles", nameEn: "Mingles", nameKo: "밍글스", district: "Cheongdam", category: "Fine dining", method: "online-international", q: "mingles 밍글스 cheongdam fine dining" },
  { slug: "jinokhwa", nameEn: "Jinokhwa Halmae", nameKo: "진옥화할매원조닭한마리", district: "Jongno", category: "Walk-in classic", method: "walk-in-queue", q: "jinokhwa halmae 진옥화할매원조닭한마리 jongno walk-in classic" },
];

afterEach(() => { window.history.replaceState(null, "", "/"); vi.restoreAllMocks(); });

describe("Seoul booking checker filter (B1, live fix after 37ff2add)", () => {
  it("filters by English or Korean name and offers the concierge for an unknown name", () => {
    render(<BookFilter items={items} priceUsd={15} />);
    expect(screen.getByTestId("book-count").textContent).toBe("2 of 2 restaurants checked by hand");
    fireEvent.change(screen.getByLabelText(/Restaurant name/), { target: { value: "진옥화" } });
    expect(screen.getByTestId("book-count").textContent).toBe("1 of 2 restaurants checked by hand");
    expect(screen.getByRole("link", { name: /Jinokhwa/ }).getAttribute("href")).toBe("/seoul/book/jinokhwa");
    fireEvent.change(screen.getByLabelText(/Restaurant name/), { target: { value: "Some Bistro" } });
    expect(screen.getByTestId("book-none-ask").getAttribute("href")).toBe("/seoul/reservations?venue=Some%20Bistro");
  });

  it("B6: sends one miss beacon per unknown name after typing stops", () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<BookFilter items={items} priceUsd={15} />);
      const input = screen.getByLabelText(/Restaurant name/);
      fireEvent.change(input, { target: { value: "Hanil" } });
      act(() => { vi.advanceTimersByTime(500); });
      fireEvent.change(input, { target: { value: "Hanilkwan" } });
      act(() => { vi.advanceTimersByTime(1300); });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe("/api/seoul/book/miss?q=hanilkwan");
      fireEvent.change(input, { target: { value: "Mingles" } }); // a hit: no beacon
      act(() => { vi.advanceTimersByTime(1300); });
      fireEvent.change(input, { target: { value: "hanilkwan" } }); // same miss again: no second beacon
      act(() => { vi.advanceTimersByTime(1300); });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("hydrates the server HTML without a mismatch and then applies ?q=", async () => {
    const html = renderToString(<BookFilter items={items} priceUsd={15} />);
    expect(html).toContain("Mingles"); // every venue is in the server HTML
    window.history.replaceState(null, "", "/seoul/book?q=mingles");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const errors: unknown[] = [];
    await act(async () => { hydrateRoot(container, <BookFilter items={items} priceUsd={15} />, { onRecoverableError: (e) => errors.push(e) }); });
    expect(errors).toEqual([]);
    expect(container.querySelector("input")?.value).toBe("mingles");
    expect(container.querySelector('[data-testid="book-count"]')?.textContent).toBe("1 of 2 restaurants checked by hand");
    container.remove();
  });
});
