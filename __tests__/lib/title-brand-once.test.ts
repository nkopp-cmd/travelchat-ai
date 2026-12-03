// @vitest-environment node
// Push TH3: app/layout.tsx sets title.template "%s | Localley". A page title that already ends in "| Localley"
// renders "X | Localley | Localley" in search results. openGraph/twitter titles are not templated, so they may
// keep the brand; only the page-level `title:` is checked.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return files(path);
        return /^(page|layout)\.tsx?$/.test(name) ? [path] : [];
    });
}

/** Removes `openGraph: { ... }` and `twitter: { ... }` blocks (brace-matched). */
function stripSocialBlocks(src: string): string {
    let out = src;
    for (;;) {
        const m = /\b(openGraph|twitter)\s*:\s*\{/.exec(out);
        if (!m) return out;
        let depth = 0;
        let i = m.index + m[0].length - 1;
        for (; i < out.length; i++) {
            if (out[i] === "{") depth++;
            else if (out[i] === "}" && --depth === 0) break;
        }
        out = out.slice(0, m.index) + out.slice(i + 1);
    }
}

describe("page titles carry the brand once", () => {
    it("strips only social blocks", () => {
        expect(stripSocialBlocks('{ title: "A", openGraph: { title: "A | Localley", x: { y: 1 } }, b: 1 }'))
            .toBe('{ title: "A", , b: 1 }');
    });

    it("no page or layout title ends in '| Localley' (the root template adds it)", () => {
        const bad = files("app")
            .filter((path) => path !== join("app", "layout.tsx"))
            .flatMap((path) => {
                const src = stripSocialBlocks(readFileSync(path, "utf8"));
                return [...src.matchAll(/\btitle:\s*(["'`])([^"'`]*\|\s*Localley[^"'`]*)\1/g)].map((m) => `${path}: ${m[2]}`);
            });
        expect(bad).toEqual([]);
    });
});
