"use client";
// Push N3: explicit Turnstile widget for client-side forms (spot chat). api.js loads on the first focus of the form,
// never at page load. A post waits up to 10 s for a token; after each post the widget is reset (tokens are single use).
import { TURNSTILE_HOSTS, TURNSTILE_SITE_KEY } from "@/lib/turnstile";

type TurnstileApi = {
    render: (el: HTMLElement, options: Record<string, unknown>) => string;
    getResponse: (id: string) => string | undefined;
    reset: (id: string) => void;
};
type TurnstileWindow = Window & { turnstile?: TurnstileApi; __ts?: number };

let ready: Promise<TurnstileApi | null> | null = null;

function loadApi(): Promise<TurnstileApi | null> {
    const w = window as TurnstileWindow;
    if (w.turnstile) return Promise.resolve(w.turnstile);
    ready ??= new Promise((resolve) => {
        const started = Date.now();
        if (!w.__ts) {
            w.__ts = 1;
            const s = document.createElement("script");
            s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
            s.async = true;
            document.head.append(s);
        }
        const poll = setInterval(() => {
            if (w.turnstile || Date.now() - started > 15000) { clearInterval(poll); resolve(w.turnstile ?? null); }
        }, 100);
    });
    return ready;
}

export function createTurnstileField(action: string) {
    let widget: string | null = null;
    let api: TurnstileApi | null = null;
    return {
        /** Call on first focus; renders the widget into `el` once. */
        async start(el: HTMLElement | null) {
            // The widget only accepts our production hosts; local dev and previews post without a token (server check off).
            if (!el || widget || !TURNSTILE_HOSTS.includes(window.location.hostname)) return;
            api = await loadApi();
            if (api && !widget) widget = api.render(el, { sitekey: TURNSTILE_SITE_KEY, action, appearance: "interaction-only", size: "flexible" });
        },
        /** Token for one post ("" when Turnstile is unavailable; the server then answers 403 only if it enforces). */
        async token(el: HTMLElement | null): Promise<string> {
            if (!TURNSTILE_HOSTS.includes(window.location.hostname)) return "";
            await this.start(el);
            const started = Date.now();
            while (api && widget && !api.getResponse(widget) && Date.now() - started < 10000) {
                await new Promise((r) => setTimeout(r, 200));
            }
            return api && widget ? api.getResponse(widget) ?? "" : "";
        },
        reset() { if (api && widget) api.reset(widget); },
    };
}
