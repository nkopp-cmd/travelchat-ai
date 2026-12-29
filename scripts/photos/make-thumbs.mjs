#!/usr/bin/env node
// Writes the 960 px hero copy (`<sha>-w960.webp`), the AVIF twins (`<sha>-w480.avif`, `-w960.avif`, `<sha>.avif`), the 480 px card copy (`spot-photos/<spot>/<sha>-w480.webp`) and the 144 px pin copy (`<sha>-w144.webp`) of every
// spot_photos row that has none yet. Cards and Nearby rows ask for the 480 copy (lib/spots/own-photo.ts
// spotPhotoThumbPath), map pins for the 144 copy (spotPhotoPinPath); /media/spot serves a larger one until the copy
// exists. Host script, needs sharp. Idempotent: done keys are kept in <out>/thumbs-done.json (`<key>@w480`, `<key>@w144`).
// The old `-480`/`-144` copies were made from a stale sharp file cache (wrong photos), so they are never served again.
// One process makes four photos side by side (make-thumbs-lib.mjs); a wrangler start per file cost 20 s of 55 s per photo.
// Usage: node scripts/photos/make-thumbs.mjs --out <dir> [--avif-only]   Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
// (the token also needs Zone Cache Purge for localley.io; optional CLOUDFLARE_ZONE_ID).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { SIZES, makeCopies, r2Store, renderer } from "./make-thumbs-lib.mjs";

// sharp caches input files by path; one reused download path once turned every copy into the first photo.
sharp.cache(false);

const at = process.argv.indexOf("--out");
const outDir = at > 0 ? process.argv[at + 1] : null;
if (!outDir) { console.error("usage: make-thumbs.mjs --out <dir>"); process.exit(2); }
const token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) { console.error("make-thumbs: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required"); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const doneFile = path.join(outDir, "thumbs-done.json");
const done = new Set(fs.existsSync(doneFile) ? JSON.parse(fs.readFileSync(doneFile, "utf8")) : []);
const save = (marks) => {
    fs.writeFileSync(`${doneFile}.tmp`, JSON.stringify([...marks]));
    fs.renameSync(`${doneFile}.tmp`, doneFile);
};
const rows = JSON.parse(execFileSync("npx", ["-y", "wrangler@4", "d1", "execute", "localley-app", "--remote", "--json", "--command", "SELECT r2_key FROM spot_photos"],
    { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] }))[0].results;

// Replaced copies keep their URL: purge their edge copies by URL (30 per call), or the old bytes stay for a week.
const ORIGIN = "https://www.localley.io";
let zoneId = process.env.CLOUDFLARE_ZONE_ID ?? null;
async function purge(copyKeys) {
    if (!copyKeys.length) return;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    zoneId ??= (await (await fetch("https://api.cloudflare.com/client/v4/zones?name=localley.io", { headers })).json()).result?.[0]?.id;
    if (!zoneId) throw new Error("no zone id for localley.io (CLOUDFLARE_ZONE_ID)");
    const urls = copyKeys.map((key) => `${ORIGIN}/media/spot/${key.slice("spot-photos/".length)}`);
    for (let i = 0; i < urls.length; i += 30) {
        const answer = await (await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, { method: "POST", headers, body: JSON.stringify({ files: urls.slice(i, i + 30) }) })).json();
        if (!answer.success) throw new Error(`purge failed: ${JSON.stringify(answer.errors)}`);
    }
}

const made = await makeCopies({
    keys: rows.map((row) => row.r2_key),
    sizes: process.argv.includes("--avif-only") ? SIZES.filter((size) => size.format === "avif") : SIZES,
    done, render: renderer(sharp), purge, save,
    store: r2Store({ account, token, bucket: "localley-community-media" }),
});
save(done);
console.log(JSON.stringify({ rows: rows.length, made, done: done.size }));
