import { describe, expect, it } from "vitest";
import {
  CLINIC_PAGE_NOTE, clinicCopyLint, clinicDescription, clinicRegisterEntry, isClinicRow, matchClinic,
} from "@/lib/spots/clinic-register.mjs";
import {
  clinicRows, csvFields, KR_SEEDS, lintRows, parseCsv, registerSource, romanAddressFits, romanKey, seedClinics,
} from "@/scripts/beauty/clinic-register-kr.mjs";
import { getPublicSpotQualityIssue, shouldShowPublicSpot } from "@/lib/spots/public-quality";

const INST_HEAD = "암호화요양기호,요양기관명,종별코드명,시도코드명,시군구코드명,읍면동,주소,전화번호,병원홈페이지,개설일자,총의사수,좌표(X),좌표(Y)";
const inst = (id: string, name: string, dong: string, extra: Partial<Record<"kind" | "home" | "docs" | "opened", string>> = {}) =>
  `${id},"${name}",${extra.kind ?? "의원"},서울,서울강남구,${dong},"서울특별시 강남구 도산대로 1, 2층 (${dong})",02-000-0000,${extra.home ?? "http://www.example-clinic.kr"},${extra.opened ?? "20150301"},${extra.docs ?? "3"},127.02,37.52`;

const clinic = {
  seed: { city: "Seoul" }, registerId: "JDQ4MTYyMiM1MSMkMSMkMCMkODkkMzgxMzUxIzExIyQxIyQ3IyQ4OSQyNjE4MzIjNDEjJDEjJDQjJDgz",
  nameKo: "가나다성형외과의원", addressKo: "서울특별시 강남구 도산대로 1, 2층 (신사동)", phone: "02-000-0000",
  homepage: "www.example-clinic.kr", opened: "20150301", lat: 37.5205, lng: 127.0203, area: "Sinsa-dong, Gangnam-gu, Seoul",
  departments: [{ code: "08", specialists: 4 }],
};
const roman = { nameEn: "Ganada Plastic Surgery Clinic", addressEn: "2F, 1 Dosan-daero, Gangnam-gu, Seoul, South Korea" };

describe("clinic register entry", () => {
  it("reads a register entry from a JSON string or an array", () => {
    const entry = registerSource("ABCD1234");
    expect(clinicRegisterEntry(JSON.stringify([{ url: "https://x.kr", title: "Site" }, entry]))).toMatchObject({ register: "KR-HIRA", id: "ABCD1234" });
    expect(clinicRegisterEntry([entry])?.url).toMatch(/^https:\/\/www\.data\.go\.kr\//);
  });

  it("rejects unknown registers, short ids, http urls and junk", () => {
    expect(clinicRegisterEntry([{ register: "XX", id: "ABCD1234", url: "https://a.b" }])).toBeNull();
    expect(clinicRegisterEntry([{ register: "KR-HIRA", id: "AB", url: "https://a.b" }])).toBeNull();
    expect(clinicRegisterEntry([{ register: "KR-HIRA", id: "ABCD1234", url: "http://a.b" }])).toBeNull();
    expect(clinicRegisterEntry("not json")).toBeNull();
    expect(clinicRegisterEntry(null)).toBeNull();
    expect(clinicRegisterEntry(["https://a.b"])).toBeNull();
  });

  it("knows a clinic row by category and tag", () => {
    expect(isClinicRow({ category: "Beauty", subcategories: '["Clinics","Dermatology"]' })).toBe(true);
    expect(isClinicRow({ category: "Beauty", subcategories: ["Spa & bath"] })).toBe(false);
    expect(isClinicRow({ category: "Food", subcategories: ["Clinics"] })).toBe(false);
  });
});

describe("clinic visibility", () => {
  const rows = clinicRows({ id: "00000000-0000-4000-8000-000000000001", clinic, roman, now: "2026-12-12T00:00:00.000Z" });
  const base = { ...rows.payload };

  it("shows a registered clinic with an exact address and no photo", () => {
    expect(getPublicSpotQualityIssue(base)).toBeNull();
    expect(shouldShowPublicSpot(base)).toBe(true);
  });

  it("never shows a clinic without a register entry", () => {
    expect(getPublicSpotQualityIssue({ ...base, source_urls: [{ url: "https://example-clinic.kr", title: "Clinic website" }] })).toBe("clinic_without_register");
    expect(getPublicSpotQualityIssue({ ...base, source_urls: undefined })).toBe("clinic_without_register");
  });

  it("keeps the photo rule for a caller that leaves out the clinic fields", () => {
    const partial = { name: base.name, address: base.address, location: base.location, photos: base.photos, google_place_id: base.google_place_id };
    expect(shouldShowPublicSpot(partial)).toBe(false);
  });

  it("does not exempt a non-clinic Beauty spot from the photo rule", () => {
    expect(shouldShowPublicSpot({ ...base, subcategories: ["Spa & bath"] })).toBe(false);
  });
});

describe("clinic copy", () => {
  it("bans superlatives, safety claims, guarantees and prices", () => {
    for (const text of ["The best clinic", "top-rated", "Top 10", "safe and painless", "pain-free", "Results guaranteed",
      "see before/after", "price list", "low cost", "cheap", "20% discount", "free consult", "₩500,000",
      "300,000 won", "famous doctor", "No.1 in Gangnam"]) {
      expect(clinicCopyLint(text), text).not.toEqual([]);
    }
    expect(clinicCopyLint("Registered medical clinic in Sinsa-dong.")).toEqual([]);
  });

  it("writes fact-only descriptions", () => {
    expect(clinicDescription({ area: "Sinsa-dong, Gangnam-gu, Seoul", departments: [{ code: "08", specialists: 1 }, { code: "14", specialists: 2 }], openedYear: 2015 }))
      .toBe("Registered medical clinic in Sinsa-dong, Gangnam-gu, Seoul. Departments on the national register: plastic surgery (1 board-certified specialist), dermatology (2 board-certified specialists). Registered since 2015.");
    expect(() => clinicDescription({ area: "the best area", departments: [] })).toThrow(/lint/);
  });

  it("builds rows with no photo, no place id, no affiliate link and a clean lint", () => {
    const { spot, payload, listing } = clinicRows({ clinic, roman });
    expect(listing).toBeNull();
    expect(payload.photos).toEqual([]);
    expect(payload.google_place_id).toBeNull();
    expect(payload.subcategories).toEqual(["Clinics", "Plastic surgery"]);
    expect(payload.source_urls).toHaveLength(2);
    expect(payload.source_urls[1]).toEqual({ url: "http://www.example-clinic.kr", title: "Clinic website" });
    expect(JSON.stringify(payload)).not.toMatch(/partner|affiliate|aid=|gyg|klook|booking\.com/i);
    expect(lintRows([{ spot }])).toEqual([]);
    expect(spot.name).toEqual({ en: "Ganada Plastic Surgery Clinic", ko: "가나다성형외과의원" });
    expect(CLINIC_PAGE_NOTE).toMatch(/risks.*licence.*doctor/);
  });
});

describe("clinic match", () => {
  const rows = [
    { name: "가나다성형외과의원", lat: 37.5205, lng: 127.0203, phone: "02-000-0000" },
    { name: "라마바피부과의원", lat: 37.5300, lng: 127.0400, phone: "02-111-1111" },
  ];

  it("matches on the name key plus phone or position", () => {
    expect(matchClinic({ name: "가나다 성형외과", lat: 37.5206, lng: 127.0204 }, rows)).toBe(rows[0]);
    expect(matchClinic({ name: "라마바 피부과 (신사점)", lat: 0, lng: 0, phone: "02 111 1111" }, rows)).toBe(rows[1]);
  });

  it("refuses a far candidate, another name and an unsure chain match", () => {
    expect(matchClinic({ name: "가나다성형외과의원", lat: 37.53, lng: 127.02 }, rows)).toBeNull();
    expect(matchClinic({ name: "다른의원", lat: 37.5205, lng: 127.0203 }, rows)).toBeNull();
    expect(matchClinic({ name: "가나다", lat: 37.5205, lng: 127.0203 }, [rows[0], { ...rows[0], phone: "" }])).toBeNull();
  });
});

describe("register file seed", () => {
  it("splits quoted CSV fields", () => {
    expect(csvFields('a,"b, c","d ""e"""')).toEqual(["a", "b, c", 'd "e"']);
    expect(parseCsv("x,y\n1,\"2,3\"\n")).toEqual([{ x: "1", y: "2,3" }]);
  });

  it("keeps clinics with a specialist, a homepage and a position, ranked by specialists", () => {
    const institutions = parseCsv([INST_HEAD,
      inst("A001", "에이의원", "신사동"),
      inst("B002", "비병원", "청담동", { kind: "병원" }),
      inst("C003", "씨의원", "신사동", { home: "" }),
      inst("D004", "디의원", "역삼동"),
      inst("E005", "이한의원", "신사동", { kind: "한의원" }),
    ].join("\n"));
    const departments = parseCsv(["암호화요양기호,진료과목코드,과목별 전문의수",
      "A001,08,2", "B002,14,5", "C003,08,9", "D004,08,9", "E005,08,9", "A001,01,4"].join("\n"));
    const seeds = seedClinics(institutions, departments);
    expect(seeds.map((s) => s.registerId)).toEqual(["B002", "A001"]);
    expect(seeds[1]).toMatchObject({ area: "Sinsa-dong, Gangnam-gu, Seoul", specialists: 2, departments: [{ code: "08", specialists: 2 }] });
  });

  it("accepts a romanized address only in the clinic's own district", () => {
    const seoul = { seed: KR_SEEDS[0] };
    expect(romanAddressFits(seoul, "2F, 1 Dosan-daero, Gangnam-gu, Seoul, South Korea")).toBe(true);
    expect(romanAddressFits(seoul, "5F, 697 Jungang-daero, Busanjin-gu, Busan, South Korea")).toBe(false);
    expect(romanAddressFits(seoul, "Dosan-daero, Gangnam-gu, Seoul, South Korea")).toBe(false);
    expect(new Set([0, 1, 2].map(romanKey)).size).toBe(3);
  });
});
