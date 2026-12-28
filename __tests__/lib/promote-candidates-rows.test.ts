import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_CITIES as APP_CITIES, inferCityFromAddress } from "@/lib/cities";
import { ewkbPoint } from "@/lib/app-data/ewkb";
import { listingPlaceFor } from "@/lib/spots/listing-place";
import { getPublicSpotQualityIssue, PUBLIC_SPOT_VISIBILITY_CACHE_VERSION } from "@/lib/spots/public-quality";
// The promoter writes over the D1 REST API (outside the facade write hook): this runs the app's real rules on its rows.
// @ts-expect-error plain ESM script without types
import { buildCandidateRows, buildCopyPrompt, localNameEntry, sourceUrls, exactAddress, singaporeFallback, verifiedSeedFallback, landmarkFallback, gateCandidate, parseCities, parseCopy, WATCH_CITIES, watchLine } from "../../scripts/promote-candidates.mjs";

const cities = parseCities(readFileSync("lib/cities.ts", "utf8"));
const candidate = {
    id: "cand-1", city_slug: "chiang-mai", place_id: "ChIJ3eN5h7Y62jARt9yJ0bm_h1o", name: "ร้านข้าวซอยแม่มณี", address: "91 ถ. ศรีภูมิ ตำบลศรีภูมิ เมือง เชียงใหม่ 50200",
    latitude: 18.7952, longitude: 98.9882, maps_url: "https://www.google.com/maps/place/?q=place_id:ChIJ3eN5h7Y62jARt9yJ0bm_h1o", category_name: "Thai restaurant",
    categories: JSON.stringify(["Thai restaurant", "Noodle shop"]), total_score: 4.6, reviews_count: 812, recommended_localley_score: 4, source_type: "map_discovery",
    primary_image_url: "https://lh3.googleusercontent.com/p/AF1Qip-example",
};
const copy = {
    nameEn: "Khao Soi Mae Manee", descriptionEn: "A khao soi shop.", category: "Food", subcategories: ["Thai"], tipsEn: ["Go early"],
    bestTimesEn: "Lunch", addressEn: "91 Sri Poom Rd, Si Phum, Chiang Mai, Thailand", exactAddress: true, localPercentage: 60,
};

describe("candidate promoter", () => {
    it("parses every city of lib/cities.ts", () => {
        expect(Object.keys(cities).sort()).toEqual(APP_CITIES.map((c) => c.slug).sort());
        for (const c of APP_CITIES) expect(cities[c.slug]).toMatchObject({ name: c.name, country: c.country, lat: c.center.lat, lng: c.center.lng });
    });

    it("builds rows the app shows publicly, without a stored Google photo", () => {
        const rows = buildCandidateRows({ c: candidate, city: cities["chiang-mai"], copy });
        const spot = { name: rows.spot.name, address: rows.spot.address_json, location: ewkbPoint(rows.spot.longitude, rows.spot.latitude),
            photos: rows.spot.photos, google_place_id: rows.spot.google_place_id };
        expect(getPublicSpotQualityIssue(spot)).toBeNull();
        expect(rows.spot.city).toBe("Chiang Mai");
        expect(rows.spot.city).toBe(inferCityFromAddress(rows.spot.address_json.en)?.name);
        expect(rows.spot.visibility_version).toBe(PUBLIC_SPOT_VISIBILITY_CACHE_VERSION);
        expect(rows.spot.photos).toEqual([]);
        expect(JSON.stringify(rows)).not.toContain("googleusercontent");
        expect(listingPlaceFor(spot)).toEqual({ placeId: rows.listing.place_id, source: rows.listing.source });
        expect(rows.spot.localley_score).toBe(4);
    });

    it("gates city distance, signal, hotels and duplicates", () => {
        expect(gateCandidate(candidate, cities).ok).toBe(true);
        expect(gateCandidate({ ...candidate, city_slug: "atlantis" }, cities).reject).toBe("unknown_city");
        expect(gateCandidate({ ...candidate, latitude: 13.75, longitude: 100.5 }, cities).reject).toBe("outside_city");
        expect(gateCandidate({ ...candidate, reviews_count: 12 }, cities).reject).toBe("weak_signal");
        expect(gateCandidate({ ...candidate, total_score: 3.9 }, cities).reject).toBe("weak_signal");
        expect(gateCandidate({ ...candidate, category_name: "Hotel" }, cities).reject).toBe("hotel");
        expect(gateCandidate({ ...candidate, category_name: "Plastic surgery clinic" }, cities).reject).toBe("clinic_register");
        expect(gateCandidate({ ...candidate, name: "압구정 피부과" }, cities).reject).toBe("clinic_register");
        expect(gateCandidate({ ...candidate, category_name: "Day spa" }, cities).ok).toBe(true);
        expect(gateCandidate(candidate, cities, { listed: true }).reject).toBe("duplicate");
        expect(gateCandidate(candidate, cities, { nearby: ["ร้านข้าวซอยแม่มณี (Old City)"] }).reject).toBe("duplicate");
        expect(gateCandidate(candidate, cities, { nearby: ["Wat Phra Singh"] }).ok).toBe(true);
    });

    it("accepts only exact addresses that end with the city and country", () => {
        const items = [{ c: candidate, city: cities["chiang-mai"] }];
        const raw = (addressEn: string) => JSON.stringify({ spots: [{ ...copy, key: "cand-1", addressEn }] });
        expect(parseCopy(raw(copy.addressEn), items).get("cand-1")?.exactAddress).toBe(true);
        expect(parseCopy(raw("Si Phum, Chiang Mai, Thailand"), items).get("cand-1")?.exactAddress).toBe(false);
        expect(parseCopy(raw("91 Sri Poom Rd, Si Phum, Bangkok, Thailand"), items).get("cand-1")?.exactAddress).toBe(false);
        expect(parseCopy("not json", items).size).toBe(0);
    });

    it("accepts 3-part street addresses and appends a missing country", () => {
        const jeju = cities.jeju;
        expect(exactAddress("115-2 Tapdong-ro, Jeju, South Korea", jeju)).toBe("115-2 Tapdong-ro, Jeju, South Korea");
        expect(exactAddress("20 Tapdong-ro, Jeju", jeju)).toBe("20 Tapdong-ro, Jeju, South Korea");
        expect(exactAddress("Tapdong-ro, Jeju, South Korea", jeju)).toBe("");
        expect(exactAddress("Jeju, South Korea", jeju)).toBe("");
        expect(exactAddress("20 Tapdong-ro, Seogwipo, South Korea", jeju)).toBe("");
        expect(exactAddress("Asakusa 2-1, Taito, 111-0032, Tokyo, Japan", cities.tokyo)).toBe("Asakusa 2-1, Taito, 111-0032, Tokyo, Japan");
        const items = [{ c: { ...candidate, city_slug: "jeju" }, city: jeju }];
        const copyOf = parseCopy(JSON.stringify({ spots: [{ ...copy, key: "cand-1", addressEn: "20 Tapdong-ro, Jeju" }] }), items).get("cand-1");
        expect(copyOf).toMatchObject({ exactAddress: true, addressEn: "20 Tapdong-ro, Jeju, South Korea" });
        expect(inferCityFromAddress(copyOf!.addressEn)?.name).toBe("Jeju");
    });

    it("keeps a Wikidata-verified seed address when the copy model blanks a numbered road", () => {
        const city = { ...cities.tokyo, name: "Siem Reap", country: "Cambodia" };
        const seed = { ...candidate, place_id: "seed:siem-reap:old-market", address: "2 Thnou Street, Siem Reap, Cambodia",
            categories: JSON.stringify(["Market", "two_sources", "wikidata:Q123", "https://example.org"]) };
        expect(verifiedSeedFallback(seed, city)).toBe("2 Thnou Street, Siem Reap, Cambodia");
        expect(verifiedSeedFallback({ ...seed, categories: JSON.stringify(["Market", "two_sources"]) }, city)).toBe("");
        expect(verifiedSeedFallback({ ...seed, place_id: "osm:node/1" }, city)).toBe("");
        expect(verifiedSeedFallback({ ...seed, address: "Pub Street, Siem Reap, Cambodia" }, city)).toBe("");
        expect(verifiedSeedFallback({ ...seed, address: "2 Thnou Street, Phnom Penh, Cambodia" }, city)).toBe("");
        const copyOf = parseCopy(JSON.stringify({ spots: [{ ...copy, key: "cand-1", addressEn: "" }] }), [{ c: seed, city }]).get("cand-1");
        expect(copyOf).toMatchObject({ exactAddress: true, addressEn: "2 Thnou Street, Siem Reap, Cambodia" });
    });

    it("keeps an OSM landmark's road + real postcode when the copy model blanks it", () => {
        const city = cities["siem-reap"], address = "Elephant Path, 171253, Siem Reap, Cambodia";
        const c = { ...candidate, city_slug: "siem-reap", place_id: "osm:way/1", address, categories: JSON.stringify(["attraction", "wikipedia", "wikidata:Q1"]) };
        expect(landmarkFallback(c, city)).toBe(address);
        expect(landmarkFallback({ ...c, address: "Elephant Path, 123456, Siem Reap, Cambodia" }, city)).toBe("");
        expect(landmarkFallback({ ...c, address: "171253, Siem Reap, Cambodia" }, city)).toBe("");
        expect(landmarkFallback({ ...c, place_id: "ChIJx" }, city)).toBe("");
        expect(landmarkFallback({ ...c, categories: "[]" }, city)).toBe("");
        const out = parseCopy(JSON.stringify({ spots: [{ ...copy, key: "cand-1", addressEn: "" }] }), [{ c, city }]).get("cand-1");
        expect(out).toMatchObject({ exactAddress: true, addressEn: address });
    });

    it("keeps a Singapore street + 6-digit postcode address when the copy model blanks it", () => {
        const sg = cities.singapore;
        expect(sg).toMatchObject({ name: "Singapore", country: "Singapore" });
        expect(singaporeFallback("Orchard Road, 238832, Singapore, Singapore", sg)).toBe("Orchard Road, 238832, Singapore, Singapore");
        expect(singaporeFallback("Orchard Road, 2388, Singapore, Singapore", sg)).toBe("");
        expect(singaporeFallback("238832, Singapore, Singapore", sg)).toBe("");
        expect(singaporeFallback("Jalan Ibrahim, 80000, Johor Bahru, Malaysia", sg)).toBe("");
        expect(singaporeFallback("Orchard Road, 238832, Singapore, Singapore", cities.tokyo)).toBe("");
        const c = { ...candidate, city_slug: "singapore", address: "Orchard Road, 238832, Singapore, Singapore" };
        const items = [{ c, city: sg }];
        const copyOf = parseCopy(JSON.stringify({ spots: [{ ...copy, key: "cand-1", addressEn: "" }] }), items).get("cand-1");
        expect(copyOf).toMatchObject({ exactAddress: true, addressEn: "Orchard Road, 238832, Singapore, Singapore" });
        const parkOnly = parseCopy(JSON.stringify({ spots: [{ ...copy, key: "cand-1", addressEn: "" }] }),
            [{ c: { ...c, address: "Pasir Ris Park, Singapore" }, city: sg }]).get("cand-1");
        expect(parkOnly?.exactAddress).toBe(false);
    });

    it("alerts on a watched city without new spots or a long queue, else stays silent", () => {
        const all = Object.fromEntries(WATCH_CITIES.map((c: string) => [c, 3]));
        for (const c of WATCH_CITIES) expect(cities[Object.keys(cities).find((k) => cities[k].name === c)!]).toBeTruthy();
        expect(watchLine(all, 50)).toBe("");
        expect(watchLine({ ...all, Tokyo: 0, Busan: undefined }, 12)).toBe("Localley new places: 0 new spots in 14 days: Tokyo, Busan.");
        expect(watchLine(all, 51)).toBe("Localley new places: 51 candidates pending (max 50).");
    });

    it("keeps the local name under its language key, every source and the researched why", () => {
        const thai = buildCandidateRows({ c: candidate, city: cities["chiang-mai"], copy });
        expect(thai.spot.name).toEqual({ en: "Khao Soi Mae Manee", th: "ร้านข้าวซอยแม่มณี" });
        expect(thai.payload.name).toEqual(thai.spot.name);
        const seed = { ...candidate, id: "cand-seed", city_slug: "siem-reap", place_id: "seed:siem-reap/wat-bo", name: "Wat Bo",
            maps_url: "https://www.wikidata.org/wiki/Q123", categories: JSON.stringify(["temple", "two_sources", "wikidata:Q123", "https://example.org/wat-bo", "https://www.wikidata.org/wiki/Q123"]),
            discovery_query: JSON.stringify({ list: "city seed list", name_local: "វត្តបូព៌", why: "Old murals of the Reamker" }) };
        const rows = buildCandidateRows({ c: seed, city: cities["siem-reap"], copy: { ...copy, nameEn: "Wat Bo" } });
        expect(rows.spot.name).toEqual({ en: "Wat Bo", km: "វត្តបូព៌" });
        expect(rows.spot.source_urls).toEqual(["https://www.wikidata.org/wiki/Q123", "https://example.org/wat-bo"]);
        expect(sourceUrls({ maps_url: null, categories: "not json" })).toEqual([]);
        const prompt = buildCopyPrompt([{ c: seed, city: cities["siem-reap"] }]);
        expect(prompt).toContain("Old murals of the Reamker");
        expect(prompt).toContain("វត្តបូព៌");
        expect(prompt).not.toContain("https://example.org");
        // older seed rows hold plain text in discovery_query: no extras, no crash
        expect(buildCandidateRows({ c: { ...seed, discovery_query: "city seed list" }, city: cities["siem-reap"], copy: { ...copy, nameEn: "Wat Bo" } }).spot.name).toEqual({ en: "Wat Bo" });
    });

    it("picks the language key by script and country, never for a plain English copy", () => {
        expect(localNameEntry("하늘공원", "Haneul Park", "South Korea")).toEqual(["ko", "하늘공원"]);
        expect(localNameEntry("首里城", "Shuri Castle", "Japan")).toEqual(["ja", "首里城"]);
        expect(localNameEntry("基隆廟口夜市", "Miaokou Night Market", "Taiwan")).toEqual(["zh-TW", "基隆廟口夜市"]);
        expect(localNameEntry("ວັດຊຽງທອງ", "Wat Xieng Thong", "Laos")).toEqual(["lo", "ວັດຊຽງທອງ"]);
        expect(localNameEntry("Chợ Hàn", "Han Market", "Vietnam")).toEqual(["vi", "Chợ Hàn"]);
        expect(localNameEntry("Han Market", "Han Market", "Vietnam")).toBeNull();
        expect(localNameEntry("Pantai Kerachut", "Kerachut Beach", "Malaysia")).toEqual(["ms", "Pantai Kerachut"]);
        expect(localNameEntry("Kerachut Beach", "Kerachut Beach", "Malaysia")).toBeNull();
        expect(localNameEntry("Fort Santiago", "Fort Santiago", "Philippines")).toBeNull();
        expect(localNameEntry("", "X", "Thailand")).toBeNull();
    });
});
