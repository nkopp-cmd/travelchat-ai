import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BeautySubFilter } from "@/components/spots/beauty-sub-filter";
import {
    BEAUTY_GROUPS,
    beautyGroup,
    BEAUTY_GROUP_SLUGS,
    beautyGroupOfSpot,
    beautySubcategories,
    beautySubFilterOptions,
    DEFAULT_BEAUTY_GROUPS,
    isClinicSpot,
    isClinicText,
} from "@/lib/spots/beauty-category.mjs";
import { mapApifyCategory } from "@/lib/apify-spot-discovery";
import { pinTone } from "@/lib/spots/pin-clusters";

// [place name or maps category, expected group] in en, ko, ja, zh, th, vi.
const CASES: Array<[string, string | null]> = [
    // Spa & bath
    ["Day spa", "Spa & bath"],
    ["Thai massage therapist", "Spa & bath"],
    ["Foot massage parlor", "Spa & bath"],
    ["Public bathhouse", "Spa & bath"],
    ["Dragon Hill Spa jjimjilbang", "Spa & bath"],
    ["Siloam Sauna", "Spa & bath"],
    ["스파레이 찜질방", "Spa & bath"],
    ["Daikoku-yu sento", "Spa & bath"],
    ["大黒湯 銭湯", "Spa & bath"],
    ["Head spa Ginza", "Spa & bath"],
    ["Health Land Spa & Massage", "Spa & bath"],
    ["นวดแผนไทย วัดโพธิ์", "Spa & bath"],
    ["สปา สุขุมวิท", "Spa & bath"],
    ["足底按摩 中山", "Spa & bath"],
    // Beauty services
    ["Hair salon", "Beauty services"],
    ["Nail salon", "Beauty services"],
    ["Lash & brow studio", "Beauty services"],
    ["Personal color analysis studio", "Beauty services"],
    ["준오헤어 미용실", "Beauty services"],
    ["네일 아트 홍대", "Beauty services"],
    ["表参道 美容室", "Beauty services"],
    ["銀座 エステ", "Beauty services"],
    ["Beauty salon", "Beauty services"],
    // Cosmetics
    ["Cosmetics store", "Cosmetics"],
    ["Olive Young Myeongdong Flagship", "Cosmetics"],
    ["올리브영 성수", "Cosmetics"],
    ["화장품 가게", "Cosmetics"],
    ["Matsumoto Kiyoshi Shinjuku", "Cosmetics"],
    ["@cosme TOKYO コスメ", "Cosmetics"],
    ["Watsons Siam Paragon", "Cosmetics"],
    ["K-beauty concept store", "Cosmetics"],
    // Clinics
    ["Plastic surgery clinic", "Clinics"],
    ["Gangnam aesthetic clinic", "Clinics"],
    ["Dermatology clinic", "Clinics"],
    ["압구정 성형외과", "Clinics"],
    ["청담 피부과", "Clinics"],
    ["銀座 美容外科", "Clinics"],
    ["新宿 皮膚科", "Clinics"],
    ["台北 醫美 診所", "Clinics"],
    ["คลินิกความงาม สยาม", "Clinics"],
    ["Thẩm mỹ viện Sài Gòn", "Clinics"],
    // Out of scope: hospitals, general clinics, natural hot springs, words that only contain a beauty term
    ["整形外科 クリニック", null],
    ["Bumrungrad International Hospital", null],
    ["Dental clinic", null],
    ["Beitou hot spring park", null],
    ["Onsen town walk", null],
    ["Splash water park", null],
    ["Brown bear cafe", null],
    ["Fried chicken restaurant", null],
];

describe("beautyGroup", () => {
    it.each(CASES)("%s -> %s", (text, group) => {
        expect(beautyGroup(text)).toBe(group);
    });

    it("covers every group and keeps clinics out of the default view", () => {
        expect(new Set(CASES.map(([, group]) => group).filter(Boolean))).toEqual(new Set(BEAUTY_GROUPS));
        expect(DEFAULT_BEAUTY_GROUPS).not.toContain("Clinics");
    });

    it("tells clinics from other beauty spots", () => {
        expect(isClinicText("성형외과")).toBe(true);
        expect(isClinicText("Olive Young")).toBe(false);
        expect(isClinicSpot({ category: "Beauty", subcategories: ["Clinics"] })).toBe(true);
        expect(isClinicSpot({ category: "Beauty", subcategories: ["Spa & bath"] })).toBe(false);
    });
});

describe("beautySubcategories", () => {
    it("puts the group first and keeps two model tags", () => {
        expect(beautySubcategories("Beauty", "Day spa", ["Massage", "Relax", "Couples"])).toEqual(["Spa & bath", "Massage", "Relax"]);
    });

    it("leaves other categories alone and rejects clinics in any category", () => {
        expect(beautySubcategories("Food", "Restaurant", ["Noodles"])).toEqual(["Noodles"]);
        expect(beautySubcategories("Beauty", "피부과", ["Skin"])).toBeNull();
        expect(beautySubcategories("Shopping", "Plastic surgery clinic", ["Gangnam"])).toBeNull();
    });
});

describe("intake mapping", () => {
    it("maps beauty maps categories before shop/store, but a mall with a beauty tag stays Shopping", () => {
        expect(mapApifyCategory("Cosmetics store", [])).toBe("Beauty");
        expect(mapApifyCategory("Day spa", [])).toBe("Beauty");
        expect(mapApifyCategory("Nail salon", ["Store"])).toBe("Beauty");
        expect(mapApifyCategory("Shopping mall", ["Spa", "Cosmetics store"])).toBe("Shopping");
    });

    it("gives Beauty and its aliases the beauty pin tone", () => {
        for (const value of ["Beauty", " beauty ", "Spa", "Wellness", "Massage", "Cosmetics"]) {
            expect(pinTone(value)).toBe("beauty");
        }
    });
});

describe("B7 Beauty landing", async () => {
  const landing = await import("@/lib/seo/category-landing");
  const { pageEntries } = await import("@/lib/seo/sitemap");

  it("is one URL per city: Beauty, page 1, no other filter", () => {
    expect(landing.isBeautyLandingRequest({ city: "seoul", category: "Beauty" })).toBe(true);
    expect(landing.isBeautyLandingRequest({ city: "seoul", category: "Beauty", view: "map", page: "1" })).toBe(true);
    expect(landing.isBeautyLandingRequest({ category: "Beauty" })).toBe(false);
    expect(landing.isBeautyLandingRequest({ city: "seoul", category: "Food" })).toBe(false);
    expect(landing.isBeautyLandingRequest({ city: "seoul", category: "Beauty", page: "2" })).toBe(false);
    expect(landing.isBeautyLandingRequest({ city: "seoul", category: "Beauty", score: "5" })).toBe(false);
    expect(landing.beautyLandingPath("seoul")).toBe("/spots/city/seoul?category=Beauty");
  });

  it("titles Korean cities with K-beauty, others with beauty shops", () => {
    expect(landing.beautyLandingTitle({ name: "Seoul", countryCode: "KR" })).toBe("Spas, massage & K-beauty shopping in Seoul");
    expect(landing.beautyLandingTitle({ name: "Bangkok", countryCode: "TH" })).toBe("Spas, massage & beauty shops in Bangkok");
    expect(landing.countBeautyEntries([{ category: "Beauty" }, { category: "Food" }, { category: "Beauty" }])).toBe(2);
  });

  it("Push OD1: Clinics rows never count toward the landing minimum", () => {
    const clinics = Array.from({ length: 5 }, () => ({ category: "Beauty", clinic: true }));
    expect(landing.countBeautyEntries(clinics)).toBe(0);
    expect(landing.countBeautyEntries([...clinics, { category: "Beauty" }])).toBe(1);
    expect(landing.beautyLandingLink({ category: "Beauty" }, { slug: "seoul", name: "Seoul" }, clinics)).toBeNull();
  });

  it("keeps the meta description inside the 50-170 char seo-check window (push NZ2)", () => {
    for (const [name, count] of [["Seoul", 5], ["Tokyo", 10], ["Ho Chi Minh City", 999], ["Kuala Lumpur", 120]] as const) {
      const text = landing.beautyLandingDescription(name, count);
      expect(text.length).toBeGreaterThanOrEqual(50);
      expect(text.length).toBeLessThanOrEqual(170);
    }
  });

  it("builds the FAQ only from our rows and never counts clinics", () => {
    const spots = [
      { name: "Dragon Hill Spa", category: "Beauty", subcategories: ["Spa & bath"], areaName: "Yongsan" },
      { name: "Olive Young Myeongdong", category: "Beauty", subcategories: ["Cosmetics"], areaName: "Myeongdong" },
      { name: "Nail Bar", category: "Beauty", subcategories: [], areaName: "Myeongdong" },
      { name: "Skin Clinic", category: "Beauty", subcategories: ["Clinics"], areaName: "Gangnam" },
    ];
    const faq = landing.beautyLandingFaq("Seoul", 4, spots);
    expect(faq[0].answer).toBe("4 right now: 1 spas, bathhouses and massage places, 1 hair, nail and beauty salons and 1 cosmetics and beauty shops.");
    expect(faq[1].answer).toBe("Myeongdong, Gangnam and Yongsan have the most of the spots on this page.");
    expect(faq.at(-1)?.question).toContain("clinics");
    // A partial page (more spots than shown) gives the total only; no area data drops the area question.
    const partial = landing.beautyLandingFaq("Seoul", 9, spots.map((spot) => ({ ...spot, areaName: undefined })));
    expect(partial.map((item) => item.answer)[0]).toMatch(/^9 right now, from spas/);
    expect(partial).toHaveLength(2);
  });

  it("lists a qualified landing in the sitemap next to its hub", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, lastmod: "2026-12-01", hub: "Seoul", indexable: true }));
    const locs = pageEntries(rows, [], ["seoul"]).map((entry) => entry.loc);
    expect(locs).toContain("https://www.localley.io/spots/city/seoul?category=Beauty");
    expect(pageEntries(rows, []).map((entry) => entry.loc).some((loc) => loc.includes("category="))).toBe(false);
  });

  it("links a Beauty spot to its city landing only when the landing qualifies (push OA1)", () => {
    const tokyo = { slug: "tokyo", name: "Tokyo" };
    const five = Array.from({ length: 5 }, () => ({ category: "Beauty" }));
    expect(landing.beautyLandingLink({ category: "Beauty" }, tokyo, [...five, { category: "Food" }]))
      .toEqual({ href: "/spots/city/tokyo?category=Beauty", label: "More spas & beauty in Tokyo" });
    expect(landing.beautyLandingLink({ category: "Beauty" }, tokyo, five.slice(1))).toBeNull();
    expect(landing.beautyLandingLink({ category: "Food" }, tokyo, five)).toBeNull();
    expect(landing.beautyLandingLink({ category: "Beauty" }, null, five)).toBeNull();
  });
});

describe("B5 list sub-filter", () => {
    it("reads the tagged group first, then keywords, then falls back to Beauty services", () => {
        expect(beautyGroupOfSpot({ name: "Somewhere", subcategories: ["Spa & bath", "Sauna"] })).toBe("Spa & bath");
        expect(beautyGroupOfSpot({ name: "Olive Young Myeongdong", subcategories: [] })).toBe("Cosmetics");
        expect(beautyGroupOfSpot({ name: "Unnamed", subcategories: null })).toBe("Beauty services");
    });

    it("lists the default groups present, in order, with counts; clinics never get a chip", () => {
        const opts = beautySubFilterOptions([
            { name: "A", subcategories: ["Cosmetics"] },
            { name: "B", subcategories: ["Spa & bath"] },
            { name: "C", subcategories: ["Spa & bath"] },
            { name: "D", subcategories: ["Clinics"] },
        ]);
        expect(opts).toEqual([
            { group: "Spa & bath", slug: "spa", count: 2 },
            { group: "Cosmetics", slug: "cosmetics", count: 1 },
        ]);
        expect(opts.map((o) => o.group)).not.toContain("Clinics");
    });

    it("hides the row when fewer than 2 groups are present", () => {
        expect(beautySubFilterOptions([{ name: "A", subcategories: ["Spa & bath"] }])).toEqual([]);
        expect(beautySubFilterOptions([])).toEqual([]);
    });

    it("every group has a unique CSS-safe slug", () => {
        const slugs = BEAUTY_GROUPS.map((g) => BEAUTY_GROUP_SLUGS[g]);
        expect(new Set(slugs).size).toBe(BEAUTY_GROUPS.length);
        for (const slug of slugs) expect(slug).toMatch(/^[a-z]+$/);
    });

    it("renders radio chips with an All default and nothing for a one-group page", () => {
        const html = renderToStaticMarkup(createElement(BeautySubFilter, { spots: [
            { name: "A", subcategories: ["Spa & bath"] },
            { name: "B", subcategories: ["Cosmetics"] },
        ] }));
        expect(html).toContain('data-testid="beauty-sub-filter"');
        expect(html).toMatch(/<input[^>]*value="all"[^>]*checked=""|<input[^>]*checked=""[^>]*value="all"/);
        expect(html).toContain('value="spa"');
        expect(html).toContain('value="cosmetics"');
        expect(html).not.toContain("<script");
        // Push NZ2: axe color-contrast failed on the count inside the checked (primary) chip; no faded count text.
        expect(html).not.toContain("opacity-70");
        // B5 live check 2026-12-14: page-only counts ("All 24") contradicted the list total ("71 spots"); no counts.
        expect(html).not.toContain("tabular-nums");
        expect(renderToStaticMarkup(createElement(BeautySubFilter, { spots: [{ name: "A", subcategories: ["Spa & bath"] }] }))).toBe("");
    });
});
