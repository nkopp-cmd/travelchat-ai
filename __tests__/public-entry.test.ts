// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { startEntry } from "../scripts/public-entry";
import { REFERRAL_BEACON_SCRIPT } from "../lib/referral-point";
import { signUpGateHref } from "../lib/auth/gate-href";

vi.mock("../lib/auth/session-store", () => ({
  subscribeSession: () => () => {},
  getSessionSnapshot: () => ({ data: null }),
}));

const files = ["/_next/static/chunks/flight.js", "/_next/static/chunks/react.js"];
const scripts = () => [...document.head.querySelectorAll("script")].map(s => s.getAttribute("src"));
const ready = () => window.dispatchEvent(new Event("localley:entry-ready"));

afterEach(() => {
  ready();
  window.history.replaceState(null, "", "/");
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("static entry documents", () => {
  it.each(["/help/singapore/pay", "/help", "/blog/seoul-street-food"])(
    "keeps query attribution and native forms without starting Next on %s", path => {
      window.history.replaceState(null, "", path + "?utm_source=guide&lang=en");
      document.body.innerHTML = `<header data-app-chrome><a href="${signUpGateHref(path)}">Join free</a></header>
        <form data-turnstile><button type="submit">Subscribe to newsletter</button></form>`;
      startEntry(files);
      const link = document.querySelector("a")!;
      expect(link.getAttribute("href")).toBe(signUpGateHref(path + location.search));
      document.querySelector("button")!.focus();
      expect(scripts()).toEqual([]);
      ready();
      expect(link.getAttribute("href")).toBe(signUpGateHref(path));
    });

  it.each([true, false])("restores home metadata before React (paint first: %s)", painted => {
    document.head.innerHTML = `<link data-entry-manifest href="/manifest.json">
      <link rel="icon" data-entry-icon="/favicon.ico?v=1" href="data:image/x-icon;base64,AA==">`;
    document.body.innerHTML = '<header data-app-chrome><button type="button">Menu</button></header>';
    startEntry(files);
    expect(document.querySelector('link[rel="manifest"]')).toBeNull();
    if (painted) {
      window.dispatchEvent(new Event("localley:entry-painted"));
      expect(document.querySelector('link[rel="manifest"]')).toBeTruthy();
      expect(scripts()).toEqual([]);
    }
    document.querySelector("button")!.click();
    window.dispatchEvent(new Event("localley:entry-painted"));
    expect(document.querySelectorAll('link[rel="manifest"][href="/manifest.json"]')).toHaveLength(1);
    expect(document.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/favicon.ico?v=1");
    expect(document.querySelector("[data-entry-manifest],[data-entry-icon]")).toBeNull();
    expect(scripts()).toEqual(files);
  });

  it("exposes the native navigation when a chunk fails on the first tap", () => {
    document.head.innerHTML = '<style id="entry-menu-fallback"></style>';
    const fallback = document.querySelector("style")!;
    fallback.disabled = true;
    document.body.innerHTML = '<header data-app-chrome><button type="button">Menu</button></header>';
    startEntry(files);
    document.querySelector("button")!.click();
    expect(fallback.disabled).toBe(true);
    document.head.querySelector("script")!.dispatchEvent(new Event("error"));
    expect(fallback.disabled).toBe(false);
  });

  it("queues the city Map tap until the explorer enables the filters", async () => {
    window.history.replaceState(null, "", "/spots/city/seoul");
    document.body.innerHTML = '<main><button type="button" class="spot-nav-action" disabled>Map</button>'
      + '<fieldset aria-label="Spot filters" disabled></fieldset></main>';
    const script = document.createElement("script");
    script.dataset.chunks = files.join(" ");
    const current = vi.spyOn(document, "currentScript", "get").mockReturnValue(script);
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class { observe = vi.fn(); disconnect = disconnect; });
    try {
      await import("../scripts/city-entry");
      const map = document.querySelector("button")!;
      const showMap = vi.fn();
      map.addEventListener("click", showMap);
      expect(scripts()).toEqual([]);
      map.click();
      window.dispatchEvent(new Event("scroll"));
      expect(scripts()).toEqual(files);
      expect(showMap).not.toHaveBeenCalled();
      document.querySelector("fieldset")!.disabled = false;
      await Promise.resolve();
      expect(showMap).toHaveBeenCalledOnce();
      expect(disconnect).toHaveBeenCalledOnce();
    } finally {
      current.mockRestore();
    }
  });

  it("downloads once in order and replays a cold menu activation only once", () => {
    document.body.innerHTML = '<header data-app-chrome><button type="button">Menu</button></header>';
    const menu = document.querySelector("button")!;
    const open = vi.fn();
    menu.addEventListener("click", open);
    startEntry(files);
    expect(scripts()).toEqual([]);
    menu.focus();
    menu.click();
    expect(open).not.toHaveBeenCalled();
    expect(scripts()).toEqual(files);
    ready();
    ready();
    expect(open).toHaveBeenCalledOnce();
    menu.click();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("hands text entered during a slow download to the planner", () => {
    document.body.innerHTML = '<main><input id="landing-search"></main>';
    const setQuery = vi.fn();
    startEntry(files);
    const input = document.querySelector("input")!;
    input.value = "Tokyo cafe";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.value = "";
    window.dispatchEvent(new CustomEvent("localley:entry-ready", { detail: setQuery }));
    expect(setQuery).toHaveBeenCalledExactlyOnceWith("Tokyo cafe");
  });

  it("counts an attributed landing once per tab without React", () => {
    const sendBeacon = vi.fn();
    vi.stubGlobal("navigator", { sendBeacon });
    window.history.replaceState(null, "", "/?utm_source=guide");
    sessionStorage.removeItem("ll_ref");
    const count = new Function(REFERRAL_BEACON_SCRIPT);
    count();
    count();
    expect(sendBeacon).toHaveBeenCalledExactlyOnceWith("/api/events/referral", expect.stringContaining('"s":"guide"'));
    sessionStorage.removeItem("ll_ref");
  });
});
