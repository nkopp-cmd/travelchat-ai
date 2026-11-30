import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import middleware from "@/middleware";

const SECRET = "test-secret-for-middleware-0123456789abcdef";

async function signedCookie(token: string, secret = SECRET) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token)));
  return encodeURIComponent(`${token}.${btoa(String.fromCharCode(...sig))}`);
}

function request(path: string, init: { method?: string; cookie?: string } = {}) {
  return new NextRequest(`https://www.localley.io${path}`, {
    method: init.method ?? "GET",
    headers: init.cookie ? { cookie: init.cookie } : {},
  });
}

beforeEach(() => { process.env.BETTER_AUTH_SECRET = SECRET; });
afterEach(() => { delete process.env.BETTER_AUTH_SECRET; });

describe("first-time visitor vs returning visitor (Push AF1)", () => {
  it.each(["/chat", "/itineraries", "/profile", "/settings?tab=plan"])("sends a first-time visitor on %s to /sign-up with the same continuation", async path => {
    const response = await middleware(request(path));
    expect(response.status).toBe(307);
    const destination = new URL(response.headers.get("location")!);
    expect(destination.origin).toBe("https://www.localley.io");
    expect(destination.pathname).toBe("/sign-up");
    expect(destination.searchParams.get("redirect_url")).toBe(path);
  });

  it.each(["ll_account=1", "theme=dark; ll_account=1", "__Secure-better-auth.session_data=old", "better-auth.dont_remember=x", "__Secure-better-auth.session_token=expired.sig"])("sends a returning browser (%s) to /sign-in", async cookie => {
    const response = await middleware(request("/chat", { cookie }));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/sign-in");
  });

  it("does not take a look-alike cookie name as a hint", async () => {
    for (const cookie of ["ll_account_x=1", "xll_account=1", "notbetter-auth.session_token=1"]) {
      const response = await middleware(request("/chat", { cookie }));
      expect(new URL(response.headers.get("location")!).pathname).toBe("/sign-up");
    }
  });

  it("sets the httpOnly hint once on a signed-in request, never on a signed-out one", async () => {
    const session = `__Secure-better-auth.session_token=${await signedCookie("tok")}`;
    const first = await middleware(request("/chat", { cookie: session }));
    expect(first.status).toBe(200);
    const set = first.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^ll_account=1;/);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Secure/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(set).toMatch(/Max-Age=31536000/);
    const again = await middleware(request("/chat", { cookie: `${session}; ll_account=1` }));
    expect(again.headers.get("set-cookie")).toBeNull();
    const out = await middleware(request("/chat"));
    expect(out.headers.get("set-cookie")).toBeNull();
    const pub = await middleware(request("/spots"));
    expect(pub.headers.get("set-cookie")).toBeNull();
  });

  it("keeps API 401 for signed-out requests (no redirect to any form)", async () => {
    const response = await middleware(request("/api/spots/save", { method: "POST" }));
    expect(response.status).toBe(401);
  });
});

describe("local sign-in continuation", () => {
  it.each(["/dashboard?tab=saved", "/settings", "/itineraries/trip-1", "/dashboard?redirect_url=https%3A%2F%2Fexample.invalid"])("keeps %s on the app origin", async path => {
    const response = await middleware(request(path, { cookie: "ll_account=1" }));
    expect(response.status).toBe(307);
    const destination = new URL(response.headers.get("location")!);
    expect(destination.origin).toBe("https://www.localley.io");
    expect(destination.pathname).toBe("/sign-in");
    expect(destination.searchParams.get("redirect_url")).toBe(path);
    expect(new URL(destination.searchParams.get("redirect_url")!, destination.origin).origin).toBe(destination.origin);
  });

  it.each(["/api/spots/save", "/api/spots/spot-1/reviews", "/trpc/private", "/api/v2/trips/preview"])("returns 401 for signed-out POST %s", async path => {
    const response = await middleware(request(path, { method: "POST" }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  it.each(["/itineraries/new", "/itineraries/new?city=Seoul&days=3&group=couple", "/spots", "/sign-in", "/sign-in/factor-one", "/api/spots/spot-1/reviews", "/api/auth/get-session", "/forgot-password", "/reset-password", "/itineraries/abc/stories"])("does not protect public GET %s", async path => {
    const response = await middleware(request(path));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("lets a correctly signed session cookie through", async () => {
    const cookie = `__Secure-better-auth.session_token=${await signedCookie("session-token-abc")}`;
    const response = await middleware(request("/dashboard", { cookie }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    const api = await middleware(request("/api/spots/save", { method: "POST", cookie }));
    expect(api.headers.get("x-middleware-next")).toBe("1");
  });

  it.each([
    ["forged signature", async () => `__Secure-better-auth.session_token=${await signedCookie("session-token-abc", "another-secret-0123456789abcdefghij")}`],
    ["unsigned token", async () => "__Secure-better-auth.session_token=session-token-abc"],
    ["garbage", async () => "better-auth.session_token=%E0%A4%A"],
  ])("rejects a %s", async (_label, make) => {
    const response = await middleware(request("/api/spots/save", { method: "POST", cookie: await make() }));
    expect(response.status).toBe(401);
  });

  it("fails closed without BETTER_AUTH_SECRET", async () => {
    const cookie = `__Secure-better-auth.session_token=${await signedCookie("session-token-abc")}`;
    delete process.env.BETTER_AUTH_SECRET;
    const response = await middleware(request("/dashboard", { cookie }));
    expect(response.status).toBe(307);
  });
});

describe("apex to www redirect", () => {
  it.each(["/", "/spots?city=seoul", "/api/cities", "/dashboard"])("sends localley.io%s to www with 301", async path => {
    const response = await middleware(new NextRequest(`https://localley.io${path}`));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`https://www.localley.io${path}`);
  });

  it.each(["https://www.localley.io/", "https://next.localley.io/spots", "https://localley.internal/api/cron/cleanup-stories"])("leaves %s alone", async url => {
    const response = await middleware(new NextRequest(url));
    expect(response.status).not.toBe(301);
  });
});


describe("city hub move (Push FF1)", () => {
  it.each([
    ["/spots?city=seoul", "https://www.localley.io/spots/city/seoul"],
    ["/spots/?city=tokyo", "https://www.localley.io/spots/city/tokyo"],
    ["/spots?city=seoul&view=map", "https://www.localley.io/spots/city/seoul?view=map"],
    ["/spots?page=2&city=bangkok&category=Food", "https://www.localley.io/spots/city/bangkok?page=2&category=Food"],
  ])("301s %s to the hub path", async (path, location) => {
    const response = await middleware(request(path));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(location);
  });

  it("also moves HEAD requests", async () => {
    expect((await middleware(request("/spots?city=seoul", { method: "HEAD" }))).status).toBe(301);
  });

  it.each(["/spots", "/spots?view=map", "/spots?city=atlantis", "/spots?city=Seoul", "/spots?city=seoul&city=tokyo", "/spots/city/seoul", "/spots/a-z/seoul?city=seoul"])("leaves %s alone", async path => {
    expect((await middleware(request(path))).status).not.toBe(301);
  });

  it("does not move a POST", async () => {
    expect((await middleware(request("/spots?city=seoul", { method: "POST" }))).status).not.toBe(301);
  });
});

describe("landing page method boundary", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])("refuses root %s before reading an action body", async method => {
    const req = new NextRequest("https://www.localley.io/?private=not-for-output", {
      method, headers: { "next-action": "unregistered-controlled-action", "content-type": "multipart/form-data; boundary=controlled" },
    });
    const readBody = vi.spyOn(req, "formData");
    const response = await middleware(req);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Method not allowed" });
    expect(response.headers.get("x-middleware-next")).toBeNull();
    expect(readBody).not.toHaveBeenCalled();
  });

  it.each(["GET", "HEAD"])("preserves public root %s with RSC query and headers", async method => {
    const response = await middleware(new NextRequest("https://www.localley.io/?_rsc=controlled", {
      method, headers: { RSC: "1", "x-http-method-override": "POST" },
    }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each(["/api/auth/sign-in/email", "/api/subscription/webhook", "/api/connect/webhook"])("preserves public POST handler %s", async path => {
    const response = await middleware(request(path, { method: "POST" }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("preserves the apex redirect before the root method boundary", async () => {
    const response = await middleware(new NextRequest("https://localley.io/?keep=1", { method: "POST" }));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://www.localley.io/?keep=1");
  });
});

describe("expired or used verify-email link (Push AH3)", () => {
  it.each([
    ["/pricing?checkout=pro-monthly&error=TOKEN_EXPIRED", "/pricing?checkout=pro-monthly"],
    ["/spots/abc?error=INVALID_TOKEN", "/spots/abc"],
    ["/?error=USER_NOT_FOUND", "/"],
  ])("sends %s to sign-in with the link notice and the page to return to", async (path, page) => {
    const response = await middleware(request(path));
    expect(response.status).toBe(307);
    const destination = new URL(response.headers.get("location")!);
    expect(destination.pathname).toBe("/sign-in");
    expect(destination.searchParams.get("error")).toBe("link");
    expect(destination.searchParams.get("redirect_url")).toBe(page);
  });

  it("leaves the default /dashboard target out of the redirect", async () => {
    const destination = new URL((await middleware(request("/dashboard?error=TOKEN_EXPIRED"))).headers.get("location")!);
    expect(destination.pathname).toBe("/sign-in");
    expect(destination.searchParams.has("redirect_url")).toBe(false);
  });

  it.each(["/pricing?error=something_else", "/sign-in?error=TOKEN_EXPIRED", "/api/cities?error=TOKEN_EXPIRED"])("does not touch %s", async path => {
    const response = await middleware(request(path));
    expect(response.headers.get("location") ?? "").not.toContain("error=link");
  });

  it.each([
    ["/verified?to=%2Fpricing%3Fcheckout%3Dpro-monthly&error=TOKEN_EXPIRED", "/pricing?checkout=pro-monthly"],
    ["/verified?to=%2F%2Fevil.example&error=INVALID_TOKEN", null],
    ["/verified?to=%2Fitineraries%2Fpreview%3Fcontinue%3Dsave&error=TOKEN_EXPIRED", "/itineraries/preview?continue=save"],
    ["/verified?to=%2Fspots%2Fabc%3Fcontinue%3Dsave-spot%253Aabc&error=TOKEN_EXPIRED", "/spots/abc?continue=save-spot%3Aabc"],
  ])("unwraps the verify-mail hop %s to the page behind it", async (path, page) => {
    const destination = new URL((await middleware(request(path))).headers.get("location")!);
    expect(destination.pathname).toBe("/sign-in");
    expect(destination.searchParams.get("error")).toBe("link");
    expect(destination.searchParams.get("redirect_url")).toBe(page);
  });

  it("lets a good link through the public /verified hop, which forwards to the safe page", async () => {
    const { GET } = await import("@/app/verified/route");
    const response = await middleware(request("/verified?to=%2Fpricing%3Fcheckout%3Dpro-monthly"));
    expect(response.headers.get("location")).toBeNull();
    const hop = GET(request("/verified?to=%2Fpricing%3Fcheckout%3Dpro-monthly"));
    expect(hop.status).toBe(307);
    expect(new URL(hop.headers.get("location")!).pathname + new URL(hop.headers.get("location")!).search).toBe("/pricing?checkout=pro-monthly");
    expect(new URL(GET(request("/verified?to=https%3A%2F%2Fevil.example")).headers.get("location")!).href).toBe(new URL("/dashboard", hop.headers.get("location")!).href);
  });

  it.each(["/itineraries/preview?continue=save", "/spots/abc?continue=save-spot%3Aabc"])("a good verify link returns to the resume page %s with its continue param (Push AZ3)", async page => {
    const { GET } = await import("@/app/verified/route");
    const path = `/verified?to=${encodeURIComponent(page)}`;
    expect((await middleware(request(path))).headers.get("location")).toBeNull();
    const location = new URL(GET(request(path)).headers.get("location")!);
    expect(location.pathname + location.search).toBe(page);
  });

  it("ignores POST requests", async () => {
    const response = await middleware(request("/pricing?error=TOKEN_EXPIRED", { method: "POST" }));
    expect(response.headers.get("location") ?? "").not.toContain("error=link");
  });
});

describe("verify mail URL wrap (Push AI1)", async () => {
  const { wrapVerifyMailURL } = await import("@/lib/auth/redirect");
  const mail = (cb?: string) => `https://www.localley.io/api/auth/verify-email?token=abc.def${cb === undefined ? "" : `&callbackURL=${encodeURIComponent(cb)}`}`;

  it("routes the sign-in callbackURL through /verified and keeps the token", () => {
    const u = new URL(wrapVerifyMailURL(mail("/pricing?checkout=pro-monthly")));
    expect(u.searchParams.get("token")).toBe("abc.def");
    expect(u.searchParams.get("callbackURL")).toBe("/verified?to=%2Fpricing%3Fcheckout%3Dpro-monthly");
  });

  it("keeps a resume page in the sign-in verify mail (Push AZ3)", () => {
    expect(new URL(wrapVerifyMailURL(mail("/itineraries/preview?continue=save"))).searchParams.get("callbackURL")).toBe("/verified?to=%2Fitineraries%2Fpreview%3Fcontinue%3Dsave");
  });

  it("does not wrap twice", () => {
    const once = wrapVerifyMailURL(mail("/spots/abc"));
    expect(wrapVerifyMailURL(once)).toBe(once);
    expect(wrapVerifyMailURL(mail("/verified?to=%2Fhelp"))).toBe(mail("/verified?to=%2Fhelp"));
  });

  it("leaves a mail without callbackURL alone and drops external targets", () => {
    expect(wrapVerifyMailURL(mail())).toBe(mail());
    expect(new URL(wrapVerifyMailURL(mail("https://evil.example/x"))).searchParams.get("callbackURL")).toBe("/verified?to=%2Fdashboard");
  });
});

describe("expired reset-password link (Push AI2)", () => {
  it.each(["/reset-password?error=INVALID_TOKEN", "/reset-password/?error=INVALID_TOKEN"])("leaves %s to the reset form", async path => {
    const response = await middleware(new NextRequest(`https://www.localley.io${path}`));
    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
  });
});

describe("verify hop stays on the site for any `to` (Push AI3, property)", async () => {
  const fc = await import("fast-check");
  const { GET } = await import("@/app/verified/route");
  const { safeRedirect, wrapVerifyMailURL } = await import("@/lib/auth/redirect");
  const ORIGIN = "https://www.localley.io";
  const at = (path: string) => new NextRequest(`${ORIGIN}${path}`);
  const tricky = fc.constantFrom("//evil.example", "/\\evil.example", "\\\\evil.example", "/\t/evil.example", "/\n/evil.example",
    "https://evil.example/x", "javascript:alert(1)", "data:text/html,x", "/%2F%2Fevil.example", "/@evil.example", " /x", "");
  const to = fc.oneof(tricky, fc.string({ unit: "binary" }), fc.webUrl(), fc.string({ unit: "binary" }).map((s) => `/${s}`),
    fc.tuple(tricky, fc.string()).map(([a, b]) => a + b));

  it("the /verified route only redirects to this origin", () => {
    fc.assert(fc.property(to, (value) => {
      const location = GET(at(`/verified?to=${encodeURIComponent(value)}`)).headers.get("location")!;
      expect(new URL(location).origin).toBe(ORIGIN);
    }), { numRuns: 500 });
  });

  it("the middleware unwrap only hands sign-in a same-site redirect_url", async () => {
    await fc.assert(fc.asyncProperty(to, fc.constantFrom("TOKEN_EXPIRED", "INVALID_TOKEN", "USER_NOT_FOUND"), async (value, code) => {
      const destination = new URL((await middleware(at(`/verified?to=${encodeURIComponent(value)}&error=${code}`))).headers.get("location")!);
      expect(destination.origin).toBe(ORIGIN);
      expect(destination.pathname).toBe("/sign-in");
      const back = destination.searchParams.get("redirect_url");
      if (back !== null) {
        expect(safeRedirect(back)).toBe(back);
        expect(new URL(back, ORIGIN).origin).toBe(ORIGIN);
      }
    }), { numRuns: 300 });
  });

  it("the mail wrap always yields a /verified callback on this origin and is idempotent", () => {
    fc.assert(fc.property(to, (value) => {
      const once = wrapVerifyMailURL(`${ORIGIN}/api/auth/verify-email?token=t&callbackURL=${encodeURIComponent(value)}`);
      const cb = new URL(once).searchParams.get("callbackURL")!;
      if (!cb.startsWith("/verified?") && cb.split("?")[0].replace(/\/$/, "") !== "/verified") throw new Error(`unwrapped ${cb}`);
      expect(new URL(cb, ORIGIN).origin).toBe(ORIGIN);
      expect(wrapVerifyMailURL(once)).toBe(once);
    }), { numRuns: 500 });
  });
});
