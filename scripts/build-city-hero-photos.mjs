// Writes the trip hero photos as static files: public/images/city-hero/v1-<photo id>-<width>.avif.
// Run it after a new city photo in lib/city-images.ts: node scripts/build-city-hero-photos.mjs
// Files that exist are kept. A 4:3 centre crop shows the same part as object-cover in the hero (380x280 and wider).
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import sharp from "sharp";

const OUT = "public/images/city-hero";
const WIDTHS = [750, 1600];
const photos = new Map([...readFileSync("lib/city-images.ts", "utf8").matchAll(/"(https:\/\/images\.[^"]*\/([\w-]+?)(?:\.jpeg)?)"/g)].map((m) => [m[2], m[1]]));
mkdirSync(OUT, { recursive: true });

let failed = 0;
async function build([id, url]) {
  const files = WIDTHS.map((width) => ({ width, path: `${OUT}/v1-${id}-${width}.avif` }));
  if (files.every((file) => existsSync(file.path))) return;
  const response = await fetch(`${url}?w=2400&q=90&fm=jpg`);
  if (!response.ok) {
    failed += 1;
    console.error(`${id}: HTTP ${response.status}`);
    return;
  }
  const source = Buffer.from(await response.arrayBuffer());
  for (const { width, path } of files) {
    await sharp(source).rotate().resize(width, Math.round((width * 3) / 4), { fit: "cover" }).avif({ quality: 52, effort: 5 }).toFile(path);
  }
  console.log(id, files.map((file) => `${Math.round(statSync(file.path).size / 1024)}KB`).join(" "));
}
const queue = [...photos];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) await build(queue.shift());
}));
console.log(`${photos.size} photos, ${failed} failed`);
process.exit(failed ? 1 : 0);
