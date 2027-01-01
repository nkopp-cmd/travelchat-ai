import { startEntry } from "./public-entry";

// Before hydration the desktop navigation already contains the page links and
// icons. Use them in a modal with native focus trapping and Escape handling.
function openMenu(trigger: HTMLButtonElement, pages: HTMLElement) {
  const drawer = document.createElement("dialog");
  drawer.setAttribute("aria-label", "Explore Localley");
  drawer.className = "bg-overlay text-foreground shadow-overlay";
  drawer.style.cssText = "margin:0;width:min(86vw,340px);height:100dvh;max-height:none;padding:0;overscroll-behavior:contain";
  drawer.innerHTML = `<style>dialog[open][aria-label="Explore Localley"]::backdrop{background:#0008}html:has(dialog[open]){overflow:hidden}</style>
    <nav aria-label="More places and tools" class="flex min-h-dvh flex-col gap-7 px-5 pt-6 pb-6">
      <button type="button" aria-label="Close" class="absolute top-2 right-2 size-11 rounded-md text-xl">×</button>
      <div class="flex justify-center pr-12"></div>
      <div class="space-y-4"><p class="text-lg font-semibold">Where next?</p>
        <p class="text-sm text-muted-foreground">Find places worth a detour. Make room for the day around them.</p>
        <a class="flex min-h-11 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground" href="/itineraries/new">Start planning</a>
      </div>
      <div class="grid gap-2"></div>
      <p class="mt-auto text-sm text-muted-foreground">Your places, conversations and trips stay close.</p>
    </nav>`;
  const logo = trigger.closest("header")?.querySelector('a[href="/"]');
  if (logo) drawer.querySelector("div")!.append(logo.cloneNode(true));
  const links = drawer.querySelector(".grid")!;
  for (const link of pages.querySelectorAll("a")) links.append(link.cloneNode(true));
  // These two destinations only appear in NavbarDrawer.
  for (const [href, label, icon] of [["/templates", "Templates", "Sparkle"], ["/settings", "Settings", "GearSix"]]) {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = label;
    const glyph = pages.querySelector("svg")?.cloneNode(true) as SVGElement | undefined;
    const use = glyph?.querySelector("use");
    if (glyph && use) {
      use.setAttribute("href", use.getAttribute("href")!.replace(/#.*/, "#" + icon));
      link.prepend(glyph);
    }
    links.append(link);
  }
  for (const link of links.querySelectorAll("a")) {
    link.className = "flex min-h-12 items-center gap-3 rounded-xl px-3 py-3 text-muted-foreground hover:bg-raised hover:text-foreground";
    link.querySelector("svg")?.setAttribute("class", "size-5");
  }
  drawer.addEventListener("click", event => {
    if (event.target === drawer || (event.target instanceof Element && event.target.closest("button,a"))) drawer.close();
  });
  drawer.addEventListener("close", () => {
    trigger.setAttribute("aria-expanded", "false");
    drawer.remove();
    trigger.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(drawer);
  trigger.setAttribute("aria-expanded", "true");
  drawer.showModal();
}

// A bare city hub has no pending client edits. Navigate to the same explicit
// view as SpotsExplorer. The destination remembers it when the page loads.
function openMap(map: HTMLButtonElement) {
  const url = new URL(location.href);
  url.searchParams.set("view", "map");
  url.hash = "";
  map.setAttribute("aria-busy", "true");
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  status.className = "fixed right-4 z-50 rounded-xl bg-overlay px-4 py-2 text-sm text-foreground shadow-overlay";
  status.style.bottom = "calc(var(--ll-nav-clearance) + 1rem)";
  status.textContent = "Opening map…";
  document.body.append(status);
  const reset = () => {
    status.remove();
    map.removeAttribute("aria-busy");
  };
  window.addEventListener("pagehide", reset, { once: true });
  window.setTimeout(reset, 5000);
  location.assign(url.href);
}

const scripts = (document.currentScript as HTMLScriptElement).dataset.chunks!.split(" ");
const nativeButtons = new Set<HTMLButtonElement>();
const { hydrate, signal } = startEntry(scripts, nativeButtons);
const filters = document.querySelector<HTMLFieldSetElement>('fieldset[aria-label="Spot filters"]');
if (!filters || !filters.disabled || !window.IntersectionObserver) {
  hydrate();
  window.dispatchEvent(new Event("localley:entry-ready"));
} else {
  const bind = (button: HTMLButtonElement, action: () => void) => {
    nativeButtons.add(button);
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (!button.hasAttribute("aria-busy")) action();
    }, { signal });
  };
  const menu = document.querySelector<HTMLButtonElement>('header[data-app-chrome] button[aria-haspopup="dialog"]');
  const pages = document.querySelector<HTMLElement>('header[data-app-chrome] nav[aria-label="Main pages"]');
  if (menu && pages && typeof HTMLDialogElement !== "undefined" && typeof HTMLDialogElement.prototype.showModal === "function") {
    bind(menu, () => openMenu(menu, pages));
  }
  const map = document.querySelector<HTMLButtonElement>("button.spot-nav-action");
  if (map) {
    map.disabled = false;
    bind(map, () => openMap(map));
  }
  // Keep the requested chip distinct from the applied filter while the
  // router is pending. The app still handles the click and the navigation.
  const quick = filters.querySelector('[aria-label="Quick filters"]');
  const results = document.querySelector("#spot-results");
  let clearPending: (() => void) | undefined;
  if (quick && results) quick.addEventListener("click", event => {
    const chip = event.target instanceof Element && event.target.closest("button");
    if (!chip || filters.disabled) return;
    clearPending?.();
    chip.setAttribute("aria-busy", "true");
    const clear = () => {
      chip.removeAttribute("aria-busy");
      observer.disconnect();
      clearTimeout(timeout);
      clearPending = undefined;
    };
    clearPending = clear;
    const observer = new MutationObserver(() => {
      if (!results.querySelector(".animate-spin")) clear();
    });
    observer.observe(results, { childList: true, subtree: true, characterData: true });
    const timeout = setTimeout(clear, 5000);
  });

  // SpotsExplorer enables its fieldset when the React handlers are installed.
  const ready = new MutationObserver(() => {
    if (!filters.disabled) window.dispatchEvent(new Event("localley:entry-ready"));
  });
  ready.observe(filters, { attributes: true, attributeFilter: ["disabled"] });

  // Let a swipe scroll. Start the already downloaded app ahead of the first
  // interactive section, or immediately for keyboard and remembered views.
  const near = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) hydrate();
  }, { rootMargin: "300px" });
  const carousel = document.querySelector('[aria-roledescription="carousel"]');
  if (carousel) near.observe(carousel);
  near.observe(filters);
  signal.addEventListener("abort", () => { ready.disconnect(); near.disconnect(); });
  window.addEventListener("keydown", hydrate, { signal, once: true });
  try {
    const view = localStorage.getItem("localley:spots-view");
    if (view === "list" || view === "map") hydrate();
  } catch { /* No remembered view. */ }
  window.dispatchEvent(new Event("localley:entry-painted"));
}
