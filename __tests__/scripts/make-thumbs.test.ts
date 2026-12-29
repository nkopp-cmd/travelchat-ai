import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { SIZES, copyKey, makeCopies, r2Store } from "../../scripts/photos/make-thumbs-lib.mjs";

const photo = (n: number) => {
    const bytes = Buffer.from(`photo ${n}`);
    const sha = createHash("sha256").update(bytes).digest("hex");
    return { key: `spot-photos/00000000-0000-4000-8000-${String(n).padStart(12, "0")}/${sha}.webp`, bytes };
};
const photos = Array.from({ length: 9 }, (_, n) => photo(n));

function setup(over: Record<string, unknown> = {}) {
    const files = new Map(photos.map(({ key, bytes }) => [key, bytes]));
    const log: string[] = [];
    const state = { active: 0, most: 0, saved: [] as string[] };
    const options = {
        keys: photos.map(({ key }) => key), sizes: SIZES, done: new Set<string>(),
        store: {
            get: async (key: string) => {
                state.most = Math.max(state.most, ++state.active);
                await new Promise((resolve) => setTimeout(resolve, 1));
                return files.get(key)!;
            },
            put: vi.fn(async (key: string, body: Buffer, type: string) => { files.set(key, body); log.push(`put ${key} ${type}`); if (key.endsWith(".avif") && !/-w\d+\.avif$/.test(key)) state.active--; }),
        },
        render: async (source: Buffer, size: { quality: number }) => Buffer.from(`${source}@${size.quality}`),
        purge: vi.fn(async (keys: string[]) => { log.push(`purge ${keys.length}`); }),
        save: vi.fn(async (marks: Set<string>) => { state.saved = [...marks]; log.push("save"); }),
        saveEvery: 4,
        ...over,
    };
    return { files, log, state, options };
}

describe("make-thumbs copies", () => {
    it("writes the six copies of each photo from its own bytes, four photos at a time", async () => {
        const { files, state, options } = setup();
        expect(await makeCopies(options)).toBe(9);
        expect(state.most).toBe(4);
        expect(state.saved).toHaveLength(54);
        for (const { key, bytes } of photos) for (const size of SIZES) expect(files.get(copyKey(key, size))!.toString()).toBe(`${bytes}@${size.quality}`);
        expect(SIZES.map((size) => copyKey("a.webp", size))).toEqual(["a-w960.webp", "a-w480.webp", "a-w144.webp", "a-w480.avif", "a-w960.avif", "a.avif"]);
    });

    it("does nothing in a second run", async () => {
        const { options } = setup();
        await makeCopies(options);
        const get = vi.fn();
        const again = setup({ done: options.done, store: { get, put: vi.fn() } });
        expect(await makeCopies(again.options)).toBe(0);
        expect(get).not.toHaveBeenCalled();
        expect(again.options.save).not.toHaveBeenCalled();
    });

    it("stops at the first error, keeps finished photos and never marks the failed one", async () => {
        const { files, state, options } = setup({ parallel: 2 });
        files.set(photos[2].key, Buffer.from("another photo"));
        await expect(makeCopies(options)).rejects.toThrow(`downloaded bytes do not match ${photos[2].key}`);
        expect(state.saved.some((mark) => mark.startsWith(photos[2].key))).toBe(false);
        expect(state.saved.some((mark) => mark.startsWith(photos[0].key))).toBe(true);
        expect(state.saved.some((mark) => mark.startsWith(photos[8].key))).toBe(false);
    });

    it("purges before it saves, and saves no mark when the purge fails", async () => {
        const good = setup();
        await makeCopies(good.options);
        const steps = good.log.filter((line) => !line.startsWith("put"));
        steps.forEach((line, i) => expect(line.startsWith(i % 2 ? "save" : "purge")).toBe(true));
        const bad = setup({ purge: async () => { throw new Error("purge failed"); } });
        await expect(makeCopies(bad.options)).rejects.toThrow("purge failed");
        expect(bad.options.save).not.toHaveBeenCalled();
        expect(bad.options.done.size).toBe(0);
    });
});

describe("make-thumbs R2 access", () => {
    const store = (request: typeof fetch) => r2Store({ account: "acc", token: "tok", bucket: "media", request, wait: async () => {} });

    it("puts into the EU bucket with type and cache time, and tries again after a 500", async () => {
        const request = vi.fn()
            .mockResolvedValueOnce(new Response("busy", { status: 500 }))
            .mockResolvedValueOnce(new Response('{"success":true}'));
        await store(request).put("a/b.avif", Buffer.from("x"), "image/avif");
        expect(request).toHaveBeenCalledTimes(2);
        const [url, init] = request.mock.calls[1];
        expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acc/r2/buckets/media/objects/a/b.avif");
        expect(init).toMatchObject({ method: "PUT", headers: { Authorization: "Bearer tok", "cf-r2-jurisdiction": "eu", "Content-Type": "image/avif", "Cache-Control": "public, max-age=31536000, immutable" } });
    });

    it("fails at once on 404, after three tries on 503, and on success:false", async () => {
        const missing = vi.fn(async () => new Response("no", { status: 404 }));
        await expect(store(missing).get("k")).rejects.toThrow("HTTP 404");
        expect(missing).toHaveBeenCalledTimes(1);
        const down = vi.fn(async () => new Response("no", { status: 503 }));
        await expect(store(down).get("k")).rejects.toThrow("HTTP 503");
        expect(down).toHaveBeenCalledTimes(3);
        await expect(store(vi.fn(async () => new Response('{"success":false,"errors":["x"]}'))).put("k", Buffer.from("x"), "image/webp")).rejects.toThrow("failed");
    });
});
