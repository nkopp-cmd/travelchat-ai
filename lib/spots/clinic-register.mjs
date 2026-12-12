// Clinic register match (shared/plans/localley-beauty-spots.md B11). A Beauty clinic is public only with a register
// entry from an official medical register (Korea first: HIRA open data, free). The entry lives in the spot's
// source_urls as { url, title, register, id } so the page lists the register as a source and every visibility check can
// read it without a new column. Copy is fact-only (template, no model text) and passes clinicCopyLint.
// Plain .mjs so node scripts import it without a build; TypeScript reads the JSDoc types (allowJs).

/** Registers we accept, with the public page the source link points to. */
export const CLINIC_REGISTERS = {
  "KR-HIRA": {
    title: "HIRA national register of hospitals and clinics",
    url: "https://www.data.go.kr/data/15051059/fileData.do",
  },
};

/** The one note on every clinic page (plan B11, Nils 2026-12-11). */
export const CLINIC_PAGE_NOTE = "Medical procedures carry risks. Check the clinic's licence and talk to a doctor before you book.";

/** @param {unknown} value JSON string or array */
function parseArray(value) {
  let raw = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return []; }
  }
  return Array.isArray(raw) ? raw : [];
}

/**
 * The register entry of a spot's source_urls, or null.
 * @param {unknown} sourceUrls
 * @returns {{ register: string, id: string, url: string, title: string } | null}
 */
export function clinicRegisterEntry(sourceUrls) {
  for (const item of parseArray(sourceUrls)) {
    if (!item || typeof item !== "object") continue;
    const { register, id, url, title } = /** @type {Record<string, unknown>} */ (item);
    if (typeof register !== "string" || !(register in CLINIC_REGISTERS)) continue;
    if (typeof id !== "string" || id.trim().length < 4 || typeof url !== "string" || !/^https:\/\//.test(url)) continue;
    return { register, id: id.trim(), url, title: typeof title === "string" ? title : CLINIC_REGISTERS[register].title };
  }
  return null;
}

/**
 * True for a Beauty spot tagged Clinics (subcategories may be a JSON string, as D1 stores it).
 * @param {{ category?: unknown, subcategories?: unknown }} spot
 */
export function isClinicRow(spot) {
  return String(spot?.category ?? "").trim().toLowerCase() === "beauty" &&
    parseArray(spot?.subcategories).some((tag) => String(tag).trim().toLowerCase() === "clinics");
}

/** Name key for a match: no brackets, no clinic/hospital suffixes, no spaces or punctuation, lower case. */
export function clinicNameKey(name) {
  return String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, "")
    .replace(/의원|병원|클리닉|성형외과|피부과|clinic|hospital|plastic surgery|dermatology|medical/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

const RAD = Math.PI / 180;
/** Metres between two points. */
export function distanceM(a, b) {
  const dLat = (b.lat - a.lat) * RAD, dLng = (b.lng - a.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

const digits = (v) => String(v ?? "").replace(/\D/g, "");

/**
 * The register row a clinic candidate matches, or null. A match needs the same name key AND either the same phone
 * number or a position within 150 m. Two equal-best rows (a chain) give null: an unsure match never publishes.
 * @template {{ name: string, lat: number, lng: number, phone?: string }} R
 * @param {{ name: string, lat: number, lng: number, phone?: string }} candidate
 * @param {R[]} rows
 * @returns {R | null}
 */
export function matchClinic(candidate, rows) {
  const key = clinicNameKey(candidate.name);
  if (key.length < 2) return null;
  const phone = digits(candidate.phone);
  const hits = rows.filter((row) => {
    if (clinicNameKey(row.name) !== key) return false;
    if (phone.length >= 8 && digits(row.phone) === phone) return true;
    return Number.isFinite(row.lat) && Number.isFinite(candidate.lat) && distanceM(candidate, row) <= 150;
  });
  return hits.length === 1 ? hits[0] : null;
}

// Banned in clinic copy (plan B11): superlatives, safety or pain claims, guarantees, before/after, prices.
const BANNED = [
  /\bbest\b/i, /\btop[- ]?(?:rated|\d+)\b/i, /\bsafe(?:st|ly|ty)?\b/i, /\bpain(?:less|-free| free)\b/i, /\bguarantee/i,
  /before\s*(?:\/|and|&)\s*after/i, /\bprice/i, /\bcost/i, /\bcheap/i, /\bdiscount/i, /\bfree consult/i,
  /[₩$€¥฿]/, /\b\d[\d,.]*\s*(?:won|krw|usd|dollars?|yen|baht)\b/i, /\bfamous\b/i, /\bno\.?\s*1\b/i,
];

/** The banned phrases found in clinic copy (empty when the copy is clean). */
export function clinicCopyLint(text) {
  const value = String(text ?? "");
  return BANNED.filter((re) => re.test(value)).map((re) => value.match(re)?.[0] ?? re.source);
}

const DEPARTMENTS = { "08": "plastic surgery", "14": "dermatology" };

/**
 * Fact-only English description from register facts. Throws when the result fails the lint (a bug, not data).
 * @param {{ area: string, departments: { code: string, specialists: number }[], openedYear?: number | null }} facts
 */
export function clinicDescription({ area, departments, openedYear = null }) {
  const parts = departments
    .filter((d) => DEPARTMENTS[d.code])
    .map((d) => `${DEPARTMENTS[d.code]} (${d.specialists} board-certified specialist${d.specialists === 1 ? "" : "s"})`);
  const text = [
    `Registered medical clinic in ${area}.`,
    parts.length ? `Departments on the national register: ${parts.join(", ")}.` : "",
    openedYear ? `Registered since ${openedYear}.` : "",
  ].filter(Boolean).join(" ");
  const banned = clinicCopyLint(text);
  if (banned.length) throw new Error(`clinic copy failed lint: ${banned.join(", ")}`);
  return text;
}
