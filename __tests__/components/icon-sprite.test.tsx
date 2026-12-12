import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ICON_SPRITE } from "@/components/ui/icon-glyphs/define-icon";
import { Menu, Home } from "@/components/ui/icons";

const ROOT = path.resolve(__dirname, "../..");

describe("NX6 icon sprite", () => {
  it("glyphs reference the hashed sprite instead of inlining path data", () => {
    const html = renderToStaticMarkup(<><Menu className="size-4" /><Home weight="fill" /></>);
    expect(html).not.toContain("<path");
    expect(html).toContain(`<use href="${ICON_SPRITE}#List"></use>`);
    expect(html).toContain(`<use href="${ICON_SPRITE}#House-fill"></use>`);
    expect(html).toContain('viewBox="0 0 256 256"');
  });

  it("the sprite file exists, is the only one, and holds both weights of every referenced glyph", () => {
    expect(ICON_SPRITE).toMatch(/^\/icons\/sprite-[0-9a-f]{10}\.svg$/);
    const sprites = readdirSync(path.join(ROOT, "public/icons")).filter((f) => f.startsWith("sprite-"));
    expect(sprites).toEqual([path.basename(ICON_SPRITE)]);
    const svg = readFileSync(path.join(ROOT, "public", ICON_SPRITE), "utf8");
    for (const id of ["List", "List-fill", "House", "House-fill"]) {
      expect(svg).toContain(`<symbol id="${id}" viewBox="0 0 256 256">`);
    }
  });

  it("the sprite is served immutable", () => {
    const headers = readFileSync(path.join(ROOT, "public/_headers"), "utf8");
    expect(headers).toMatch(/\/icons\/sprite-\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
  });
});
