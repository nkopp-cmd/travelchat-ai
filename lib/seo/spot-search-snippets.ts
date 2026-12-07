// Search Console targets with visible guide details that can answer a specific search.
// faq: one visible question per target query, also sent as FAQPage JSON-LD (shared/seo/ARTICLE.md).
export type SpotSearchSnippet = { title: string; description: string; faq?: { question: string; answer: string }[] };

const snippets = new Map<string, SpotSearchSnippet>([
  ["5558e39d-7b2d-4a94-a819-e0993022637d", {
    title: "Sumiya Pleasure House, Kyoto: Museum Guide",
    description: "Visit Sumiya Pleasure House in Kyoto’s Shimabara district. See the historic banquet rooms and learn how to reserve the guided tour of the second floor.",
  }],
  ["5c9d082a-2a4c-45ba-a8ea-fbf860cb0194", {
    title: "Sengkang Riverside Park: Wetland Walk",
    description: "Walk the wetland paths at Sengkang Riverside Park in Singapore. Find the bridge across the Punggol River and directions from Kupang LRT.",
  }],
  ["1bd9ec9e-8f7f-4ebc-ba54-9451db55ed3f", {
    title: "Bukit Batok Nature Park: Quarry Walk",
    description: "Walk to the old granite quarry at Bukit Batok Nature Park in Singapore. Allow one to two hours for the forest paths and the World War II memorial.",
  }],
  // SEO refresh 2026-11-30: "min buri market" pos 10.3, 7 impressions.
  // SEO refresh 2026-12-07 (UC1): "min buri market" pos 10.5, 40 impressions; "minburi market" pos 12, 12 impressions.
  ["54f88d62-cbff-4ddf-97dd-0c9d0e3ff0b6", {
    title: "Min Buri Market (Minburi), Bangkok: Canal Market Guide",
    description: "Min Buri Market is an old canal market in eastern Bangkok on Khlong Saen Saep, with local Thai dishes at 40-60 baht. Take the MRT Pink Line to PK29.",
    faq: [
      { question: "What is Min Buri Market?",
        answer: "Min Buri Market is a local market in Min Buri district, eastern Bangkok, on the Khlong Saen Saep canal. The old market sits across the canal from the newer market, and the area is also a van and bus hub for eastern Bangkok." },
      { question: "How do I get to Min Buri Market?",
        answer: "Take the MRT Pink Line to Min Buri Market station (PK29) on Sihaburanukit Road, open since November 2023. The Khlong Saen Saep electric boat also stops at Talat Min Buri, next to the market." },
      { question: "Is Minburi Market the same as Min Buri Market?",
        answer: "Yes. Minburi and Min Buri are two spellings of the same district name, so both point to this market on Khlong Saen Saep. Mueang Min Market, also called Chatuchak 2, is a different market in the same district." },
      { question: "What can I eat at Min Buri Market?",
        answer: "Eat simple Thai food at the market stalls and the small local restaurants around it. Most dishes cost about 40-60 baht, and few places cook Western food." },
      { question: "When should I visit Min Buri Market?",
        answer: "Go in the morning, when the stalls are busiest. Allow about one hour to walk the old lanes and cross the canal to the newer market." },
    ],
  }],
]);

export function spotSearchSnippet(id: string): SpotSearchSnippet | undefined {
  return snippets.get(id);
}
