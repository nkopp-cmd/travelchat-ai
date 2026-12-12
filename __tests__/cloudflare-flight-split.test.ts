import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error build script without types
import { FLIGHT_INLINE_COOKIE as LOADER_COOKIE, loaderScript } from "../scripts/cf-defer-scripts.mjs";
import { FLIGHT_PATH, serveFlight, splitFlight, withSplitFlight } from "../cloudflare/opennext/flight-split";
import { FLIGHT_INLINE_COOKIE, isEdgeCacheable } from "../cloudflare/opennext/edge-html-cache";

const LOADER = loaderScript(["/_next/static/chunks/a.js"], [], [], 'img[fetchpriority="high"]');
const FLIGHT = [
  "<script>(self.__next_f=self.__next_f||[]).push([0])</script>",
  '<script>self.__next_f.push([1,"1:I[\\"x\\"]\\n"])</script>',
  '<script>self.__next_f.push([1,"0:{\\"a\\":\\"\\u003cb\\u003e\\"}\\n"])</script>',
];
const page = (loader = LOADER) =>
  `<!DOCTYPE html><html><head></head><body><main><h1>Spot</h1><script>window.other=1</script></main>${FLIGHT.join("")}${loader}</body></html>`;

class MemoryCache {
  store = new Map<string, Response>();
  async match(request: Request) { return this.store.get(request.url)?.clone(); }
  async put(request: Request, response: Response) { this.store.set(request.url, response); }
}

describe("spot flight leaves the HTML (Push NX3)", () => {
  it("moves every flight script, in order, to one content-addressed file", async () => {
    const split = (await splitFlight(page()))!;
    expect(split.path).toMatch(FLIGHT_PATH);
    expect(split.html).not.toContain("__next_f");
    expect(split.html).toContain(`<script>self.__llF="${split.path}"</script>`);
    expect(split.html).toContain("<script>window.other=1</script>");
    expect(split.html.indexOf("self.__llF=")).toBeLessThan(split.html.indexOf("self.__llF;"));
    const bodies = FLIGHT.map((tag) => tag.replace(/^<script>|<\/script>$/g, ""));
    expect(split.script).toBe(`${bodies.join(";\n")};\n`);
    // Same flight, same file; different flight, different file.
    expect((await splitFlight(page()))!.path).toBe(split.path);
    expect((await splitFlight(page().replace("\\u003cb", "\\u003ci")))!.path).not.toBe(split.path);
  });

  it("runs the moved flight like the inline scripts did", async () => {
    const split = (await splitFlight(page()))!;
    const self = {} as { __next_f?: unknown[] };
    new Function("self", split.script)(self);
    expect(self.__next_f).toEqual([[0], [1, '1:I["x"]\n'], [1, '0:{"a":"<b>"}\n']]);
  });

  it("keeps a page without the deferred loader or without flight unchanged", async () => {
    expect(await splitFlight(page(""))).toBeNull();
    expect(await splitFlight(page().replace(/<script>\(?self\.__next_f[\s\S]*?<\/script>/g, ""))).toBeNull();
  });

  it("stores the file before the HTML goes out and serves it immutable; a gone file is a 404", async () => {
    const cache = new MemoryCache();
    const response = new Response(page(), { headers: { "content-type": "text/html; charset=utf-8", "content-length": "1" } });
    const out = await withSplitFlight(response, cache, "https://www.localley.io", 93600);
    const html = await out.text();
    const path = /self\.__llF="([^"]+)"/.exec(html)![1];
    expect(out.headers.get("content-length")).toBeNull();
    const stored = cache.store.get(`https://www.localley.io${path}`)!;
    expect(stored.headers.get("cache-control")).toBe("public, s-maxage=93600");
    const served = (await serveFlight(new Request(`https://www.localley.io${path}`), cache))!;
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(served.headers.get("cache-control")).toContain("immutable");
    expect(await served.text()).toContain("(self.__next_f=self.__next_f||[]).push([0]);");
    const gone = (await serveFlight(new Request(`https://www.localley.io/_localley/flight/${"0".repeat(32)}.js`), cache))!;
    expect(gone.status).toBe(404);
    expect(gone.headers.get("cache-control")).toBe("no-store");
    expect(await serveFlight(new Request("https://www.localley.io/spots"), cache)).toBeNull();
  });

  it("sends the original HTML when the file cannot be stored", async () => {
    const cache = new MemoryCache();
    cache.put = async () => { throw new Error("cache down"); };
    const out = await withSplitFlight(new Response(page(), { headers: { "content-type": "text/html" } }), cache, "https://www.localley.io", 1);
    expect(await out.text()).toBe(page());
  });

  it("a reload with the inline-flight cookie skips the shared spot entry", () => {
    expect(FLIGHT_INLINE_COOKIE).toBe(LOADER_COOKIE);
    const url = "https://www.localley.io/spots/01f9ff9b-8e2e-466b-8a9f-5502bc619e75";
    expect(isEdgeCacheable(new Request(url))).toBe(true);
    expect(isEdgeCacheable(new Request(url, { headers: { cookie: `${FLIGHT_INLINE_COOKIE}=1` } }))).toBe(false);
  });
});

describe("loader runs the flight file before the chunks", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete (window as { __llF?: string }).__llF;
    sessionStorage.clear();
  });
  const start = () => {
    vi.useFakeTimers();
    (window as { __llF?: string }).__llF = "/_localley/flight/abc.js";
    document.body.innerHTML = "<p>text</p>";
    new Function(LOADER.replace(/^<script>|<\/script>$/g, ""))();
    window.dispatchEvent(new Event("pointerdown"));
  };
  const scripts = () => [...document.head.querySelectorAll("script")].map((s) => s.getAttribute("src"));

  it("preloads the chunks, runs the flight, then adds the chunks", () => {
    start();
    expect(scripts()).toEqual(["/_localley/flight/abc.js"]);
    expect(document.head.querySelector('link[rel="preload"]')?.getAttribute("href")).toBe("/_next/static/chunks/a.js");
    document.head.querySelector("script")!.dispatchEvent(new Event("load"));
    expect(scripts()).toEqual(["/_localley/flight/abc.js", "/_next/static/chunks/a.js"]);
  });

  it("reloads once with the cookie when the flight file is gone", () => {
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, reload } as Location);
    start();
    document.head.querySelector("script")!.dispatchEvent(new Event("error"));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.cookie).toContain(`${FLIGHT_INLINE_COOKIE}=1`);
    expect(scripts()).toEqual(["/_localley/flight/abc.js"]);
    document.head.innerHTML = "";
    start();
    document.head.querySelector("script")!.dispatchEvent(new Event("error"));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
