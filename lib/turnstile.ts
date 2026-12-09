// Push N3 (Nils 2026-12-10 solve-don't-ask): Cloudflare Turnstile for the newsletter form and spot-chat posts.
// Widget "localley-forms" (domains localley.io, www.localley.io). The site key is public; the secret is the Worker
// secret TURNSTILE_SECRET_KEY. Without the secret (local dev, preview) the check is off and both forms work as before.
// Rollback: `wrangler secret delete TURNSTILE_SECRET_KEY --env production` turns the check off at once.
export const TURNSTILE_SITE_KEY = "0x4AAAAAAGoF1YDjTZm_QUT4";
export const TURNSTILE_HOSTS: readonly string[] = ["localley.io", "www.localley.io"];
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileVerdict = "off" | "ok" | "missing" | "failed";

export function turnstileEnabled(env: Record<string, string | undefined> = process.env): boolean {
    return !!env.TURNSTILE_SECRET_KEY;
}

/** Verifies one token server-side (action + hostname bound). Never throws; a siteverify outage fails closed. */
export async function verifyTurnstile(
    token: unknown,
    { action, ip, env = process.env, fetcher = fetch }: {
        action: string; ip?: string | null; env?: Record<string, string | undefined>; fetcher?: typeof fetch;
    },
): Promise<TurnstileVerdict> {
    const secret = env.TURNSTILE_SECRET_KEY;
    if (!secret) return "off";
    if (typeof token !== "string" || !token || token.length > 2048) return "missing";
    try {
        const body = new URLSearchParams({ secret, response: token });
        if (ip) body.set("remoteip", ip);
        const response = await fetcher(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(5000) });
        const data = await response.json() as { success?: boolean; action?: string; hostname?: string };
        return data.success === true && data.action === action && TURNSTILE_HOSTS.includes(data.hostname ?? "")
            ? "ok" : "failed";
    } catch {
        return "failed";
    }
}

export const clientIp = (headers: Headers) => headers.get("cf-connecting-ip");

// Loads api.js only when a visitor first focuses (or presses inside) a form with a widget, so pages without a form
// interaction pay 0 KB. A submit before the token exists waits up to 15 s for it, then sends anyway (the server then
// answers with the retry page, the email kept by the browser). Idempotent: several forms on one page share window.__ts.
export const TURNSTILE_LOADER = `(()=>{const load=()=>{if(window.__ts)return;window.__ts=1;const s=document.createElement("script");s.src="https://challenges.cloudflare.com/turnstile/v0/api.js";s.async=true;document.head.append(s)};document.querySelectorAll("form[data-turnstile]").forEach(f=>{if(f.dataset.tsGuard)return;f.dataset.tsGuard="1";f.addEventListener("focusin",load,{once:true});f.addEventListener("pointerdown",load,{once:true});f.addEventListener("submit",e=>{const ok=()=>{const t=f.querySelector('[name="cf-turnstile-response"]');return t&&t.value};if(ok()||f.dataset.tsWait)return;e.preventDefault();f.dataset.tsWait="1";load();const b=f.querySelector("button[type=submit]");if(b)b.disabled=true;const n=Date.now(),w=setInterval(()=>{if(ok()||Date.now()-n>15000){clearInterval(w);f.submit()}},200)})})})()`;
