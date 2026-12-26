import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StoryDialog } from "@/components/itineraries/story-dialog";
import { createStorySlideLoader, STALL_MS } from "@/lib/story-slide-loader";

const toast = vi.hoisted(() => vi.fn());
// The shared setup mocks next/image as text; these tests look at the picture addresses.
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} /> }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

const png = (id: string) => {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], end = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  return new Uint8Array([...head, ...new TextEncoder().encode(`slide:${id}`), ...end]);
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const slideId = (url: string) => { const q = new URL(url, "https://x").searchParams; return q.get("slide") === "day" ? `day${q.get("day")}` : q.get("slide")!; };

type Handler = (id: string, call: number) => Response | Promise<Response>;
let renders: string[], uploads: Array<Record<string, Blob>>, openUrls: Set<string>, running: number, peak: number;
let onSlide: Handler, onUpload: (keys: string[], call: number) => Response | Promise<Response>;

// jsdom's FormData refuses Node blobs.
class Form { parts: Record<string, Blob> = {}; append(key: string, blob: Blob) { this.parts[key] = blob; } }

beforeEach(() => {
  renders = []; uploads = []; openUrls = new Set(); running = 0; peak = 0; toast.mockClear();
  onSlide = (id) => new Response(png(id));
  onUpload = (keys) => json({ success: true, retentionDays: 7, slides: Object.fromEntries(keys.map((key) => [key, `https://saved.example/${key}`])) });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
  let next = 0;
  Object.assign(URL, {
    createObjectURL: vi.fn(() => { const url = `blob:slide-${next++}`; openUrls.add(url); return url; }),
    revokeObjectURL: vi.fn((url: string) => openUrls.delete(url)),
  });
  vi.stubGlobal("FormData", Form);
  vi.stubGlobal("Blob", NodeBlob); // jsdom's Blob has no arrayBuffer().
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/story/persist")) {
      const parts = (init!.body as unknown as Form).parts;
      uploads.push(parts);
      return onUpload(Object.keys(parts), uploads.length);
    }
    if (url.includes("/story?")) {
      const id = slideId(url);
      renders.push(id);
      peak = Math.max(peak, ++running);
      try {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return await onSlide(id, renders.filter((seen) => seen === id).length);
      } finally { running--; }
    }
    if (url === "/api/images/story-background" && init?.method === "POST") return json({ success: false });
    if (url === "/api/user/tier") return json({ tier: "free" });
    return json({});
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const text = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());
/** No city: slides are shown and nothing is saved until the user asks. */
async function openStory(props: { city?: string; days?: number } = {}) {
  const view = render(<StoryDialog itineraryId="trip" itineraryTitle="Hanoi days" totalDays={props.days ?? 3} city={props.city} />);
  fireEvent.click(screen.getByRole("button", { name: "Stories" }));
  fireEvent.click(await screen.findByRole("button", { name: `Generate ${(props.days ?? 3) + 2} Slides` }));
  await screen.findByRole("button", { name: /Save to Localley|Rendering|Uploading|Saved/ });
  return view;
}
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save to Localley" }));
const saved = () => waitFor(() => expect(screen.getByRole("button", { name: "Saved" })).toBeTruthy(), { timeout: 15000 });
const saveFailed = () => waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Save failed" })), { timeout: 15000 });

describe("story dialog slides", () => {
  it("renders each slide once for preview and automatic save, then downloads without the network", async () => {
    await openStory({ city: "Hanoi" });
    await saved();
    expect([...renders].sort()).toEqual(["cover", "day1", "day2", "day3", "summary"]);
    expect(uploads).toHaveLength(1);
    expect(Object.keys(uploads[0])).toEqual(["cover", "day1", "day2", "day3", "summary"]);
    for (const [key, blob] of Object.entries(uploads[0])) expect(await text(blob)).toContain(`slide:${key}`);
    expect(document.querySelectorAll('img[src^="blob:"]')).toHaveLength(6); // 5 thumbnails and the big preview
    expect(document.querySelectorAll('img[src*="/story?"]')).toHaveLength(0);
    const calls = vi.mocked(fetch).mock.calls.length;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(document.querySelector("button.max-w-\\[240px\\]")!);
    fireEvent.click(await screen.findByRole("button", { name: "Save Image", hidden: true }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Image saved!" })));
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
  }, 30000);

  it("never asks for more than three slides at once on a long trip", async () => {
    await openStory({ days: 14 });
    save();
    await saved();
    expect(renders).toHaveLength(16);
    expect(Object.keys(uploads[0])).toHaveLength(16);
    expect(peak).toBe(3);
  }, 30000);

  it("asks again after a dropped connection, a server error and a cut-off file, for that slide only", async () => {
    onSlide = (id, call) => {
      if (id === "cover" && call === 1) throw new TypeError("Failed to fetch");
      if (id === "day1" && call === 1) return new Response("busy", { status: 503 });
      if (id === "day2" && call === 1) return new Response(png(id).slice(0, 14));
      return new Response(png(id));
    };
    await openStory();
    save();
    await saved();
    expect([...renders].sort()).toEqual(["cover", "cover", "day1", "day1", "day2", "day2", "day3", "summary"]);
    for (const [key, blob] of Object.entries(uploads[0])) expect(await text(blob)).toContain(`slide:${key}IEND`);
  }, 30000);

  it("uploads nothing while a slide is missing; saving again fetches only that slide", async () => {
    let offline = true;
    onSlide = (id) => { if (id === "summary" && offline) throw new TypeError("Failed to fetch"); return new Response(png(id)); };
    await openStory();
    save();
    await saveFailed();
    expect(uploads).toHaveLength(0);
    offline = false;
    renders.length = 0;
    save();
    await saved();
    expect(renders).toEqual(["summary"]);
    expect(Object.keys(uploads[0])).toHaveLength(5);
  }, 60000);

  it("repeats an interrupted or incomplete upload with every slide and no new render", async () => {
    const good = onUpload;
    onUpload = (keys, call) => {
      if (call === 1) throw new TypeError("Failed to fetch");
      return call === 2 ? good(keys.slice(1), call) : good(keys, call);
    };
    await openStory();
    save();
    await saved();
    expect(uploads.map((parts) => Object.keys(parts).length)).toEqual([5, 5, 5]);
    expect(renders).toHaveLength(5);
  }, 30000);

  it("does not repeat an upload the server refused", async () => {
    onUpload = () => json({ error: "forbidden" }, 403);
    await openStory();
    save();
    await saveFailed();
    expect(uploads).toHaveLength(1);
  }, 30000);

  it("shows the loaded picture in full screen when another tab replaced the saved story", async () => {
    await openStory({ city: "Hanoi" });
    await saved();
    fireEvent.click(document.querySelector("button.max-w-\\[240px\\]")!);
    const big = [...document.querySelectorAll("img")].find(({ src }) => src === "https://saved.example/cover")!;
    fireEvent.error(big);
    expect(big.src).toMatch(/^blob:slide-/);
    const shown = big.src;
    fireEvent.error(big); // No loop when the picture itself fails.
    expect(big.src).toBe(shown);
  }, 30000);

  it("saves exactly the pictures on screen, and a new story never reuses old ones", async () => {
    let version = "old";
    onSlide = (id) => new Response(png(`${version}-${id}`));
    const first = await openStory();
    await waitFor(() => expect(openUrls.size).toBe(5));
    version = "new"; // The trip changes in another tab after the preview was drawn.
    save();
    await saved();
    for (const [key, blob] of Object.entries(uploads[0])) expect(await text(blob)).toContain(`slide:old-${key}IEND`);
    first.unmount();
    await openStory();
    save();
    await saved();
    for (const [key, blob] of Object.entries(uploads[1])) expect(await text(blob)).toContain(`slide:new-${key}IEND`);
  }, 30000);

  it("frees the pictures when the page is left", async () => {
    const view = await openStory();
    await waitFor(() => expect(openUrls.size).toBe(5));
    act(() => view.unmount());
    expect(openUrls.size).toBe(0);
  }, 30000);
});

describe("story slide loader", () => {
  const stream = (start: (controller: ReadableStreamDefaultController<Uint8Array>) => void, signal: AbortSignal) => new Response(new ReadableStream({
    start(controller) { signal.addEventListener("abort", () => controller.error(new Error("aborted"))); start(controller); },
  }));

  it("ends a connection that goes silent and asks again", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) =>
      ++calls === 1 ? stream((c) => c.enqueue(png("x").slice(0, 9)), init.signal!) : new Response(png("x"))));
    const slide = createStorySlideLoader().load("/slide/1");
    await vi.advanceTimersByTimeAsync(STALL_MS - 5000);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await text((await slide).blob)).toContain("slide:xIEND");
    expect(calls).toBe(2);
  });

  it("lets a slow connection finish as long as bytes arrive", async () => {
    const bytes = png("slow");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => stream((c) => {
      [0, 1, 2, 3].forEach((part) => setTimeout(() => {
        c.enqueue(bytes.slice(part * 8, part === 3 ? undefined : part * 8 + 8));
        if (part === 3) c.close();
      }, (part + 1) * (STALL_MS - 5000)));
    }, init.signal!)));
    const slide = createStorySlideLoader().load("/slide/1");
    await vi.advanceTimersByTimeAsync(4 * STALL_MS);
    expect(await text((await slide).blob)).toContain("slide:slowIEND");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stops waiting slides after dispose", async () => {
    const loader = createStorySlideLoader();
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
      if (init.signal!.aborted) reject(new Error("aborted"));
      init.signal!.addEventListener("abort", () => reject(new Error("aborted")));
    })));
    const slides = Promise.allSettled([1, 2, 3, 4, 5].map((n) => loader.load(`/slide/${n}`)));
    loader.dispose();
    expect((await slides).every(({ status }) => status === "rejected")).toBe(true);
    expect(openUrls.size).toBe(0);
  });
});
