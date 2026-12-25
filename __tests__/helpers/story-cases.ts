/** Story slides that stress layout and fonts. Localley covers all of Asia, so the scripts do too. */
export interface StoryCase { name: string; query: string; photo: boolean; itinerary: Record<string, unknown> }

const day = (theme: string, names: string[]) => [{ day: 1, theme, activities: names.map((name) => ({ name, time: "9:00 AM", category: "food" })) }];

const LONG = "Ten slow days of hidden alleys, harbour ferries, night markets, tea houses, temple gardens and rooftop bars that only the neighbours of the old quarter know about";
const UNBROKEN = "Supercalifragilistic".repeat(6);

export const STORY_CASES: StoryCase[] = [
    { name: "cover, photo, plain title", query: "slide=cover", photo: true, itinerary: { title: "Bangkok Weekend", city: "Bangkok", days: 3 } },
    { name: "cover, gradient, long title", query: "slide=cover", photo: false, itinerary: { title: LONG, city: "Hong Kong", days: 10 } },
    { name: "cover, photo, Japanese and unbroken word", query: "slide=cover", photo: true, itinerary: { title: `京都の静かな路地と喫茶店めぐり ${UNBROKEN}`, city: "京都", days: 2 } },
    { name: "day, photo, Korean and Thai", query: "slide=day&day=1", photo: true, itinerary: { title: "x", city: "서울", days: 1, activities: day("서울 골목길과 전통 시장 산책", ["광장시장 빈대떡", "ตลาดน้ำอัมพวา", "Cà phê trứng Hà Nội", "臺北龍山寺"]) } },
    { name: "day, gradient, card taller than the slide", query: "slide=day&day=1", photo: false, itinerary: { title: "x", city: "Taipei", days: 1, activities: day(`${LONG} ${LONG}`, [LONG, LONG, LONG, `${UNBROKEN} ${LONG}`]) } },
    { name: "summary, photo, Chinese, free footer", query: "slide=summary", photo: true, itinerary: { title: "臺北夜市與山城小旅行", city: "臺北", days: 4, highlights: ["士林夜市", "九份老街", LONG, "Beitou hot springs"] } },
    { name: "summary, gradient, paid, long title", query: "slide=summary&paid=true", photo: false, itinerary: { title: `${LONG} ${LONG}`, city: "Đà Nẵng", days: 4, highlights: [LONG, LONG, LONG, LONG] } },
];
