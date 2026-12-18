import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs script module
import { coordsAgree, GROUP_CATEGORY, photoFits, sameAsExisting, seedCandidate, seedQuery, seedSlug, wikidataCoords } from "../../scripts/beauty/seed-candidates.mjs";
// @ts-expect-error untyped .mjs script module
import { gateCandidate, isSeedCandidate } from "../../scripts/promote-candidates.mjs";

const city = { slug: "tokyo", lat: 35.6762, lng: 139.6503 };
const good = {
  name: "Daikoku-yu", name_local: "大黒湯", group: "Spa & bath", address: "3-12-2 Yokokawa, Sumida, Tokyo",
  latitude: 35.7046, longitude: 139.8199, wikidata: "Q123", photo: "https://commons.wikimedia.org/wiki/File:Daikoku-yu_sento.jpg",
  why: "Late-night sento with a rooftop open-air bath.",
  sources: ["https://www.gotokyo.org/en/spot/1", "https://www.timeout.com/tokyo/daikokuyu"],
};

describe("seedCandidate", () => {
  it("builds a seed: candidate row with the two_sources signal and the Commons file page", () => {
    const out = seedCandidate(good, city);
    expect(out.skip).toBeUndefined();
    expect(out.file).toBe("Daikoku-yu sento.jpg");
    expect(out.row.place_id).toBe("seed:tokyo/daikoku-yu");
    expect(out.row.category_name).toBe(GROUP_CATEGORY["Spa & bath"]);
    expect(out.row.categories).toEqual(["beauty", "Spa & bath", "two_sources", "wikidata:Q123", good.sources[1]]);
    expect(out.row.maps_url).toBe(good.sources[0]);
    expect(isSeedCandidate(out.row)).toBe(true);
  });

  it.each([
    [{ name: "" }, "no_name"],
    [{ group: "Clinics" }, "group"],
    [{ name: "Gangnam Dermatology Clinic" }, "clinic"],
    [{ latitude: 0, longitude: 0 }, "coords"],
    [{ latitude: 34.69, longitude: 135.5 }, "outside_city"],
    [{ address: "Yokokawa, Sumida" }, "address"],
    [{ sources: ["https://a.com/1", "https://www.a.com/2"] }, "sources"],
    [{ sources: ["https://a.com/1", "http://b.com/2"] }, "sources"],
    [{ photo: "https://example.com/x.jpg" }, "no_photo"],
  ])("skips %o as %s", (patch, reason) => {
    expect(seedCandidate({ ...good, ...patch }, city).skip).toBe(reason);
  });

  it("makes stable ascii slugs", () => {
    expect(seedSlug("Café Ōedo — Onsen!")).toBe("cafe-oedo-onsen");
  });
});

describe("photoFits", () => {
  const row = seedCandidate(good, city).row;
  it("accepts a file whose GPS is within 1 km and rejects one farther away", () => {
    expect(photoFits("x.jpg", { GPSLatitude: { value: "35.7050" }, GPSLongitude: { value: "139.8200" } }, row)).toBe(true);
    expect(photoFits("Daikoku-yu.jpg", { GPSLatitude: { value: "35.72" }, GPSLongitude: { value: "139.82" } }, row)).toBe(false);
  });
  it("without GPS needs a name word or the local name in the title", () => {
    expect(photoFits("Daikoku-yu_sento.jpg", {}, row)).toBe(true);
    expect(photoFits("大黒湯_2019.jpg", {}, row)).toBe(true);
    expect(photoFits("Sumida_street_2019.jpg", {}, row)).toBe(false);
  });
});

describe("sameAsExisting", () => {
  const row = { name: "Spa LaQua", name_local: "スパ ラクーア" };
  it("matches a shared distinctive word or the compact name", () => {
    expect(sameAsExisting(row, ["LaQua Tokyo Dome City"])).toBe(true);
    expect(sameAsExisting(row, ["スパラクーア"])).toBe(true);
  });
  it("ignores generic words like spa, onsen or a city name", () => {
    expect(sameAsExisting(row, ["Tokyo Dome Spa Hotel"])).toBe(false);
    expect(sameAsExisting({ name: "Funaoka Onsen", name_local: "" }, ["Kurama Onsen"])).toBe(false);
  });
  it("needs more than one shared district word when both names have other words (OD1b)", () => {
    const olive = { name: "Olive Young Myeongdong Town", name_local: "올리브영 명동타운" };
    expect(sameAsExisting(olive, ["Myeongdong Gyoja", "Myeong-dong Cathedral"])).toBe(false);
    expect(sameAsExisting(olive, ["Olive Young Myeongdong Flagship"])).toBe(true);
    expect(sameAsExisting(olive, ["올리브영 명동타운"])).toBe(true);
    expect(sameAsExisting({ name: "Dragon Hill Spa", name_local: "" }, ["Dragon Hill Spa & Resort"])).toBe(true);
    expect(sameAsExisting({ name: "SPAREX Dongdaemun", name_local: "" }, ["Sparex"])).toBe(true);
  });
});

describe("gateCandidate with seed rows", () => {
  const cities = { tokyo: city };
  const row = { ...seedCandidate(good, city).row, categories: JSON.stringify(seedCandidate(good, city).row.categories) };
  it("passes with two_sources and a Commons photo", () => {
    expect(gateCandidate(row, cities).ok).toBe(true);
  });
  it("needs the two_sources signal and a Commons file page", () => {
    expect(gateCandidate({ ...row, categories: '["beauty"]' }, cities).reject).toBe("weak_signal");
    expect(gateCandidate({ ...row, primary_image_url: "https://example.com/a.jpg" }, cities).reject).toBe("no_photo");
  });
});

describe("general seed mode (sparse cities)", () => {
  const danang = { slug: "da-nang", lat: 16.0544, lng: 108.2022 };
  const han = {
    name: "Han Market", name_local: "Chợ Hàn", category: "Market", localness: 4,
    address: "119 Tran Phu, Hai Chau, Da Nang, Vietnam", latitude: 16.0683, longitude: 108.2242, wikidata: "Q10833222",
    photo: "https://commons.wikimedia.org/wiki/File:Han_Market_Da_Nang.jpg", why: "Covered market for dried goods and fabric.",
    sources: ["https://danangfantasticity.com/en/han-market", "https://en.wikipedia.org/wiki/Han_Market"],
  };

  it("builds a non-beauty seed row with the researched category and localness score", () => {
    const out = seedCandidate(han, danang, { general: true });
    expect(out.skip).toBeUndefined();
    expect(out.row.place_id).toBe("seed:da-nang/han-market");
    expect(out.row.category_name).toBe("market");
    expect(out.row.score).toBe(4);
    expect(out.row.categories).toEqual(["market", "two_sources", "wikidata:Q10833222", han.sources[1]]);
    expect(out.row.categories).not.toContain("beauty");
    const gate = gateCandidate({ ...out.row, categories: JSON.stringify(out.row.categories) },
      { "da-nang": { ...danang, name: "Da Nang" } });
    expect(gate.ok).toBe(true);
  });

  it("needs a category, clamps the score to 3-5 and keeps the beauty mode strict", () => {
    expect(seedCandidate({ ...han, category: "" }, danang, { general: true }).skip).toBe("category");
    expect(seedCandidate({ ...han, localness: 9 }, danang, { general: true }).row.score).toBe(3);
    expect(seedCandidate(han, danang).skip).toBe("group");
  });

  it("checks the seed coordinates against Wikidata P625", () => {
    const entity = (lat: number, lng: number) => ({ claims: { P625: [{ mainsnak: { datavalue: { value: { latitude: lat, longitude: lng } } } }] } });
    const row = seedCandidate(han, danang, { general: true }).row;
    expect(wikidataCoords(entity(16.068, 108.224))).toEqual({ lat: 16.068, lng: 108.224 });
    expect(wikidataCoords({ claims: {} })).toBeNull();
    expect(coordsAgree(row, wikidataCoords(entity(16.068, 108.224)))).toBe(true);
    expect(coordsAgree(row, wikidataCoords(entity(16.10, 108.25)))).toBe(false);
    expect(coordsAgree(row, null)).toBe(true);
  });

it("stores name_local and why in discovery_query for the promoter", () => {
  const row = { name_local: "大黒湯", why: "A neighbourhood sento" };
  expect(JSON.parse(seedQuery(row, true))).toEqual({ list: "city seed list", name_local: "大黒湯", why: "A neighbourhood sento" });
  expect(JSON.parse(seedQuery({ name_local: "", why: "" }, false))).toEqual({ list: "beauty seed list" });
});
});
