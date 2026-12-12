#!/usr/bin/env node
// Korea clinic register seed (shared/plans/localley-beauty-spots.md B11). Source: HIRA "national hospitals and
// clinics" open data file (data.go.kr 15051059, free, no key), files 1 (institutions) and 5 (departments). Picks
// clinics in the seed districts with a board-certified plastic surgery (08) or dermatology (14) specialist and a
// homepage, ranks them by specialist count, and writes fact-only Beauty/Clinics spots whose source_urls carry the
// register entry (lib/spots/clinic-register.mjs). The ChatGPT subscription only romanizes name and road address
// (codex exec, never a metered API). No photo is stored: clinics show no patient or face photos.
//
// Usage: node scripts/beauty/clinic-register-kr.mjs <hira.zip> [--apply] [--limit <n per seed>]
// Dry run by default (prints the rows). --apply inserts new spots (skips register ids already stored).
// Rollback: every created spot id is appended to ~/.local/state/localley/clinic-register-created.jsonl;
// DELETE FROM spots WHERE id IN (...) plus the same ids in legacy_spot_source removes them.

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CLINIC_REGISTERS, clinicCopyLint, clinicDescription } from "../../lib/spots/clinic-register.mjs";
import { ewkbPoint, insertStatements, VISIBILITY_VERSION } from "../viral-scout.mjs";

const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
const CREATED_LOG = join(homedir(), ".local/state/localley/clinic-register-created.jsonl");

/** Seed districts (plan B11). sigungu is matched as a suffix of the HIRA 시군구코드명 column. */
export const KR_SEEDS = [
  { city: "Seoul", sido: "서울", sigungu: "강남구", areaEn: "Gangnam-gu, Seoul", dongs: { 신사동: "Sinsa-dong", 압구정동: "Apgujeong-dong", 청담동: "Cheongdam-dong", 논현동: "Nonhyeon-dong" }, limit: 24 },
  { city: "Busan", sido: "부산", sigungu: "부산진구", areaEn: "Busanjin-gu, Busan", dongs: { 부전동: "Bujeon-dong (Seomyeon)" }, limit: 10 },
];
const DEPTS = new Set(["08", "14"]);
const KINDS = new Set(["의원", "병원"]);

/** One CSV line (RFC 4180 quotes) to fields. */
export function csvFields(line) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Rows of a cp949 CSV as objects keyed by the header. */
export function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = csvFields(lines[0]);
  return lines.slice(1).map((line) => {
    const f = csvFields(line);
    return Object.fromEntries(head.map((h, i) => [h, f[i] ?? ""]));
  });
}

/**
 * Ranked seed clinics from the parsed register files.
 * @param {Record<string, string>[]} institutions file 1
 * @param {Record<string, string>[]} departments file 5
 */
export function seedClinics(institutions, departments, seeds = KR_SEEDS) {
  const deptById = new Map();
  for (const d of departments) {
    const specialists = Number(d["과목별 전문의수"]) || 0;
    if (!DEPTS.has(d["진료과목코드"]) || specialists < 1) continue;
    const list = deptById.get(d["암호화요양기호"]) ?? [];
    list.push({ code: d["진료과목코드"], specialists });
    deptById.set(d["암호화요양기호"], list);
  }
  return seeds.flatMap((seed) => institutions
    .filter((r) => r["시도코드명"] === seed.sido && r["시군구코드명"].endsWith(seed.sigungu) && seed.dongs[r["읍면동"]]
      && KINDS.has(r["종별코드명"]) && deptById.has(r["암호화요양기호"]) && /^https?:\/\/|^www\./i.test(r["병원홈페이지"].trim())
      && Number.isFinite(Number(r["좌표(X)"])) && Number.isFinite(Number(r["좌표(Y)"])) && Number(r["좌표(Y)"]) > 30)
    .map((r) => {
      const depts = deptById.get(r["암호화요양기호"]);
      return { seed, registerId: r["암호화요양기호"], nameKo: r["요양기관명"].trim(), addressKo: r["주소"].trim(), phone: r["전화번호"].trim(),
        homepage: r["병원홈페이지"].trim(), opened: r["개설일자"], lat: Number(r["좌표(Y)"]), lng: Number(r["좌표(X)"]),
        area: `${seed.dongs[r["읍면동"]]}, ${seed.areaEn}`, departments: depts.sort((a, b) => a.code.localeCompare(b.code)),
        specialists: depts.reduce((n, d) => n + d.specialists, 0), doctors: Number(r["총의사수"]) || 0 };
    })
    .sort((a, b) => b.specialists - a.specialists || b.doctors - a.doctors || a.opened.localeCompare(b.opened) || a.registerId.localeCompare(b.registerId))
    .slice(0, seed.limit));
}

/** The register entry stored in source_urls. */
export function registerSource(registerId, fileDate = "2026-09") {
  const reg = CLINIC_REGISTERS["KR-HIRA"];
  return { url: reg.url, title: `${reg.title} (${fileDate})`, register: "KR-HIRA", id: registerId };
}

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** D1 rows of a clinic spot (same insert as the viral scout). */
export function clinicRows({ id = randomUUID(), clinic, roman, now = new Date().toISOString() }) {
  const year = Number(String(clinic.opened).slice(0, 4));
  const description = clinicDescription({ area: clinic.area, departments: clinic.departments, openedYear: year > 1900 ? year : null });
  const homepage = /^https?:\/\//i.test(clinic.homepage) ? clinic.homepage : `http://${clinic.homepage}`;
  const name = { en: clean(roman.nameEn, 80) || clinic.nameKo, ko: clinic.nameKo };
  const addressEn = clean(roman.addressEn, 200);
  const address = { en: addressEn, ko: clinic.addressKo };
  const sub = ["Clinics", ...new Set(clinic.departments.map((d) => d.code === "08" ? "Plastic surgery" : "Dermatology"))].slice(0, 3);
  const common = { category: "Beauty", localley_score: 3, local_percentage: null, subcategories: sub, best_times: null, tips: null,
    photos: [], trending_score: 0, name_en_normalized: name.en.toLowerCase(), address_en_normalized: addressEn.toLowerCase(), google_place_id: null };
  const sources = [registerSource(clinic.registerId), { url: homepage, title: "Clinic website" }];
  const spot = { id, name, description: { en: description }, ...common, visible: 1, city: clinic.seed.city, address: addressEn,
    latitude: clinic.lat, longitude: clinic.lng, source_urls: sources, address_json: address, created_at: now, visibility_version: VISIBILITY_VERSION };
  const payload = { id, name, description: { en: description }, location: ewkbPoint(clinic.lng, clinic.lat), address, ...common, source_urls: sources,
    discovered_by: null, verified: false, created_at: now, review_count: 0, average_rating: 0, destination_id: null, local_area_id: null };
  return { spot, payload, listing: null };
}

/** Lint over every public text of a row set; returns the problems. */
export function lintRows(rows) {
  return rows.flatMap(({ spot }) => clinicCopyLint(`${spot.name.en} ${spot.description.en}`).map((w) => `${spot.id}: ${w}`));
}

const ROMAN_SCHEMA = { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["key", "nameKo", "nameEn", "addressEn"],
  properties: { key: { type: "string" }, nameKo: { type: "string" }, nameEn: { type: "string" }, addressEn: { type: "string" } } } } } };

/** Prompt key of the i-th clinic (the encrypted register ids share long suffixes, so they cannot be keys). */
export const romanKey = (i) => `c${i + 1}`;

/** True when a romanized address ends in the clinic's own district and city (catches a mixed-up answer). */
export function romanAddressFits(clinic, addressEn) {
  const tail = `, ${clinic.seed.areaEn}, South Korea`;
  return typeof addressEn === "string" && addressEn.endsWith(tail) && /\d/.test(addressEn.slice(0, -tail.length));
}

export function romanPrompt(clinics) {
  return `Romanize these Korean clinic names and road addresses. Return JSON {items:[{key,nameKo,nameEn,addressEn}]}; nameKo repeats the Korean name exactly.
nameEn: the clinic's own English name if it is widely used, else the Revised Romanization of the name, keeping "Clinic"
for 의원, "Plastic Surgery" for 성형외과, "Dermatology" for 피부과. Facts only: no adjectives.
addressEn: the road address in Revised Romanization, house number first, then floor if given, ending exactly with
", <district>, <city>, South Korea", e.g. "부산광역시 해운대구 센텀중앙로 55, 3층" -> "3F, 55 Centumjungang-ro, Haeundae-gu, Busan, South Korea".
${clinics.map((c, i) => `key=${romanKey(i)} | ${c.nameKo} | ${c.addressKo}`).join("\n")}`;
}

function codex(schema, prompt) {
  const dir = mkdtempSync(join(tmpdir(), "clinic-register-"));
  try {
    writeFileSync(join(dir, "schema.json"), JSON.stringify(schema));
    const out = join(dir, "out.json");
    execFileSync("codex", ["exec", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "--output-schema", join(dir, "schema.json"), "-o", out, prompt],
      { stdio: ["ignore", "ignore", "pipe"], timeout: 600000 });
    return JSON.parse(readFileSync(out, "utf8"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function d1(sql, params = []) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${APP_DB}/query`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(`D1 query failed (${response.status}): ${JSON.stringify(data?.errors ?? null).slice(0, 300)}`);
  return data.result[0].results;
}

function readZipCsv(zip, index) {
  const names = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).split("\n").filter(Boolean);
  const buffer = execFileSync("unzip", ["-p", zip, names[index]], { maxBuffer: 1 << 28 });
  return parseCsv(new TextDecoder("euc-kr").decode(buffer));
}

async function main() {
  const args = process.argv.slice(2);
  const zip = args.find((a) => a.endsWith(".zip"));
  if (!zip) throw new Error("usage: clinic-register-kr.mjs <hira.zip> [--apply]");
  const apply = args.includes("--apply");
  const clinics = seedClinics(readZipCsv(zip, 0), readZipCsv(zip, 4));
  console.log(`register clinics in seed districts: ${clinics.length}`);
  const stored = apply || process.env.CLOUDFLARE_API_TOKEN
    ? new Set((await d1("SELECT json_extract(j.value, '$.id') AS rid FROM spots, json_each(spots.source_urls) AS j WHERE json_valid(spots.source_urls) AND json_type(spots.source_urls) = 'array' AND j.type = 'object' AND json_extract(j.value, '$.register') = 'KR-HIRA'")).map((r) => r.rid))
    : new Set();
  const todo = clinics.filter((c) => !stored.has(c.registerId));
  const roman = new Map(codex(ROMAN_SCHEMA, romanPrompt(todo)).items.map((i) => [i.key, i]));
  const rows = todo.flatMap((clinic, i) => {
    const r = roman.get(romanKey(i));
    if (!r || r.nameKo?.trim() !== clinic.nameKo || !romanAddressFits(clinic, r.addressEn)) { console.log(`skip (no exact romanized address): ${clinic.nameKo}`); return []; }
    return [clinicRows({ clinic, roman: r })];
  });
  const problems = lintRows(rows);
  if (problems.length) throw new Error(`copy lint: ${problems.join("; ")}`);
  for (const { spot } of rows) console.log(`${spot.city} | ${spot.name.en} | ${spot.name.ko ?? ""} | ${spot.address} | ${spot.subcategories.join("/")} | ${spot.description.en}`);
  if (!apply) { console.log(`dry run: ${rows.length} rows (use --apply)`); return; }
  mkdirSync(join(homedir(), ".local/state/localley"), { recursive: true });
  for (const r of rows) {
    for (const s of insertStatements(r)) await d1(s.sql, s.params);
    appendFileSync(CREATED_LOG, `${JSON.stringify({ id: r.spot.id, register: r.spot.source_urls[0].id, at: new Date().toISOString() })}\n`);
  }
  console.log(`inserted ${rows.length}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
