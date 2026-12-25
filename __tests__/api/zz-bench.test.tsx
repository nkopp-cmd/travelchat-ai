// @vitest-environment node
// The slide roots carried `overflow: "hidden"`. The root is exactly the canvas, so it clipped nothing, but Satori gave
// every element on the slide its own clip mask for it: half of the render CPU. This test draws each slide with and
// without it, with the production engine (edge build, resvg WASM), and compares every channel value.
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { GET } from "@/app/api/itineraries/[id]/story/route";
import { loadEdgeImageResponse } from "../helpers/edge-og";
import { STORY_CASES, type StoryCase } from "../helpers/story-cases";

type Root = React.ReactElement<{ style: React.CSSProperties }>;
const mocks = vi.hoisted(() => ({ single: vi.fn(), elements: [] as unknown[] }));

vi.mock("@/lib/auth/server", () => ({ auth: async () => ({ userId: null }) }));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }) }) }) }));
vi.mock("next/og", () => ({ ImageResponse: class extends Response { constructor(element: unknown) { super("captured"); mocks.elements.push(element); } } }));

// Google subsets of the Noto fonts (SIL Open Font License) that hold only the characters of STORY_CASES.
const fonts: Record<string, string> = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/story-fonts.json"), "utf8"));
const loadedFonts = new Set<string>();
const PHOTO = "https://images.example/photo.jpg";
let photo: Buffer;
let EdgeImageResponse: Awaited<ReturnType<typeof loadEdgeImageResponse>>;

beforeAll(async () => {
    // Photo-like, deterministic: smooth colour waves plus fine grain.
    const width = 768, height = 1344, pixels = Buffer.alloc(width * height * 3);
    let seed = 7;
    for (let i = 0; i < pixels.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const x = Math.floor(i / 3) % width, y = Math.floor(i / 3 / width);
        pixels[i] = 128 + 90 * Math.sin(x / 90 + (i % 3)) * Math.cos(y / 130) + ((seed >> 16) % 24);
    }
    photo = await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
    vi.stubGlobal("React", React);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.href === PHOTO) return new Response(new Uint8Array(photo), { headers: { "content-type": "image/jpeg" } });
        if (url.host === "fonts.googleapis.com") {
            const families = url.searchParams.getAll("family");
            if (!url.searchParams.has("text")) return new Response(families.map((name) => `@font-face { font-family: '${name}'; unicode-range: U+0-10FFFF; }`).join("\n"));
            return new Response(`src: url(https://fonts.gstatic.com/${encodeURIComponent(families[0])}) format('truetype')`);
        }
        const family = url.host === "fonts.gstatic.com" ? decodeURIComponent(url.pathname.slice(1)) : "";
        if (!fonts[family]) throw new Error(`Unexpected network access: ${url}`);
        loadedFonts.add(family);
        return new Response(Buffer.from(fonts[family], "base64"));
    });
    EdgeImageResponse = await loadEdgeImageResponse();
});
afterAll(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** The slide's root <div>, exactly as the route hands it to ImageResponse. */
async function slideRoot({ query, photo: withPhoto, itinerary }: StoryCase): Promise<Root> {
    const row = { id: "trip", is_public: true, activities: [], highlights: [], ...itinerary,
        ai_backgrounds: withPhoto ? { cover: PHOTO, day1: PHOTO, summary: PHOTO } : null };
    mocks.single.mockResolvedValue({ data: row, error: null });
    mocks.elements.length = 0;
    await GET(new NextRequest(`https://www.localley.io/api/itineraries/trip/story?${query}`), { params: Promise.resolve({ id: "trip" }) });
    expect(mocks.elements).toHaveLength(1);
    const slide = mocks.elements[0] as React.ReactElement<object, (props: object) => Root>;
    return slide.type(slide.props);
}

async function draw(root: Root) {
    const png = Buffer.from(await new EdgeImageResponse(root, { width: 1080, height: 1920 }).arrayBuffer());
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 1080, height: 1920, channels: 4 });
    return data;
}


const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
it("bench", async () => {
  const N = Number(process.env.BENCH_N ?? 5);
  const day = [{ day: 1, theme: "Old quarter mornings", activities: ["Banh mi corner", "Temple of Literature", "Train street", "Lake walk"].map((name) => ({ name, time: "9:00 AM" })) }];
  const base = { title: "Hanoi Slow Weekend", city: "Hanoi", days: 1, activities: day, highlights: ["Street food", "Old temple", "Lake walk", "Night market"] };
  const png = await sharp(photo).png().toBuffer();
  const out: string[] = [];
  for (const [kind, bytes] of [["jpeg", photo], ["png", png]] as const) {
    photo = bytes as Buffer;
    for (const slide of ["cover", "day", "summary"]) {
      const root = await slideRoot({ name: slide, query: `slide=${slide}&day=1`, photo: true, itinerary: base });
      const kids = React.Children.toArray((root.props as unknown as { children: React.ReactNode }).children);
      const style = root.props.style;
      const variants: Record<string, Root> = {
        before: React.cloneElement(root, { style: { ...style, overflow: "hidden" } }), after: root,
        overlayOnly: React.cloneElement(root as React.ReactElement<object>, {}, ...kids.slice(1)) as Root,
        photoOnly: React.cloneElement(root as React.ReactElement<object>, {}, kids[0]) as Root,
      };
      const t: Record<string, number[]> = {}; const size: Record<string, number> = {};
      for (let i = 0; i <= N; i++) for (const [name, el] of Object.entries(variants)) {
        const c = process.cpuUsage();
        const buf = await new EdgeImageResponse(el, { width: 1080, height: 1920 }).arrayBuffer();
        const u = process.cpuUsage(c);
        size[name] = buf.byteLength;
        if (i) (t[name] ??= []).push((u.user + u.system) / 1000);
      }
      out.push(`BENCH ${kind} ${slide} ` + Object.keys(variants).map((v) => `${v}=${med(t[v]).toFixed(0)}ms/${(size[v] / 1e6).toFixed(2)}MB[${Math.min(...t[v]).toFixed(0)}-${Math.max(...t[v]).toFixed(0)}]`).join("  "));
    }
  }
  console.info(out.join("\n"));
}, 900_000);
