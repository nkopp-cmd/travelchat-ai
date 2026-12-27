import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ReactElement } from "react";

type OgResponse = new (element: ReactElement, options: { width: number; height: number }) => Response;

/**
 * Production (Cloudflare Workers) draws ImageResponse with next/og's EDGE build: Satori + resvg WASM.
 * Plain Node tests get the node build, which draws with sharp/librsvg when sharp is installed: other pixels, other
 * CPU cost. This loads the edge build in Node; only its three file imports are rewritten.
 */
export async function loadEdgeImageResponse(): Promise<OgResponse> {
    const file = createRequire(import.meta.url).resolve("next/dist/compiled/@vercel/og/index.edge.js");
    const asset = (name: string) => JSON.stringify(path.join(path.dirname(file), name));
    let source = readFileSync(file, "utf8");
    for (const [from, to] of [
        ['import yoga_wasm from "./yoga.wasm?module";', `import { readFileSync as readAsset } from "node:fs"; const yoga_wasm = new WebAssembly.Module(readAsset(${asset("yoga.wasm")}));`],
        ['import resvg_wasm from "./resvg.wasm?module";', `const resvg_wasm = new WebAssembly.Module(readAsset(${asset("resvg.wasm")}));`],
        ['fetch(\n  new URL("./Geist-Regular.ttf", import.meta.url)\n)', `Promise.resolve(new Response(readAsset(${asset("Geist-Regular.ttf")})))`],
    ]) {
        if (!source.includes(from)) throw new Error(`next/og edge build changed, update edge-og.ts: ${from}`);
        source = source.replace(from, () => to);
    }
    source = source.replace(/^\/\/# sourceMappingURL=.*$/m, "");
    const copy = path.join(mkdtempSync(path.join(tmpdir(), "edge-og-")), "index.mjs");
    writeFileSync(copy, source);
    return (await import(/* @vite-ignore */ pathToFileURL(copy).href)).ImageResponse;
}
