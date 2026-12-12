// Beauty category (shared/plans/localley-beauty-spots.md B1/B2): one keyword map for every intake path, so the
// Apify mapper, the curated/sheet importers, the candidate promoter and the viral scout agree on what is Beauty.
// Plain .mjs so the node scripts import it without a build; TypeScript reads the JSDoc types (allowJs).

export const BEAUTY_CATEGORY = "Beauty";

/** Sub-filter groups, in display order. */
export const BEAUTY_GROUPS = /** @type {const} */ (["Spa & bath", "Beauty services", "Cosmetics", "Clinics"]);

/** The default Beauty view on the map and the list: Clinics show only when the user picks that sub-filter. */
export const DEFAULT_BEAUTY_GROUPS = /** @type {const} */ (["Spa & bath", "Beauty services", "Cosmetics"]);

/** @typedef {(typeof BEAUTY_GROUPS)[number]} BeautyGroup */

// Clinics first: "cosmetic surgery" and "skin clinic" must never fall through to Cosmetics or Beauty services.
// Japanese 整形外科 is orthopaedics, so only 美容外科/美容整形/形成外科 count there.
const CLINIC = /plastic surg|cosmetic surg|aesthetic (?:clinic|surg|medic)|dermatolog|skin (?:care )?clinic|cosmetic clinic|beauty clinic|medical spa|med ?spa|성형외과|성형 ?외과|피부과|美容外科|美容整形|美容皮膚科|形成外科|皮膚科|醫美|医美|整形診所|整形诊所|คลินิกความงาม|คลินิกผิวหนัง|คลินิกศัลยกรรม|ศัลยกรรมความงาม|thẩm mỹ viện|da liễu/i;

// Hospitals and general medicine stay out of Beauty (checked after CLINIC).
const MEDICAL = /hospital|medical cent(?:er|re)|general (?:clinic|practitioner)|\bclinic\b|dental|dentist|orthop|veterinar|병원|의원|치과|病院|医院|醫院|内科|整形外科|歯科|โรงพยาบาล|bệnh viện/i;

// Paid bathhouses, spas and massage. Natural hot springs and hot-spring parks stay Outdoor, so plain "onsen" or
// "hot spring" does not match; a sento/super-sento or an "onsen bath(house)" does.
const SPA = /\bspas?\b|day spa|massage|reflexology|\bsauna|jjimjil|찜질방|사우나|스파|마사지|bath ?house|public bath|\bsento\b|銭湯|スーパー銭湯|onsen bath|hammam|head spa|헤드스파|ヘッドスパ|wellness (?:cent(?:er|re)|spa)|\bwellness\b|นวด|สปา|按摩|足浴|足底|xông hơi/i;

// Salons and personal beauty services.
const SERVICES = /hair ?salon|hairdresser|beauty salon|beauty parlou?r|nail (?:salon|bar|art|studio|shop)|\bnails?\b|\blash(?:es)?\b|eyelash|\bbrows?\b|eyebrow|facial|esthetic|aesthetic(?! clinic)|personal colou?r|makeup (?:studio|artist)|make-up (?:studio|artist)|미용실|헤어샵|헤어 ?살롱|네일|퍼스널 ?컬러|속눈썹|에스테틱|피부관리|美容院|美容室|ネイル|まつ(?:げ|毛)|エステ|パーソナルカラー|美甲|ร้านทำผม|ร้านทำเล็บ|tiệm (?:tóc|nail)/i;

// Cosmetics buying: flagships, visitor drugstores, beauty streets and floors.
const COSMETICS = /cosmetic|k-?beauty|j-?beauty|beauty (?:supply|store|shop|street|floor|hall)|health (?:and|&) beauty|olive ?young|올리브영|화장품|뷰티|matsumoto ?kiyoshi|マツモトキヨシ|watsons|sephora|innisfree|amorepacific|sulwhasoo|shiseido|drug ?store|ドラッグストア|化粧品|コスメ|化妆品|化妝品|เครื่องสำอาง|mỹ phẩm/i;

/**
 * The Beauty group a place belongs to, from its name and map/sheet categories, or null when it is not Beauty.
 * @param {string | null | undefined} text
 * @returns {BeautyGroup | null}
 */
export function beautyGroup(text) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!value) return null;
  if (CLINIC.test(value)) return "Clinics";
  if (MEDICAL.test(value)) return null;
  if (SPA.test(value)) return "Spa & bath";
  if (SERVICES.test(value)) return "Beauty services";
  if (COSMETICS.test(value)) return "Cosmetics";
  if (/\bbeauty\b/i.test(value)) return "Beauty services";
  return null;
}

/**
 * True when the text names a clinic. Clinics are published only after a register match (plan step B11), so every
 * intake path rejects them until then.
 * @param {string | null | undefined} text
 */
export function isClinicText(text) {
  return CLINIC.test(String(text ?? ""));
}

/**
 * True for a Beauty spot in the Clinics group (by its subcategories).
 * @param {{ category?: string | null, subcategories?: readonly string[] | null }} spot
 */
export function isClinicSpot(spot) {
  return String(spot.category ?? "").trim().toLowerCase() === "beauty" &&
    (spot.subcategories ?? []).some((tag) => String(tag).trim().toLowerCase() === "clinics");
}

/**
 * Subcategories for a model-written Beauty listing: the keyword group goes first, so the map filter can read it.
 * Returns null when the source names a clinic (rejected until the B11 register match exists).
 * @param {string} category
 * @param {string} sourceText the maps category, tags and name of the source row
 * @param {string[]} subcategories
 * @returns {string[] | null}
 */
export function beautySubcategories(category, sourceText, subcategories) {
  if (isClinicText(sourceText)) return null;
  if (category !== BEAUTY_CATEGORY) return subcategories;
  const group = beautyGroup(`${sourceText} ${subcategories.join(" ")}`) ?? "Beauty services";
  if (group === "Clinics") return null;
  return [group, ...subcategories.filter((tag) => tag !== group)].slice(0, 3);
}

/** One prompt line for the listing-copy models. */
export const BEAUTY_PROMPT_RULE = "Beauty = paid spas, massage, bathhouses and saunas, hair/nail/lash salons, cosmetics shops; natural hot springs stay Outdoor; never clinics.";

/** Stable slugs for the list sub-filter (CSS selectors and radio values). */
export const BEAUTY_GROUP_SLUGS = /** @type {const} */ ({
  "Spa & bath": "spa",
  "Beauty services": "services",
  Cosmetics: "cosmetics",
  Clinics: "clinics",
});

/**
 * The Beauty group of a stored spot: the group tag the intake put first, else the keyword match over its tags and
 * name, else "Beauty services" (a Beauty spot always lands in one group).
 * @param {{ name?: string | null, subcategories?: readonly string[] | null }} spot
 * @returns {BeautyGroup}
 */
export function beautyGroupOfSpot(spot) {
  const tags = (spot.subcategories ?? []).map((tag) => String(tag).trim());
  const tagged = BEAUTY_GROUPS.find((group) => tags.some((tag) => tag.toLowerCase() === group.toLowerCase()));
  return tagged ?? beautyGroup(`${tags.join(" ")} ${spot.name ?? ""}`) ?? "Beauty services";
}

/**
 * Sub-filter options for one list page (B5): the default groups present on the page, in display order, with counts.
 * Clinics never get a chip here (hidden in the default view). Fewer than 2 groups -> [] (a one-chip row filters nothing).
 * @param {ReadonlyArray<{ name?: string | null, subcategories?: readonly string[] | null }>} spots
 * @returns {{ group: BeautyGroup, slug: string, count: number }[]}
 */
export function beautySubFilterOptions(spots) {
  const counts = new Map();
  for (const spot of spots) {
    const group = beautyGroupOfSpot(spot);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const options = DEFAULT_BEAUTY_GROUPS.filter((group) => counts.has(group))
    .map((group) => ({ group, slug: BEAUTY_GROUP_SLUGS[group], count: counts.get(group) }));
  return options.length >= 2 ? options : [];
}
