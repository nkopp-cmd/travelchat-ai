// Shared by prerendered entries and public city hubs. Native links, referral
// counting and newsletter submission work independently of the app runtime.
import { signInGateHref, signUpGateHref } from "../lib/auth/gate-href";
import { getSessionSnapshot, subscribeSession } from "../lib/auth/session-store";
import { observeHeroCard } from "../lib/landing/observe-hero-card";

export function startEntry(scripts: string[], nativeButtons?: Set<HTMLButtonElement>) {
  const life = new AbortController();
  const { signal } = life;
  const header = document.querySelector<HTMLElement>("header[data-app-chrome]");
  const search = document.querySelector<HTMLInputElement>("#landing-search");
  const stopCard = search ? observeHeroCard() : undefined;
  let started = false;
  const pending: HTMLElement[] = [];

  function enableManifest() {
    const link = document.head.querySelector<HTMLLinkElement>("link[data-entry-manifest]");
    if (link) {
      link.removeAttribute("data-entry-manifest");
      link.rel = "manifest";
    }
  }

  function hydrate() {
    if (started) return;
    started = true;
    // Scrolling into the planner can start React even before the paint event.
    enableManifest();
    const icon = document.head.querySelector<HTMLLinkElement>("link[data-entry-icon]");
    if (icon) {
      icon.href = icon.dataset.entryIcon!;
      icon.removeAttribute("data-entry-icon");
    }
    // Put the original icon references back before React reconciles the DOM.
    const icons = document.querySelector<SVGElement>("svg[data-entry-icons]");
    if (icons) {
      for (const use of document.querySelectorAll('use[href^="#"]')) {
        const ref = use.getAttribute("href")!;
        if (icons.contains(document.getElementById(ref.slice(1)))) {
          use.setAttribute("href", icons.dataset.entryIcons + ref);
        }
      }
      icons.remove();
    }
    // Ordered dynamic scripts fetch in parallel. The Flight payload must
    // execute first, even if a cached Next chunk finishes downloading first.
    const fallback = document.querySelector<HTMLStyleElement>("#entry-menu-fallback");
    for (const src of scripts) {
      const script = document.createElement("script");
      script.async = false;
      script.src = src;
      if (fallback) script.onerror = () => { fallback.disabled = false; };
      document.head.appendChild(script);
    }
  }

  // Start ahead of the planner and the weather cards, including deep scrolls.
  if (search && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) hydrate();
    }, { rootMargin: "500px" });
    observer.observe(search);
    const picks = document.querySelector(".ll-picks");
    if (picks) observer.observe(picks);
    signal.addEventListener("abort", () => observer.disconnect());
  } else if (search) {
    hydrate();
  }

  // Preserve the very first tap or keyboard activation while Next downloads.
  // Leave native links, details and the newsletter form alone.
  const button = (e: Event) => {
    const target = e.target instanceof Element
      ? e.target.closest<HTMLButtonElement>('header[data-app-chrome] button[type="button"],main button[type="button"]') : null;
    return target && !nativeButtons?.has(target) ? target : null;
  };
  for (const type of ["focusin", "pointerover", "pointerdown"]) {
    document.addEventListener(type, e => {
      if (button(e) || e.target === search) hydrate();
    }, { signal });
  }
  document.addEventListener("click", e => {
    const target = button(e);
    if (!target) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    pending.push(target);
    hydrate();
  }, { capture: true, signal });
  // Keep the text outside React until the controlled input has mounted.
  let typed = search?.value;
  search?.addEventListener("input", () => { typed = search.value; }, { signal });
  search?.form?.addEventListener("submit", e => {
    e.preventDefault();
    e.stopImmediatePropagation();
    // A cold submit can precede React's first state update. Match LandingSearch
    // directly for text, and let the planner resolve its filters for empty input.
    const query = search.value.trim();
    if (query) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- This static document has no router until hydration.
      location.assign(`/spots?search=${encodeURIComponent(query)}`);
      return;
    }
    if (search.form) pending.push(search.form);
    hydrate();
  }, { capture: true, signal });

  // Match the non-landing header while it is plain HTML. Restore the prerendered
  // attributes before React takes over.
  const restore: (() => void)[] = [];
  if (header && location.pathname !== "/") {
    // City HTML can still be streaming. Avoid forcing layout just to read the initial offset.
    let last = nativeButtons ? 0 : scrollY;
    const move = () => {
      if (scrollY >= 20 && Math.abs(scrollY - last) < 20) return;
      const hide = scrollY >= 20 && scrollY > last;
      for (const name of ["-translate-y-full", "focus-within:translate-y-0", "md:translate-y-0"]) {
        header.classList.toggle(name, hide);
      }
      last = scrollY;
    };
    addEventListener("scroll", move, { passive: true, signal });
    const original = header.className;
    restore.push(() => { header.className = original; });
    if (location.search) {
      const path = location.pathname + location.search;
      for (const link of header.querySelectorAll<HTMLAnchorElement>('a[href^="/sign-up?"],a[href^="/sign-in?"]')) {
        const href = link.getAttribute("href")!;
        link.href = href.startsWith("/sign-up?") ? signUpGateHref(path) : signInGateHref(path);
        restore.push(() => link.setAttribute("href", href));
      }
    }
  }

  // A member needs the normal account UI even if they never touch a control.
  // Use the existing read-only check, including its tab visibility refresh.
  let unsubscribe: (() => void) | undefined;
  addEventListener("localley:entry-painted", () => {
    if (started) return;
    enableManifest();
    unsubscribe = subscribeSession(() => {
      if (getSessionSnapshot().data?.user) hydrate();
    });
  }, { once: true, signal });
  try {
    if (localStorage.getItem("localley:account-hint") === "1") hydrate();
  } catch { /* Storage is optional. */ }
  if ("serviceWorker" in navigator) {
    void navigator.serviceWorker.getRegistration("/").then(registration => {
      if (registration) hydrate();
    }).catch(() => {});
  }

  addEventListener("localley:entry-ready", event => {
    life.abort();
    unsubscribe?.();
    stopCard?.();
    for (const reset of restore) reset();
    if (typed && event instanceof CustomEvent) event.detail?.(typed);
    for (const target of pending) {
      if (target instanceof HTMLFormElement) target.requestSubmit();
      else target.click();
    }
  }, { once: true });
  return { hydrate, signal };
}
