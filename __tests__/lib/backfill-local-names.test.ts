import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { backfillChange } from "../../scripts/backfill-local-names.mjs";
// @ts-expect-error plain ESM script without types
import { parseCities } from "../../scripts/promote-candidates.mjs";

const cities = parseCities(readFileSync("lib/cities.ts", "utf8"));
const seed = { id: "c1", city_slug: "luang-prabang", place_id: "seed:luang-prabang/wat-xieng-thong", name: "Wat Xieng Thong",
  maps_url: "https://www.wikidata.org/wiki/Q1", categories: JSON.stringify(["temple", "two_sources", "wikidata:Q1", "https://example.org/wxt"]),
  discovery_query: "city seed list" };

describe("local-name backfill", () => {
  it("adds the missing local name and second source from the seed file, keeps English and old keys", () => {
    const change = backfillChange({ candidate: seed, city: cities["luang-prabang"],
      spot: { name: JSON.stringify({ en: "Wat Xieng Thong Temple" }), source_urls: JSON.stringify(["https://www.wikidata.org/wiki/Q1"]) },
      seedItem: { name: "Wat Xieng Thong", name_local: "ວັດຊຽງທອງ", why: "Royal temple" } });
    expect(change.name).toEqual({ en: "Wat Xieng Thong Temple", lo: "ວັດຊຽງທອງ" });
    expect(change.sources).toEqual(["https://www.wikidata.org/wiki/Q1", "https://example.org/wxt"]);
    expect(JSON.parse(change.discoveryQuery)).toMatchObject({ name_local: "ວັດຊຽງທອງ", why: "Royal temple" });
  });

  it("changes nothing when the spot already has the fields, and never overwrites a key", () => {
    const spot = { name: JSON.stringify({ en: "Wat Xieng Thong", lo: "ວັດຊຽງທອງ" }), source_urls: JSON.stringify(["https://www.wikidata.org/wiki/Q1", "https://example.org/wxt"]) };
    expect(backfillChange({ candidate: seed, city: cities["luang-prabang"], spot, seedItem: { name_local: "other" } })).toBeNull();
    expect(backfillChange({ candidate: seed, city: cities["luang-prabang"], spot: { name: "{}", source_urls: "[]" } })).toBeNull();
  });

  it("uses a non-Latin map name but never a Latin one as the local name", () => {
    const thai = { ...seed, place_id: "osm:node/1", city_slug: "phuket", name: "วัดฉลอง", categories: "[]", maps_url: null, discovery_query: null };
    expect(backfillChange({ candidate: thai, city: cities.phuket, spot: { name: JSON.stringify({ en: "Wat Chalong" }), source_urls: "[]" } }).name)
      .toEqual({ en: "Wat Chalong", th: "วัดฉลอง" });
    const latin = { ...thai, city_slug: "penang", name: "Penang Hill Railway" };
    expect(backfillChange({ candidate: latin, city: cities.penang, spot: { name: JSON.stringify({ en: "Penang Hill" }), source_urls: "[]" } })).toBeNull();
  });
});
