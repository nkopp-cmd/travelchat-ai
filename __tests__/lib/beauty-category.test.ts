import { describe, expect, it } from "vitest";
import {
    BEAUTY_GROUPS,
    beautyGroup,
    beautySubcategories,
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
