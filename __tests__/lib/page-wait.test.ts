// @vitest-environment jsdom
import { readdirSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { watchPageWait } from "@/lib/page-wait";

const waiting = () => "wait" in document.documentElement.dataset;
function tap(html: string, keys: MouseEventInit = {}) {
  document.body.innerHTML = html;
  document.querySelector("a")!.addEventListener("click", (event) => event.preventDefault());
  document.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...keys }));
}
beforeAll(() => watchPageWait());
beforeEach(() => { vi.useFakeTimers(); history.replaceState(null, "", "/old"); });
afterEach(() => { vi.advanceTimersByTime(7000); vi.useRealTimers(); });

test("app has no loading file: it holds every finished page back until 300 ms after it", () => {
  const files = readdirSync("app", { recursive: true }) as string[];
  expect(files.filter((name) => /(^|\/)loading\.tsx$/.test(name))).toEqual([]);
});

test("a tap on another page marks the wait, and the new page ends it", () => {
  tap('<a href="/new"><b>New</b></a>');
  expect(waiting()).toBe(true);
  history.pushState(null, "", "/new");
  vi.advanceTimersByTime(60);
  expect(waiting()).toBe(false);
});

test("the mark ends by itself when no page comes", () => {
  tap('<a href="/new">New</a>');
  vi.advanceTimersByTime(6100);
  expect(waiting()).toBe(false);
});

test.each([
  ['<a href="/old?tab=2">Same page</a>', {}],
  ['<a href="/new" target="_blank">New tab</a>', {}],
  ['<a href="/file" download>File</a>', {}],
  ['<a href="/api/export">Export</a>', {}],
  ['<a href="https://other.test/new">Other site</a>', {}],
  ['<a href="/new">New</a>', { metaKey: true }],
])("no mark for %s %o", (html, keys) => {
  tap(html, keys);
  expect(waiting()).toBe(false);
});
