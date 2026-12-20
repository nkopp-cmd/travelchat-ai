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

let humanCheck: Promise<boolean> | null = null;

/**
 * Spot gallery human check (lib/human-pass): one Turnstile run per page session, shared by every photo request.
 * Most visitors never see it (interaction-only); when Cloudflare is unsure, an "I am not a robot" box appears at the
 * bottom of the screen. The token goes to POST /api/human, which sets the human-pass cookie. Resolves false when the
 * check cannot run or fails; the next photo request may try again.
 */
export function passHumanCheck(): Promise<boolean> {
    if (typeof window === "undefined" || !TURNSTILE_HOSTS.includes(window.location.hostname)) return Promise.resolve(false);
    humanCheck ??= runHumanCheck().then((ok) => {
        if (!ok) humanCheck = null;
        return ok;
    });
    return humanCheck;
}

async function runHumanCheck(): Promise<boolean> {
    const api = await loadApi();
    if (!api) return false;
    const box = document.createElement("div");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Quick check before photos load");
    box.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483000;max-width:calc(100vw - 32px)";
    document.body.append(box);
    try {
        const token = await new Promise<string>((resolve) => {
            const timer = setTimeout(() => resolve(""), 120_000);
            const done = (value: string) => { clearTimeout(timer); resolve(value); };
            api.render(box, {
                sitekey: TURNSTILE_SITE_KEY, action: "photos", appearance: "interaction-only",
                callback: (value: string) => done(value),
                "error-callback": () => done(""),
                "timeout-callback": () => done(""),
            });
        });
        if (!token) return false;
        const response = await fetch("/api/human", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
        });
        return response.ok;
    } catch {
        return false;
    } finally {
        box.remove();
    }
}
