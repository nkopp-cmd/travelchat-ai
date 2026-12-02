import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/go/gyg/route";

const req = (qs: string) => new NextRequest(`https://www.localley.io/go/gyg${qs}`);

describe("/go/gyg (Push GC1)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("redirects a blog city to GetYourGuide with the partner id, not cached and not indexed", () => {
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "AB12CDE");
    const res = GET(req("?city=Seoul"));
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get("location")!);
    expect(to.hostname).toBe("www.getyourguide.com");
    expect(to.searchParams.get("partner_id")).toBe("AB12CDE");
    expect(to.searchParams.get("cmp")).toBe("localley-blog");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("tags a help guide click with its own campaign; an unknown source counts as blog (Push GC3)", () => {
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "AB12CDE");
    const help = new URL(GET(req("?city=South+Korea&src=help")).headers.get("location")!);
    expect(help.searchParams.get("q")).toBe("South Korea");
    expect(help.searchParams.get("cmp")).toBe("localley-help");
    const trending = new URL(GET(req("?city=Tokyo&src=trending")).headers.get("location")!);
    expect(trending.searchParams.get("cmp")).toBe("localley-trending");
    const other = new URL(GET(req("?city=Seoul&src=evil")).headers.get("location")!);
    expect(other.searchParams.get("cmp")).toBe("localley-blog");
  });

  it("answers 404 for a bad city or a missing partner id", () => {
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "AB12CDE");
    expect(GET(req("?city=https://evil.example")).status).toBe(404);
    expect(GET(req("")).status).toBe(404);
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "");
    expect(GET(req("?city=Seoul")).status).toBe(404);
  });
});
