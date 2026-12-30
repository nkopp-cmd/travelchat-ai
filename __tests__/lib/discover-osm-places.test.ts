// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inferCityFromAddress } from "@/lib/cities";
import { ewkbPoint } from "@/lib/app-data/ewkb";
import { listingPlaceFor } from "@/lib/spots/listing-place";
import { getPublicSpotQualityIssue } from "@/lib/spots/public-quality";
// @ts-expect-error plain ESM script without types
import { BEAUTY_SIGNAL, isListed, isListedLandmark, mergeSameItem, run, kakaoAddress, singaporeAddress, kakaoKeywordAddress, CITIES_PER_RUN, wikidataAddress, wikidataId, MAX_WORSHIP_PER_CITY, normalizeOsm, osmAddress, overpassElements, overpassQuery, pickCities, rankCandidates, uniquePlaces, reverseAddress, SOURCE_TYPE, INSERT_CANDIDATE_SQL, candidateParams, uniquePhotos, kindOf } from "../../scripts/discover-osm-places.mjs";
// @ts-expect-error plain ESM script without types
import { buildCandidateRows, candidateStatements, exactAddress, gateCandidate, parseCities, parseCopy } from "../../scripts/promote-candidates.mjs";
// @ts-expect-error plain ESM script without types
import { parseCityList } from "../../scripts/discover-new-places.mjs";
// @ts-expect-error plain ESM script without types
import { insertStatements } from "../../scripts/viral-scout.mjs";

const list = parseCityList(readFileSync("lib/cities.ts", "utf8"));
const cities = parseCities(readFileSync("lib/cities.ts", "utf8"));
const bkk = list.bangkok;
const museum = {
    type: "node", id: 123, lat: 13.7466, lon: 100.5332,
    tags: { name: "พิพิธภัณฑ์", "name:en": "Bangkok Folk Museum", wikidata: "Q1", "wikipedia:th": "x", tourism: "museum",
        "addr:housenumber": "254", "addr:street": "Phaya Thai Road", "addr:district": "Pathum Wan" },
};

describe("discover-osm-places", () => {
    it("asks Overpass only for named, wikidata-tagged places around the city", () => {
        const q = overpassQuery(bkk);
        expect(q).toContain(`around:15000,${bkk.lat},${bkk.lng}`);
        expect(q).toContain('["name"]["wikidata"]');
        expect(q).not.toMatch(/hotel/);
    });

    it("normalizes a notable place with its OSM address", () => {
        expect(normalizeOsm(museum, bkk)).toMatchObject({
            placeId: "osm:node/123", citySlug: "bangkok", name: "Bangkok Folk Museum", categoryName: "museum",
            address: "254 Phaya Thai Road, Pathum Wan, Bangkok, Thailand", mapsUrl: "https://www.openstreetmap.org/node/123",
            categories: ["museum", "wikipedia", "wikidata:Q1"],
        });
        const way = { type: "way", id: 9, center: { lat: 13.75, lon: 100.5 }, tags: { ...museum.tags } };
        expect(normalizeOsm(way, bkk)?.placeId).toBe("osm:way/9");
    });

    it("drops places without a Wikipedia article, name, known kind, or inside the city", () => {
        const noWiki = Object.fromEntries(Object.entries(museum.tags).filter(([k]) => k !== "wikipedia:th"));
        expect(normalizeOsm({ ...museum, tags: noWiki }, bkk)).toBeNull();
        expect(normalizeOsm({ ...museum, tags: { ...museum.tags, name: "", "name:en": "" } }, bkk)).toBeNull();
        expect(normalizeOsm({ ...museum, tags: { ...museum.tags, tourism: "hotel" } }, bkk)).toBeNull();
        expect(normalizeOsm({ ...museum, tags: { ...museum.tags, tourism: "information" } }, bkk)).toBeNull();
        expect(normalizeOsm({ ...museum, lat: 13.0, lon: 101.5 }, bkk)).toBeNull(); // > 50 km
        expect(normalizeOsm({ ...museum, type: "area" }, bkk)).toBeNull();
    });

    it("needs a house number and street for an address", () => {
        expect(osmAddress({ "addr:street": "Rama I Road" }, bkk)).toBe("");
        expect(reverseAddress({ address: { road: "Rama I Road" } }, bkk)).toBe("");
        expect(reverseAddress({ address: { house_number: "991", road: "Rama I Road", suburb: "Pathum Wan" } }, bkk))
            .toBe("991 Rama I Road, Pathum Wan, Bangkok, Thailand");
    });

    it("accepts a Japanese address without a street only with block/house numbers", () => {
        const tokyo = list.tokyo, kyoto = list.kyoto;
        // Nominatim 2026-11-21, Sensō-ji area and Kinkaku-ji
        expect(reverseAddress({ address: { house_number: "1", administrative: "Asakusa 2", quarter: "Asakusa", city: "Taito", postcode: "111-0032", country_code: "jp" } }, tokyo))
            .toBe("Asakusa 2-1, Taito, 111-0032, Tokyo, Japan");
        expect(osmAddress({ "addr:quarter": "Ginza 4", "addr:block_number": "6", "addr:housenumber": "16", "addr:suburb": "Chuo" }, tokyo))
            .toBe("Ginza 4-6-16, Chuo, Tokyo, Japan");
        // area + postcode without numbers: the promoter rejects it (inexact_address), so discovery skips it
        expect(reverseAddress({ address: { amenity: "Kinkaku-ji", neighbourhood: "Kinkakuji-chō", suburb: "Kita Ward", city: "Kyoto", postcode: "603-8361" } }, kyoto)).toBe("");
        expect(osmAddress({ "addr:quarter": "Kitazawa", "addr:suburb": "Setagaya", "addr:postcode": "155-8666" }, tokyo)).toBe("");
        // no numbers, or no area at all: still not exact
        expect(reverseAddress({ address: { neighbourhood: "Kinkakuji-chō", city: "Kyoto" } }, kyoto)).toBe("");
        expect(reverseAddress({ address: { house_number: "3", postcode: "603-8361" } }, kyoto)).toBe("");
        expect(osmAddress({ "addr:quarter": "Kichijoji Honcho", "addr:postcode": "180-0000" }, tokyo)).toBe("");
        // outside Japan the street rule stays
        expect(reverseAddress({ address: { house_number: "1", administrative: "Asakusa 2", postcode: "111-0032" } }, bkk)).toBe("");
    });

    it("falls back to the Wikidata street address in Japan and to Kakao in Korea", () => {
        const kyoto = list.kyoto, tokyo = list.tokyo, busan = list.busan;
        // Wikidata P6375 values, 2026-11-22 (full-width digits, postcode, building note)
        expect(wikidataAddress("京都府京都市下京区烏丸七条下ル東塩小路町721-1", kyoto)).toBe("下京区烏丸七条下ル東塩小路町721-1, Kyoto, Japan");
        expect(wikidataAddress("京都府京都市下京区御幸町通仏光寺下る橘町４３７", kyoto)).toBe("下京区御幸町通仏光寺下る橘町437, Kyoto, Japan");
        expect(wikidataAddress("〒600-8468   京都府京都市下京区堀川通新花屋町下る(井筒左女牛ビル5階)", kyoto)).toBe("");
        expect(wikidataAddress("〒603-8143　京都府京都市北区小山上総町", kyoto)).toBe("");
        expect(wikidataAddress("東京都台東区浅草2丁目3-1", tokyo)).toBe("台東区浅草2丁目3-1, Tokyo, Japan");
        expect(wikidataAddress(undefined, kyoto)).toBe("");
        expect(wikidataAddress("京都市北区1-2", busan)).toBe("");
        expect(kakaoAddress({ documents: [{ road_address: { address_name: "부산 해운대구 해운대해변로 264" }, address: { address_name: "부산 해운대구 우동 1411" } }] }, busan))
            .toBe("부산 해운대구 해운대해변로 264, Busan, South Korea");
        expect(kakaoAddress({ documents: [{ road_address: null, address: { address_name: "부산 중구 남포동6가 117" } }] }, busan))
            .toBe("부산 중구 남포동6가 117, Busan, South Korea");
        expect(kakaoAddress({ documents: [{ road_address: null, address: { address_name: "부산 중구 남포동" } }] }, busan)).toBe("");
        expect(kakaoAddress({ documents: [] }, busan)).toBe("");
        expect(kakaoAddress({ documents: [{ address: { address_name: "부산 중구 1" } }] }, kyoto)).toBe("");
    });

    it("keeps variety: places of worship are capped and come last", () => {
        const mk = (id: number, kind: string) => ({ placeId: `osm:node/${id}`, categories: [kind, "wikipedia"] });
        const temples = Array.from({ length: 20 }, (_, i) => mk(i, "place_of_worship"));
        const out = rankCandidates(uniquePlaces([...temples, mk(100, "museum"), mk(100, "museum"), null, mk(101, "park")]));
        expect(out.slice(0, 2).map((c: { placeId: string }) => c.placeId)).toEqual(["osm:node/100", "osm:node/101"]);
        expect(out).toHaveLength(2 + MAX_WORSHIP_PER_CITY);
        expect(rankCandidates(Array.from({ length: 500 }, (_, i) => mk(i, "museum")))).toHaveLength(500); // no silent cut
    });

    it("picks the watch cities with the fewest new spots, skipping recent queries", () => {
        const now = new Date("2026-11-16T05:00:00Z");
        const fresh = { Seoul: 24, Tokyo: 51, Singapore: 29 };
        expect(pickCities(list, fresh, {}, now, 3).map((c: { slug: string }) => c.slug)).toEqual(["bangkok", "taipei", "osaka"]);
        expect(pickCities(list, fresh, { bangkok: "2026-11-15", taipei: "2026-11-01" }, now, 3).map((c: { slug: string }) => c.slug))
            .toEqual(["taipei", "osaka", "kyoto"]);
    });

    it("covers every city of lib/cities.ts within a week, not only the watch cities", () => {
        const now = new Date("2026-12-09T04:30:00Z");
        const fresh = Object.fromEntries(["Seoul", "Tokyo", "Singapore", "Bangkok", "Taipei", "Osaka", "Kyoto", "Hong Kong", "Busan", "Kuala Lumpur"].map((n) => [n, 9]));
        const state: Record<string, string> = {};
        const seen = new Set<string>();
        for (let day = 0; day < 7; day++) {
            const date = new Date(now.getTime() + day * 86400000);
            for (const c of pickCities(list, fresh, state, date)) { seen.add(c.slug); state[c.slug] = date.toISOString().slice(0, 10); }
        }
        expect(CITIES_PER_RUN * 7).toBeGreaterThanOrEqual(Object.keys(list).length);
        expect(seen.size).toBe(Object.keys(list).length);
        expect(pickCities(list, fresh, {}, now).map((c: { slug: string }) => c.slug)).not.toContain("seoul");
    });

    it("takes a Korean address from Kakao keyword search only for the same name nearby", () => {
        const seoul = list.seoul;
        const c = { name: "Jogyesa", localName: "조계사" };
        const doc = { place_name: "조계사", distance: "40", road_address_name: "서울 종로구 우정국로 55", address_name: "서울 종로구 견지동 45" };
        expect(kakaoKeywordAddress({ documents: [doc] }, c, seoul)).toBe("서울 종로구 우정국로 55, Seoul, South Korea");
        expect(kakaoKeywordAddress({ documents: [{ ...doc, distance: "900" }] }, c, seoul)).toBe("");
        expect(kakaoKeywordAddress({ documents: [{ ...doc, place_name: "스타벅스" }] }, c, seoul)).toBe("");
        expect(kakaoKeywordAddress({ documents: [doc] }, c, bkk)).toBe("");
    });

    it("finds an existing spot by name within 300 m (English or local name)", () => {
        const c = { name: "Wat Arun", localName: "วัดอรุณราชวราราม", lat: 13.7437, lng: 100.4889 };
        expect(isListed(c, [{ name: "Wat Arun Ratchawararam", lat: 13.7440, lng: 100.4890 }])).toBe(true);
        expect(isListed(c, [{ name: "วัดอรุณราชวราราม", lat: 13.7437, lng: 100.4889 }])).toBe(true);
        expect(isListed(c, [{ name: "Wat Arun", lat: 13.76, lng: 100.4889 }])).toBe(false); // ~1.8 km away
        expect(isListed(c, [{ name: "Wat Pho", lat: 13.7437, lng: 100.4889 }])).toBe(false);
    });

    it("reads the Wikidata id from the categories", () => {
        expect(wikidataId(normalizeOsm(museum, bkk))).toBe("Q1");
        expect(wikidataId({ categories: ["museum"] })).toBeNull();
    });

    it("promotes an OSM row: Wikipedia link is the signal, Commons photo is required, no Google listing row, public rules pass", () => {
        const n = normalizeOsm(museum, bkk);
        const c = { id: "cand-osm", city_slug: n.citySlug, place_id: n.placeId, name: n.name, address: n.address, latitude: n.latitude,
            longitude: n.longitude, maps_url: n.mapsUrl, category_name: n.categoryName, categories: JSON.stringify(n.categories),
            total_score: null, reviews_count: null, recommended_localley_score: 3, source_type: SOURCE_TYPE,
            primary_image_url: "https://commons.wikimedia.org/wiki/File:Bangkok_Folk_Museum.jpg" };
        expect(gateCandidate(c, cities).ok).toBe(true);
        expect(gateCandidate({ ...c, categories: JSON.stringify(["museum"]) }, cities).reject).toBe("weak_signal");
        expect(gateCandidate({ ...c, place_id: "ChIJ-google-place" }, cities).reject).toBe("weak_signal");
        expect(gateCandidate({ ...c, primary_image_url: null }, cities).reject).toBe("no_photo");
        expect(gateCandidate({ ...c, primary_image_url: "https://example.com/x.jpg" }, cities).reject).toBe("no_photo");
        const copy = { nameEn: "Bangkok Folk Museum", descriptionEn: "A small museum.", category: "Culture", subcategories: ["Museum"],
            tipsEn: ["Go early"], bestTimesEn: "Morning", addressEn: "254 Phaya Thai Road, Pathum Wan, Bangkok, Thailand", exactAddress: true, localPercentage: 50 };
        const id = "0b6f6a52-6f0e-4d36-9a54-0d5f6a2b1c3d";
        const sha = "a".repeat(64);
        const photo = { r2Key: `spot-photos/${id}/${sha}.webp`, path: `/media/spot/${id}/${sha}.webp`, licence: "CC BY-SA 4.0",
            author: "Jane Doe", sourceUrl: c.primary_image_url, width: 1600, height: 1067 };
        const bare = buildCandidateRows({ id, c, city: cities.bangkok, copy });
        expect(getPublicSpotQualityIssue({ name: bare.spot.name, address: bare.spot.address_json,
            location: ewkbPoint(bare.spot.longitude, bare.spot.latitude), photos: bare.spot.photos, google_place_id: null })).toBe("missing_real_photo");
        const rows = buildCandidateRows({ id, c, city: cities.bangkok, copy, photo });
        expect(rows.spot.photos).toEqual([photo.path]);
        expect(rows.payload.photos).toEqual([photo.path]);
        expect(rows.listing).toBeNull();
        expect(rows.spot.google_place_id).toBeNull();
        expect(rows.spot.source_urls).toEqual(["https://www.openstreetmap.org/node/123"]);
        const spot = { name: rows.spot.name, address: rows.spot.address_json, location: ewkbPoint(rows.spot.longitude, rows.spot.latitude),
            photos: rows.spot.photos, google_place_id: rows.spot.google_place_id };
        expect(getPublicSpotQualityIssue(spot)).toBeNull();
        expect(listingPlaceFor(spot)).toBeNull();
        expect(inferCityFromAddress(rows.spot.address_json.en)?.name).toBe("Bangkok");
        const statements = candidateStatements(rows);
        const sql = statements.map((s: { sql: string }) => s.sql).join("\n");
        expect(sql).not.toContain("spot_listing_places");
        expect(sql).toContain("INSERT INTO spots");
        expect(sql).toContain("_journal");
        const last = statements.at(-1);
        expect(last.sql).toContain("INSERT INTO spot_photos");
        expect(last.params.slice(0, 2)).toEqual([photo.r2Key, id]);
        expect(last.params).toContain("harvester-osm-p18");
        expect(candidateStatements(bare)).toEqual(insertStatements(bare));
    });
});

describe("OSM candidate insert against the real D1 schema", () => {
    it("stores the row (the source_type CHECK passes), skips a known place_id, and the promoter still sees it as OSM", () => {
        const d1 = new D1Sqlite();
        const dir = path.resolve(__dirname, "../../migrations/app-preview");
        for (const file of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) d1.sqlite.exec(readFileSync(path.join(dir, file), "utf8"));
        d1.sqlite.prepare(`INSERT INTO apify_spot_discovery_runs (id, discovery_date, city_slug, actor_id, actor_run_id, state, max_places, completed_at)
            VALUES ('run1', '2026-11-17', 'osm-multi', 'osm-overpass', 'osm:2026-11-17:run1', 'succeeded', 100, '2026-11-17T04:39:00.000Z')`).run();
        const n = normalizeOsm(museum, bkk);
        const c = { ...n, address: "1 Charoen Krung Rd, Bang Rak, Bangkok, Thailand" };
        const image = "https://commons.wikimedia.org/wiki/File:Bangkok_Folk_Museum.jpg";
        const insert = () => d1.sqlite.prepare(INSERT_CANDIDATE_SQL).all(...candidateParams("run1", c, image));
        expect(insert()).toHaveLength(1);
        expect(insert()).toHaveLength(0); // ON CONFLICT (place_id) DO NOTHING
        const row = d1.sqlite.prepare("SELECT * FROM apify_spot_candidates").get() as Record<string, unknown>;
        expect(row).toMatchObject({ status: "pending", source_type: SOURCE_TYPE, place_id: n.placeId });
        expect(gateCandidate({ ...row, id: "cand-osm" }, cities).ok).toBe(true);
        // A bad row fails loudly instead of being ignored.
        expect(() => d1.sqlite.prepare(INSERT_CANDIDATE_SQL).all(...candidateParams("run1", { ...c, placeId: "osm:node/9", latitude: 999 }, image))).toThrow();
    });
});

describe("overpassElements (busy Overpass answers HTTP 200 with a note)", () => {
  it("returns the elements of a real answer, also an empty one", () => {
    expect(overpassElements('{"version":0.6,"elements":[{"type":"node","id":1}]}')).toEqual({ elements: [{ type: "node", id: 1 }] });
    expect(overpassElements('{"elements":[]}')).toEqual({ elements: [] });
  });
  it("treats an XML/HTML note, a timeout remark or a body without elements as a failure, so the next mirror runs", () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?><osm><remark> runtime error: Query timed out in "query" at line 1 </remark></osm>';
    expect(overpassElements(xml).error).toMatch(/^non-json \(runtime error: Query timed out/);
    expect(overpassElements("<!DOCTYPE html><html><head><title>429 Too Many Requests</title>").error).toBe("non-json (429 Too Many Requests)");
    expect(overpassElements('{"elements":[],"remark":"runtime error: Query run out of memory"}').error).toMatch(/^remark/);
    expect(overpassElements('{"version":0.6}').error).toBe("no elements");
    expect(overpassElements("").error).toBe("non-json (not JSON)");
  });
});

describe("cross-border places (Singapore radius reaches Johor Bahru)", () => {
  const sg = { slug: "singapore", name: "Singapore", country: "Singapore", countryCode: "SG" };
  it("never gives a Malaysian address to a Singapore place", () => {
    expect(reverseAddress({ address: { house_number: "1", road: "Jalan Ibrahim", country_code: "my" } }, sg)).toBe("");
    expect(osmAddress({ "addr:housenumber": "1", "addr:street": "Jalan Ibrahim", "addr:country": "MY" }, sg)).toBe("");
  });
  it("keeps a Singapore address", () => {
    expect(reverseAddress({ address: { house_number: "244", road: "South Bridge Road", suburb: "Chinatown", country_code: "sg" } }, sg))
      .toBe("244 South Bridge Road, Chinatown, Singapore, Singapore");
    expect(osmAddress({ "addr:housenumber": "244", "addr:street": "South Bridge Road", "addr:country": "SG" }, sg)).toBe("244 South Bridge Road, Singapore, Singapore");
  });
});

describe("Singapore postcode addresses (one 6-digit postcode = one building)", () => {
  const sg = { slug: "singapore", name: "Singapore", country: "Singapore", countryCode: "SG" };
  const kl = { slug: "kuala-lumpur", name: "Kuala Lumpur", country: "Malaysia", countryCode: "MY" };
  it("accepts street + 6-digit postcode without a house number, and the promoter calls it exact", () => {
    const fromTags = osmAddress({ "addr:street": "Marina Gardens Drive", "addr:postcode": "018953" }, sg);
    expect(fromTags).toBe("Marina Gardens Drive, 018953, Singapore, Singapore");
    expect(exactAddress(fromTags, sg)).toBe(fromTags);
    const fromNominatim = reverseAddress({ address: { country_code: "sg", road: "Orchard Road", postcode: "238839" } }, sg);
    expect(fromNominatim).toBe("Orchard Road, 238839, Singapore, Singapore");
  });
  it("keeps the house-number form when there is one, and rejects weak postcodes and other countries", () => {
    expect(osmAddress({ "addr:housenumber": "18", "addr:street": "Marina Gardens Drive", "addr:postcode": "018953" }, sg)).toMatch(/^18 Marina Gardens Drive/);
    expect(singaporeAddress("Orchard Road", "2388", sg)).toBe("");
    expect(singaporeAddress("", "238839", sg)).toBe("");
    expect(singaporeAddress("Jalan Ampang", "500000", kl)).toBe("");
    expect(reverseAddress({ address: { country_code: "my", road: "Jalan Ibrahim", postcode: "800000" } }, sg)).toBe("");
  });
});

describe("beauty pass (localley-beauty-spots.md B4a)", () => {
  const tokyo = list.tokyo;
  const sento = { type: "node", id: 777, lat: 35.7128, lon: 139.7966,
    tags: { name: "大黒湯", "name:en": "Daikoku-yu", wikidata: "Q42", amenity: "public_bath",
      "addr:quarter": "Senju", "addr:block_number": "1", "addr:housenumber": "2", "addr:postcode": "120-0034" } };

  it("asks Overpass for wikidata-tagged saunas, bathhouses, cosmetics, massage and salons, never healthcare", () => {
    const q = overpassQuery(tokyo);
    expect(q).toContain('["shop"~"^(cosmetics|beauty|massage)$"][!"healthcare"]');
    expect(q).toContain('["leisure"~"^(sauna)$"][!"healthcare"]');
    expect(q).toContain('["amenity"~"^(public_bath)$"][!"healthcare"]');
    expect(q).not.toMatch(/clinic|hospital/);
  });

  it("keeps a beauty place with a Wikidata item but no Wikipedia article, and tags its signal", () => {
    const n = normalizeOsm(sento, tokyo);
    expect(n).toMatchObject({ placeId: "osm:node/777", name: "Daikoku-yu", categoryName: "public bath" });
    expect(n.categories).toEqual(["public_bath", BEAUTY_SIGNAL, "wikidata:Q42"]);
    expect(wikidataId(n)).toBe("Q42");
    expect(normalizeOsm({ ...sento, tags: { ...sento.tags, "wikipedia:ja": "x" } }, tokyo).categories)
      .toEqual(["public_bath", "wikipedia", BEAUTY_SIGNAL, "wikidata:Q42"]);
  });

  it("drops healthcare-tagged shops and beauty places without Wikidata; other kinds still need Wikipedia", () => {
    expect(normalizeOsm({ ...sento, tags: { ...sento.tags, healthcare: "clinic" } }, tokyo)).toBeNull();
    expect(normalizeOsm({ ...sento, tags: { ...sento.tags, amenity: undefined, shop: "beauty", healthcare: "dermatology" } }, tokyo)).toBeNull();
    expect(normalizeOsm({ ...sento, tags: { ...sento.tags, wikidata: "" } }, tokyo)).toBeNull();
    const noArticle = Object.fromEntries(Object.entries(museum.tags).filter(([k]) => k !== "wikipedia:th"));
    expect(normalizeOsm({ ...museum, tags: noArticle }, bkk)).toBeNull();
  });

  it("ranks beauty places first, before museums and worship", () => {
    const mk = (id: number, kind: string, beauty = false) => ({ placeId: `osm:node/${id}`, categories: [kind, ...(beauty ? [BEAUTY_SIGNAL] : ["wikipedia"])] });
    const out = rankCandidates([mk(1, "place_of_worship"), mk(2, "museum"), mk(3, "sauna", true), mk(4, "park"), mk(5, "cosmetics", true)]);
    expect(out.map((c: { placeId: string }) => c.placeId)).toEqual(["osm:node/3", "osm:node/5", "osm:node/2", "osm:node/4", "osm:node/1"]);
  });

  it("promotes a beauty row: the signal passes the gate, the photo rule stays, the category is forced to Beauty", () => {
    const n = normalizeOsm(sento, tokyo);
    const c = { id: "cand-sento", city_slug: n.citySlug, place_id: n.placeId, name: n.name, address: n.address, latitude: n.latitude,
      longitude: n.longitude, maps_url: n.mapsUrl, category_name: n.categoryName, categories: JSON.stringify(n.categories),
      total_score: null, reviews_count: null, recommended_localley_score: 3, source_type: SOURCE_TYPE,
      primary_image_url: "https://commons.wikimedia.org/wiki/File:Daikoku-yu.jpg" };
    expect(gateCandidate(c, cities).ok).toBe(true);
    expect(gateCandidate({ ...c, primary_image_url: null }, cities).reject).toBe("no_photo");
    expect(gateCandidate({ ...c, categories: JSON.stringify(["public_bath", "wikidata:Q42"]) }, cities).reject).toBe("weak_signal");
    const raw = JSON.stringify({ spots: [{ key: "cand-sento", nameEn: "Daikoku-yu", descriptionEn: "A neighbourhood bathhouse.",
      category: "Culture", subcategories: ["Sento", "Traditional"], addressEn: "Senju 1-2, 120-0034, Tokyo, Japan",
      tipsEn: ["Bring a towel"], bestTimesEn: "Evening", localPercentage: 70 }] });
    const copy = parseCopy(raw, [{ c, city: cities.tokyo }]).get("cand-sento");
    expect(copy.category).toBe("Beauty");
    expect(copy.subcategories[0]).toBe("Spa & bath");
    const museumCopy = parseCopy(raw, [{ c: { ...c, categories: JSON.stringify(["museum", "wikipedia"]) }, city: cities.tokyo }]).get("cand-sento");
    expect(museumCopy.category).toBe("Culture");
  });
});

describe("beauty pass guards (2026-12-12 Tokyo dry run)", () => {
  it("drops every candidate whose photo another candidate shares, keeps unique ones", () => {
    const photo = { a: "Hinode-yu_01.jpg", b: "Hinode-yu_01.jpg", c: "Umeno-yu_01.jpg", d: undefined };
    const list = ["a", "b", "c", "d"].map((id) => ({ id }));
    expect(uniquePhotos(list, (x: { id: keyof typeof photo }) => photo[x.id]).map((x) => x.id)).toEqual(["c"]);
  });

  it("no longer takes hairdressers as beauty places", () => {
    expect(kindOf({ shop: "hairdresser" })).toBeNull();
    expect(kindOf({ amenity: "public_bath" })).toMatchObject({ beauty: true });
  });
});

describe("landmarks without a house number (2026-12-28)", () => {
  const city = (slug: string) => list[slug];
  const rev = (slug: string, cc: string, address: object) => reverseAddress({ address: { country_code: cc, ...address } }, city(slug));

  it("builds road + real postcode, and refuses made-up or missing postcodes", () => {
    expect(rev("siem-reap", "kh", { road: "West Entrance Causeway;Wat Spean Harl", city: "Siem Reap", postcode: "171253" }))
      .toBe("West Entrance Causeway, 171253, Siem Reap, Cambodia");
    expect(rev("siem-reap", "kh", { road: "Grand Circuit / Petit Circuit", village: "ភូមិរហាល", postcode: "171253" }))
      .toBe("Grand Circuit, 171253, Siem Reap, Cambodia");
    for (const postcode of ["200040", "123456", "", undefined]) expect(rev("siem-reap", "kh", { road: "Grand Circuit", postcode })).toBe("");
    expect(rev("siem-reap", "kh", { postcode: "171253" })).toBe("");
    expect(rev("siem-reap", "th", { road: "Grand Circuit", postcode: "171253" })).toBe("");
  });

  it("uses the official Luang Prabang code only inside that district", () => {
    expect(rev("luang-prabang", "la", { road: "Sisavangvong Road", city: "Luang Prabang", postcode: "10554" }))
      .toBe("Sisavangvong Road, 06000, Luang Prabang, Laos");
    expect(rev("luang-prabang", "la", { road: "Road 13", county: "Nan District", postcode: "10554" })).toBe("");
  });

  it("changes nothing for cities without the rule", () => {
    expect(rev("bangkok", "th", { road: "Maha Rat Road", postcode: "10200" })).toBe("");
  });

  it("keeps one of two map objects of the same item", () => {
    const at = (placeId: string, q: string, latitude: number) => ({ placeId, categories: [`wikidata:${q}`], latitude, longitude: 103.9 });
    const out = mergeSameItem([at("a", "Q1", 13.4), at("b", "Q1", 13.401), at("c", "Q1", 13.5), at("d", "Q2", 13.4)]);
    expect(out.map((c: { placeId: string }) => c.placeId)).toEqual(["a", "c", "d"]);
  });

  it("finds a listed landmark whose old pin is 2 km away, not 10 km away", () => {
    const c = { name: "Tirta Empul", localName: "Pura Tirta Empul", latitude: -8.4157, longitude: 115.3153 };
    expect(isListedLandmark(c, [{ name: "Tirta Empul Temple", lat: -8.4337, lng: 115.3153 }])).toBe(true);
    expect(isListedLandmark(c, [{ name: "Tirta Empul Temple", lat: -8.5057, lng: 115.3153 }])).toBe(false);
  });
});

describe("a refused Nominatim lookup (2026-12-28: status 629)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stops after the first refusal and reports it", async () => {
    let lookups = 0;
    const el = (id: number, q: string) => ({ type: "node", id, lat: 13.41 + id / 1000, lon: 103.86, tags: { name: `Temple ${id}`, wikidata: q, wikipedia: "en:T", tourism: "attraction" } });
    vi.stubGlobal("fetch", async (url: string) => {
      const u = String(url);
      if (u.includes("nominatim")) { lookups++; return new Response("blocked", { status: 429 }); }
      if (u.includes("overpass")) return Response.json({ elements: [el(1, "Q1"), el(2, "Q2")] });
      if (u.includes("api.cloudflare.com")) return Response.json({ success: true, result: [{ results: [] }] });
      return Response.json({ entities: Object.fromEntries([1, 2].map((n) => [`Q${n}`, { claims: {
        P18: [{ mainsnak: { datavalue: { value: `T${n}.jpg` } } }],
        P625: [{ mainsnak: { datavalue: { value: { latitude: 13.41 + n / 1000, longitude: 103.86 } } } }] } }])) });
    });
    const out = await run({ city: "siem-reap", log: () => {} });
    expect(out.cities["siem-reap"]).toMatchObject({ withPhoto: 2, exact: 0, error: "nominatim 429" });
    expect(lookups).toBe(1);
  });
});

describe("big cities get past the places we already know (2026-12-30)", () => {
  const dirs: string[] = [];
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

  /** One Bangkok run. Places 1..total; `known` ids are listed already; ids in `noHouse` have no exact address. */
  async function week(dir: string, now: string, o: { total: number; known: Set<number>; noHouse?: (id: number) => boolean; worship?: boolean; status?: number; asked?: number[]; tagged?: boolean; photoFails?: boolean }) {
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout"] });
    const inserted: number[] = [];
    const el = (id: number) => ({ type: "node", id, lat: 13.7 + id / 10000, lon: 100.5, tags: { name: `Place ${id}`, wikidata: `Q${id}`, wikipedia: "en:T",
      ...(o.tagged ? { "addr:housenumber": String(id), "addr:street": "Rama I Road" } : {}),
      ...(o.worship ? { amenity: "place_of_worship" } : { tourism: "museum" }) } });
    vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
      const u = new URL(String(url));
      if (u.host.includes("nominatim")) {
        const id = Math.round((Number(u.searchParams.get("lat")) - 13.7) * 10000);
        o.asked?.push(id);
        if (o.status) return new Response("busy", { status: o.status });
        return Response.json({ address: o.noHouse?.(id) ? { country_code: "th", road: "Rama I Road" } : { country_code: "th", house_number: String(id), road: "Rama I Road" } });
      }
      if (u.host.includes("overpass")) return Response.json({ elements: Array.from({ length: o.total }, (_, i) => el(i + 1)) });
      if (u.host === "api.cloudflare.com") {
        const { sql, params } = JSON.parse(init!.body!);
        let results: object[] = [];
        if (sql.startsWith("SELECT place_id")) results = params.filter((p: string) => o.known.has(Number(p.split("/")[1]))).map((id: string) => ({ id }));
        if (sql.startsWith("INSERT INTO apify_spot_candidates")) { inserted.push(Number(params[2].split("/")[1])); results = [{ id: "x" }]; }
        return Response.json({ success: true, result: [{ results }] });
      }
      if (o.photoFails) return new Response("busy", { status: 429 });
      const ids = u.searchParams.get("ids")!.split("|");
      return Response.json({ entities: Object.fromEntries(ids.map((q) => [q, { claims: { P18: [{ mainsnak: { datavalue: { value: `${q}.jpg` } } }],
        P625: [{ mainsnak: { datavalue: { value: { latitude: 13.7 + Number(q.slice(1)) / 10000, longitude: 100.5 } } } }] } }])) });
    });
    const done = run({ apply: true, city: "bangkok", now: new Date(now), log: () => {}, stateDir: dir });
    await vi.advanceTimersByTimeAsync(3_600_000);
    const out = await done;
    inserted.forEach((id) => o.known.add(id));
    return { stat: out.cities.bangkok, inserted };
  }
  const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), "osm-places-")); dirs.push(d); return d; };
  const upTo = (n: number) => new Set(Array.from({ length: n }, (_, i) => i + 1));

  it("adds new places although the first 200 are known", async () => {
    const { stat, inserted } = await week(tmp(), "2026-12-31T04:30:00Z", { total: 260, known: upTo(200) });
    expect(stat).toMatchObject({ found: 260, fresh: 60, exact: 30, inserted: 30 });
    expect(inserted[0]).toBe(201);
  });

  it("does not ask again for places without an address, until 90 days later", async () => {
    const dir = tmp(), asked: number[] = [], o = { total: 150, known: new Set<number>(), noHouse: (id: number) => id <= 100, asked };
    expect((await week(dir, "2026-12-31T04:30:00Z", o)).inserted).toHaveLength(0); // 90 lookups, all without a house number
    expect(asked).toHaveLength(90);
    expect((await week(dir, "2027-01-07T04:30:00Z", o)).inserted).toHaveLength(30); // the next ones get their turn
    expect(asked.slice(90)[0]).toBe(91);
    asked.length = 0;
    await week(dir, "2027-04-10T04:30:00Z", o);
    expect(asked[0]).toBe(1);
  });

  it("moves on to other temples when six are done", async () => {
    const dir = tmp(), known = upTo(6);
    const { inserted } = await week(dir, "2026-12-31T04:30:00Z", { total: 40, known, worship: true });
    expect(inserted).toEqual([7, 8, 9, 10, 11, 12]);
  });

  it("a refused lookup is not remembered as no address", async () => {
    const dir = tmp(), known = new Set<number>();
    expect((await week(dir, "2026-12-31T04:30:00Z", { total: 5, known, status: 429 })).inserted).toHaveLength(0);
    expect((await week(dir, "2027-01-01T04:30:00Z", { total: 5, known })).inserted).toHaveLength(5);
  });

  it("takes a place whose address was added to the map later", async () => {
    const dir = tmp(), known = new Set<number>();
    expect((await week(dir, "2026-12-31T04:30:00Z", { total: 20, known, noHouse: () => true })).inserted).toHaveLength(0);
    expect((await week(dir, "2027-01-07T04:30:00Z", { total: 20, known, tagged: true })).inserted).toHaveLength(20);
  });

  it("asks a city again the next day when the photo service failed, and saves the state per city", async () => {
    const dir = tmp(), known = new Set<number>();
    await week(dir, "2026-12-31T04:30:00Z", { total: 5, known, photoFails: true });
    expect(JSON.parse(readFileSync(path.join(dir, "osm-discovery.json"), "utf8"))).toEqual({});
    await week(dir, "2027-01-01T04:30:00Z", { total: 5, known });
    expect(JSON.parse(readFileSync(path.join(dir, "osm-discovery.json"), "utf8"))).toEqual({ bangkok: "2027-01-01" });
  });

  it("Korea without the Kakao key is never remembered as no address", () => {
    expect(readFileSync("scripts/discover-osm-places.mjs", "utf8")).toContain('city.countryCode === "KR" && !process.env.KAKAO_REST_API_KEY');
  });
});
