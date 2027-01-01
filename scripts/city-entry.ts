import { startEntry } from "./public-entry";

// The menu and floating Map button can receive a first tap before the visitor
// reaches the list. Use the same click queue as the home page.
const scripts = (document.currentScript as HTMLScriptElement).dataset.chunks!.split(" ");
// Avoid a synchronous layout read while the browser is still inserting streamed cards.
const { hydrate, signal } = startEntry(scripts, 0);
const filters = document.querySelector<HTMLFieldSetElement>('fieldset[aria-label="Spot filters"]');
if (!filters || !filters.disabled || !window.IntersectionObserver) {
  hydrate();
  window.dispatchEvent(new Event("localley:entry-ready"));
} else {
  const map = document.querySelector<HTMLButtonElement>("button.spot-nav-action");
  if (map) map.disabled = false;
  // SpotsExplorer enables its fieldset when the React handlers are installed.
  const ready = new MutationObserver(() => {
    if (!filters.disabled) window.dispatchEvent(new Event("localley:entry-ready"));
  });
  ready.observe(filters, { attributes: true, attributeFilter: ["disabled"] });

  const near = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) hydrate();
  }, { rootMargin: "300px" });
  near.observe(document.querySelector('[aria-roledescription="carousel"]') ?? filters);
  signal.addEventListener("abort", () => { ready.disconnect(); near.disconnect(); });
  for (const type of ["scroll", "keydown", "wheel", "touchstart"]) {
    window.addEventListener(type, hydrate, { signal, once: true, passive: true });
  }
  try {
    const view = localStorage.getItem("localley:spots-view");
    if (view === "list" || view === "map") hydrate();
  } catch { /* No remembered view. */ }
  window.dispatchEvent(new Event("localley:entry-painted"));
}
