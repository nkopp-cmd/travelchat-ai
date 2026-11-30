import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HelpMenuPage from "@/app/help/[country]/menu/page";
import { helpCountry, helpPhrases } from "@/lib/help/phrases";

// React error #418 on the live page: the inline script wrote into server-rendered nodes before hydration.
describe("help menu page hydration", () => {
  it("renders the order phrase on the server and the inline script changes nothing before a user action", async () => {
    const country = helpCountry("korea")!;
    const order = helpPhrases(country).flatMap((group) => group.phrases).find((phrase) => phrase.id === "order_this")!;
    const html = renderToStaticMarkup(await HelpMenuPage({ params: Promise.resolve({ country: "korea" }) }));
    document.body.innerHTML = html;
    const card = document.getElementById("menu-card")!;
    expect(card.textContent).toContain(order.text);
    expect(card.textContent).toContain(order.en);

    const before = document.body.innerHTML;
    const script = document.querySelector("script:not([type=\"application/ld+json\"])")!;
    new Function(script.textContent ?? "")();
    expect(document.body.innerHTML).toBe(before);
  });
});

it("ignores a scan that completes after the visitor has selected another photo", async () => {
  document.body.innerHTML = renderToStaticMarkup(await HelpMenuPage({ params: Promise.resolve({ country: "korea" }) }));
  const input = document.querySelector<HTMLInputElement>("#menu-file")!;
  const results = document.getElementById("menu-list")!;
  const status = document.getElementById("menu-status")!;
  const script = document.querySelector("script:not([type=\"application/ld+json\"])")!;
  const pending: Array<(response: Response) => void> = [];
  const fetchMenu = vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve)));
  vi.stubGlobal("fetch", fetchMenu);
  vi.stubGlobal("Image", class {
    width = 800;
    height = 400;
    onload?: () => void;
    set src(_url: string) {
      queueMicrotask(() => this.onload?.());
    }
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:menu");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AA==");

  function selectPhoto(name: string) {
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["photo"], name)] });
    input.dispatchEvent(new Event("change"));
  }

  function menuResponse(english: string) {
    return Response.json({
      status: "ok",
      result: { dishes: [{ english, original: english, tags: [] }], notes: [] },
      remaining: 4,
    });
  }

  try {
    new Function(script.textContent ?? "")();
    selectPhoto("first.jpg");
    await vi.waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(1));
    selectPhoto("second.jpg");
    await vi.waitFor(() => expect(fetchMenu).toHaveBeenCalledTimes(2));
    pending[1](menuResponse("Fresh rice"));
    await vi.waitFor(() => expect(results.textContent).toContain("Fresh rice"));
    const currentStatus = status.textContent;
    pending[0](menuResponse("Old noodles"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(results.querySelectorAll("li")).toHaveLength(1);
    expect(results.textContent).toContain("Fresh rice");
    expect(status.textContent).toBe(currentStatus);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
