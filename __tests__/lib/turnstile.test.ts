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

describe("human pass (spot gallery)", async () => {
    const { HUMAN_COOKIE, hasHumanPass, issueHumanPass, validHumanPass } = await import("@/lib/human-pass");
    const ua = "Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36";
    const now = Date.UTC(2026, 11, 20);

    it("is not required while Turnstile is off", async () => {
        expect(await issueHumanPass(ua, { env: {} })).toBeNull();
        expect(await hasHumanPass(new Headers({ "user-agent": ua }), undefined, {})).toBe(true);
    });

    it("accepts its own pass for the same browser until it expires", async () => {
        const pass = (await issueHumanPass(ua, { now, env: ON }))!;
        expect(pass).toMatch(/^\d{10}\.[0-9a-f]{64}$/);
        expect(await validHumanPass(pass, ua, { now, env: ON })).toBe(true);
        expect(await validHumanPass(pass, ua, { now: now + 6 * 86_400_000, env: ON })).toBe(true);
        expect(await validHumanPass(pass, ua, { now: now + 8 * 86_400_000, env: ON })).toBe(false);
    });

    it("rejects a pass for another browser, another secret, a forged expiry or garbage", async () => {
        const pass = (await issueHumanPass(ua, { now, env: ON }))!;
        expect(await validHumanPass(pass, ua.replace("150", "156"), { now, env: ON })).toBe(false);
        expect(await validHumanPass(pass, ua, { now, env: { TURNSTILE_SECRET_KEY: "other" } })).toBe(false);
        const [expires, mac] = pass.split(".");
        expect(await validHumanPass(`${Number(expires) + 60}.${mac}`, ua, { now, env: ON })).toBe(false);
        expect(await validHumanPass("x", ua, { now, env: ON })).toBe(false);
        expect(await validHumanPass(undefined, ua, { now, env: ON })).toBe(false);
        expect(await hasHumanPass(new Headers({ "user-agent": ua }), undefined, ON)).toBe(false);
        expect(HUMAN_COOKIE).toBe("ll_human");
    });
});

describe("POST /api/human", async () => {
    const { POST } = await import("@/app/api/human/route");
    const { NextRequest } = await import("next/server");
    const post = (body: unknown) => POST(new NextRequest("https://www.localley.io/api/human", {
        method: "POST", body: JSON.stringify(body), headers: { "user-agent": "Mozilla/5.0 Chrome/150.0.0.0" },
    }));

    it("sets an HttpOnly pass cookie after a valid photos token", async () => {
        vi.stubEnv("TURNSTILE_SECRET_KEY", "s3cret");
        vi.stubGlobal("fetch", reply({ success: true, action: "photos", hostname: "www.localley.io" }));
        const response = await post({ token: "tok" });
        expect(response.status).toBe(200);
        const cookie = response.headers.get("set-cookie") ?? "";
        expect(cookie).toMatch(/^ll_human=\d{10}\.[0-9a-f]{64}/);
        expect(cookie).toMatch(/HttpOnly/i);
        expect(cookie).toMatch(/Secure/i);
        vi.unstubAllEnvs(); vi.unstubAllGlobals();
    });

    it("refuses a token for another action and a missing token", async () => {
        vi.stubEnv("TURNSTILE_SECRET_KEY", "s3cret");
        vi.stubGlobal("fetch", reply(good));
        expect((await post({ token: "tok" })).status).toBe(403);
        expect((await post({})).status).toBe(403);
        vi.unstubAllEnvs(); vi.unstubAllGlobals();
    });
});
