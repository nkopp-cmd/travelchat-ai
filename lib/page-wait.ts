/**
 * Slow network: after a tap on a link to another page the old page fades (globals.css, html[data-wait])
 * until the new one is there. There is no loading.tsx on purpose: React keeps a finished page back until
 * 300 ms after a loading file shows, so our fast pages opened later than they were ready.
 * The skeletons stay for the first load (components/layout/first-load.tsx).
 */
export function watchPageWait(win: Window = window): void {
  const root = win.document.documentElement;
  win.document.addEventListener("click", (event) => {
    const link = (event.target as Element).closest?.<HTMLAnchorElement>('a[href^="/"]:not([target],[download],[href^="/api/"])');
    const from = win.location.pathname;
    if (!link || event.button || event.ctrlKey || event.metaKey || event.shiftKey || link.pathname === from) return;
    root.dataset.wait = "";
    const end = Date.now() + 6000;
    const check = () => {
      if (win.location.pathname !== from || Date.now() > end) delete root.dataset.wait;
      else win.setTimeout(check, 50);
    };
    check();
  });
}
