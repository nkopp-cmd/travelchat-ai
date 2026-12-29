// Work loop, R2 access and sizes of make-thumbs.mjs. No sharp import here, so the tests need no image library.
import crypto from "node:crypto";

export const KEY = /^spot-photos\/[0-9a-f-]{36}\/[0-9a-f]{64}\.webp$/;

// The pin copy is a centre square: the round pin face crops with object-fit: cover the same way.
export const SIZES = [
    // Hero copy: a phone hero is 390-430 CSS px at 2-3x; the full photo is often 500-600 KB (Push AL2).
    { width: 960, mark: (key) => `${key}@w960`, resize: { width: 960, withoutEnlargement: true }, quality: 70 },
    { width: 480, mark: (key) => `${key}@w480`, resize: { width: 480, withoutEnlargement: true }, quality: 72 },
    { width: 144, mark: (key) => `${key}@w144`, resize: { width: 144, height: 144, fit: "cover", withoutEnlargement: true }, quality: 70 },
    // AVIF twins (Push CI2): about half the WebP bytes at the same look (w480 31.7 KB WebP q72 -> 15.8 KB AVIF q45).
    // The hero <picture> lists them first; /media/spot serves the WebP copy until they exist.
    // The w480 AVIF is the phone hero (the LCP image): q33 effort 9 halves it again (Hyochang Park 23.1 -> 12.9 KB) and
    // PSI mobile LCP of a photo spot page fell from 1051 to 970 ms. A new mark redoes every old q45 copy; a replaced
    // copy keeps its URL, so its edge copy is purged after the upload (edge-html-cache.ts keeps it a week).
    { width: 480, format: "avif", mark: (key) => `${key}@w480.avif.q33`, resize: { width: 480, withoutEnlargement: true }, quality: 33, effort: 9, purge: true },
    { width: 960, format: "avif", mark: (key) => `${key}@w960.avif`, resize: { width: 960, withoutEnlargement: true }, quality: 45 },
    { width: 0, format: "avif", mark: (key) => `${key}@full.avif`, resize: null, quality: 50 },
];

export const copyKey = (key, size) => key.replace(/\.webp$/, `${size.width ? `-w${size.width}` : ""}.${size.format === "avif" ? "avif" : "webp"}`);

export function renderer(sharp) {
    return (source, size) => {
        const image = size.resize ? sharp(source).resize(size.resize) : sharp(source);
        return (size.format === "avif" ? image.avif({ quality: size.quality, effort: size.effort ?? 4 }) : image.webp({ quality: size.quality })).toBuffer();
    };
}

/** R2 through the Cloudflare API: the same calls as `wrangler r2 object get/put --jurisdiction eu`, without one process per file. */
export function r2Store({ account, token, bucket, request = fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    async function call(key, init) {
        const url = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/objects/${key}`;
        for (let attempt = 1; ; attempt++) {
            let response, fault;
            try {
                response = await request(url, {
                    ...init, headers: { Authorization: `Bearer ${token}`, "cf-r2-jurisdiction": "eu", ...init.headers },
                    redirect: "error", signal: AbortSignal.timeout(60_000),
                });
                const body = Buffer.from(await response.arrayBuffer());
                if (response.ok) return body;
                fault = `HTTP ${response.status} ${body.toString("utf8", 0, 300)}`;
            } catch (error) {
                response = null;
                fault = String(error);
            }
            // A put writes the same bytes to the same key, so a second try is safe. Other answers (401, 404) are final.
            const again = !response || response.status === 429 || response.status >= 500;
            if (!again || attempt === 3) throw new Error(`R2 ${init.method} ${key} failed: ${fault}`);
            await wait(attempt * 5_000);
        }
    }
    return {
        get: (key) => call(key, { method: "GET" }),
        async put(key, body, contentType) {
            const answer = JSON.parse((await call(key, {
                method: "PUT", body, headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" },
            })).toString("utf8"));
            if (answer.success !== true) throw new Error(`R2 PUT ${key} failed: ${JSON.stringify(answer.errors)}`);
        },
    };
}

/**
 * Makes the missing copies, `parallel` photos at a time. The first error stops new photos; photos already started finish
 * and are saved, then the error is thrown. `save(copyKeys)` purges before a mark is saved, so a crash never leaves a
 * replaced copy marked done but unpurged.
 */
export async function makeCopies({ keys, sizes, done, store, render, purge, save, parallel = 4, saveEvery = 20 }) {
    const queue = [...new Set(keys)].map((key) => ({ key, todo: sizes.filter((size) => !done.has(size.mark(key))) }))
        .filter(({ key, todo }) => KEY.test(key) && todo.length);
    let made = 0, next = 0, failed = null, finished = [], saving = Promise.resolve();

    const checkpoint = () => (saving = saving.then(async () => {
        const batch = finished;
        finished = [];
        if (!batch.length) return;
        await purge(batch.flatMap(({ key, todo }) => todo.filter((size) => size.purge).map((size) => copyKey(key, size))));
        for (const { key, todo } of batch) for (const size of todo) done.add(size.mark(key));
        await save(done);
    }));

    async function photo({ key, todo }) {
        // Content-addressed: the download must hash to the sha in its key, or the copy would show another photo.
        const source = await store.get(key);
        const sha = crypto.createHash("sha256").update(source).digest("hex");
        if (!key.endsWith(`/${sha}.webp`)) throw new Error(`downloaded bytes do not match ${key}`);
        for (const size of todo) await store.put(copyKey(key, size), await render(source, size), size.format === "avif" ? "image/avif" : "image/webp");
    }

    async function worker() {
        while (!failed && next < queue.length) {
            const item = queue[next++];
            try {
                await photo(item);
                finished.push(item);
                made += 1;
                if (made % saveEvery === 0) await checkpoint();
            } catch (error) {
                failed ??= error;
            }
        }
    }
    await Promise.all(Array.from({ length: parallel }, worker));
    // A failed purge or save already broke the chain: its marks stay unsaved and the next run makes these copies again.
    try { await checkpoint(); } catch (error) { failed ??= error; }
    if (failed) throw failed;
    return made;
}
