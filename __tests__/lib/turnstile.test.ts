// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { TURNSTILE_LOADER, TURNSTILE_SITE_KEY, clientIp, turnstileEnabled, verifyTurnstile } from "@/lib/turnstile";

const ON = { TURNSTILE_SECRET_KEY: "s3cret" };
const reply = (data: unknown) => vi.fn(async () => new Response(JSON.stringify(data))) as unknown as typeof fetch;
const good = { success: true, action: "newsletter-signup", hostname: "www.localley.io" };

describe("verifyTurnstile", () => {
    it("is off without the secret and never calls siteverify", async () => {
        const fetcher = reply(good);
        expect(turnstileEnabled({})).toBe(false);
        expect(await verifyTurnstile("tok", { action: "newsletter-signup", env: {}, fetcher })).toBe("off");
        expect(fetcher).not.toHaveBeenCalled();
    });

    it("needs a token when on", async () => {
        const fetcher = reply(good);
        for (const token of [null, undefined, "", 5, "x".repeat(2049)]) {
            expect(await verifyTurnstile(token, { action: "newsletter-signup", env: ON, fetcher })).toBe("missing");
        }
        expect(fetcher).not.toHaveBeenCalled();
    });

    it("accepts a token only for the same action and our hostnames", async () => {
        const fetcher = reply(good);
        expect(await verifyTurnstile("tok", { action: "newsletter-signup", ip: "1.2.3.4", env: ON, fetcher })).toBe("ok");
        const [url, init] = (fetcher as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
        expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
        const body = init.body as URLSearchParams;
        expect([body.get("secret"), body.get("response"), body.get("remoteip")]).toEqual(["s3cret", "tok", "1.2.3.4"]);
        expect(await verifyTurnstile("tok", { action: "spot-chat", env: ON, fetcher })).toBe("failed");
        expect(await verifyTurnstile("tok", { action: "newsletter-signup", env: ON, fetcher: reply({ ...good, hostname: "evil.example" }) })).toBe("failed");
        expect(await verifyTurnstile("tok", { action: "newsletter-signup", env: ON, fetcher: reply({ ...good, success: false }) })).toBe("failed");
    });

    it("fails closed when siteverify is down or answers junk", async () => {
        const down = vi.fn(async () => { throw new Error("net"); }) as unknown as typeof fetch;
        expect(await verifyTurnstile("tok", { action: "a", env: ON, fetcher: down })).toBe("failed");
        const junk = vi.fn(async () => new Response("<html>")) as unknown as typeof fetch;
        expect(await verifyTurnstile("tok", { action: "a", env: ON, fetcher: junk })).toBe("failed");
    });

    it("reads the client ip and ships a lazy loader", () => {
        expect(clientIp(new Headers({ "cf-connecting-ip": "9.9.9.9" }))).toBe("9.9.9.9");
        expect(clientIp(new Headers())).toBeNull();
        expect(TURNSTILE_SITE_KEY).toMatch(/^0x4AAAA/);
        expect(TURNSTILE_LOADER).toContain('addEventListener("focusin"');
        expect(TURNSTILE_LOADER).not.toMatch(/^<script/);
    });
});
