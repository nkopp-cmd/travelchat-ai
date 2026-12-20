// Nils 2026-12-20 ("make im not a robot check before someone opens the spots page"): the spot gallery costs one
// billed Places Details call per request, and a residential-proxy scraper fleet (one Chrome build, many countries)
// was spending it. The gallery now needs a short-lived "human pass" cookie that a visitor gets after one Turnstile
// check (invisible for most people; a click on "I am not a robot" only when Cloudflare is unsure). The page HTML
// stays public and cached. No new secret: the HMAC key is derived from TURNSTILE_SECRET_KEY with a context label.
// Without the secret (local dev, preview, tests) the pass is not required.
import { turnstileEnabled } from "@/lib/turnstile";

export const HUMAN_COOKIE = "ll_human";
export const HUMAN_PASS_SECONDS = 7 * 86_400;
const CONTEXT = "localley-human-pass-v1";

const encoder = new TextEncoder();

async function sign(message: string, secret: string): Promise<string> {
    const key = await crypto.subtle.importKey("raw", encoder.encode(`${CONTEXT}:${secret}`),
        { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
    return Array.from(mac, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The pass is bound to the browser's user agent, so one solved check cannot be shared across a fleet of builds. */
export async function issueHumanPass(userAgent: string, { now = Date.now(), env = process.env as Record<string, string | undefined> } = {}): Promise<string | null> {
    const secret = env.TURNSTILE_SECRET_KEY;
    if (!secret) return null;
    const expires = Math.floor(now / 1000) + HUMAN_PASS_SECONDS;
    return `${expires}.${await sign(`${expires}|${userAgent}`, secret)}`;
}

function timingSafeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

export async function validHumanPass(value: string | undefined | null, userAgent: string,
    { now = Date.now(), env = process.env as Record<string, string | undefined> } = {}): Promise<boolean> {
    const secret = env.TURNSTILE_SECRET_KEY;
    if (!secret || !value) return false;
    const match = /^(\d{10})\.([0-9a-f]{64})$/.exec(value);
    if (!match) return false;
    const expires = Number(match[1]);
    const seconds = Math.floor(now / 1000);
    if (expires <= seconds || expires > seconds + HUMAN_PASS_SECONDS) return false;
    return timingSafeEqual(match[2], await sign(`${expires}|${userAgent}`, secret));
}

/** True when the request may spend a billed Places call: the check is off, or the request carries a valid pass. */
export async function hasHumanPass(headers: Headers, cookieValue: string | undefined, env: Record<string, string | undefined> = process.env): Promise<boolean> {
    if (!turnstileEnabled(env)) return true;
    return validHumanPass(cookieValue, headers.get("user-agent") ?? "", { env });
}
