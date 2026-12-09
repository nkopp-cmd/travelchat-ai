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
  // SEO refresh 2026-12-09 (QB1): Singapore spot pages at GSC pos 7.9-11.2 (2026-11-10..12-08) with the generic title.
  ["39d9136c-ffc7-487b-a4c1-16ba59972f58", {
    title: "Bedok Mall, Singapore: MRT Link, Hours and Tips",
    description: "Bedok Mall sits in Bedok Town Centre with a direct link to Bedok MRT and the bus interchange. Four floors, open daily 10am-10pm. Plan one to two hours.",
    faq: [
      { question: "How do I get to Bedok Mall?",
        answer: "Take the East-West Line to Bedok MRT. The station links directly to Bedok Mall, and the mall also has an integrated bus interchange." },
      { question: "What are Bedok Mall opening hours?",
        answer: "Bedok Mall is open daily from 10am to 10pm. Use the digital directories between B2 and L1 to find shops across its four floors." },
    ],
  }],
  ["151e1445-1a0e-4ac8-9253-c420dd3f3ce3", {
    title: "Pioneer Mall, Jurong West: Shops and Tips",
    description: "Pioneer Mall is a small neighbourhood mall in Jurong West with groceries, personal care and learning centres. Plan 30-45 minutes; Jurong Point is 910 m.",
    faq: [
      { question: "What is at Pioneer Mall?",
        answer: "Pioneer Mall is a small neighbourhood mall in Jurong West with groceries, personal care shops and learning centres. Watsons is at #01-09/10 and opens 10am-10pm." },
      { question: "What is near Pioneer Mall?",
        answer: "Jurong West Sports Centre and Pioneer Polyclinic are close by. For a bigger mall, Jurong Point is about 910 m away." },
    ],
  }],
  ["92e6e01e-7fab-4229-8ef3-078a31b4e03f", {
    title: "Clementi Mall, Singapore: Food Court and MRT Guide",
    description: "Clementi Mall sits on top of Clementi MRT with the bus interchange below. Eat at Hawkers' Street on level 4, mains S$6-8. Avoid noon; plan about 1 hour.",
    faq: [
      { question: "Where is the food court in Clementi Mall?",
        answer: "Hawkers' Street food court is on level 4. Its 16 stalls include Jason Penang Cuisine, LiXin Teochew fish ball noodles and Koung's Wan Tan Mee, with mains at S$6-8." },
      { question: "How do I get to Clementi Mall?",
        answer: "Take the East-West Line to Clementi MRT. The mall sits on top of the station, and the bus interchange is on the ground floor." },
      { question: "Is there a library in Clementi Mall?",
        answer: "Yes. Clementi Public Library is inside the mall and opens 11am-9pm. The mall is also near NUS." },
    ],
  }],
  ["68ef887f-e16b-467d-a0c5-a97cdbc6702f", {
    title: "Chestnut Nature Park, Singapore: Trails and Car Park",
    description: "Chestnut Nature Park, off Chestnut Avenue, has separate hiker and 8.2 km mountain-bike trails and a pump track by the car park. Free. Go early morning.",
    faq: [
      { question: "How long is the Chestnut Nature Park bike trail?",
        answer: "The mountain-bike trail is 8.2 km with a north loop and a south loop, rated from easy to extremely difficult. Hikers use their own separate trails." },
      { question: "Where is the Chestnut Nature Park car park?",
        answer: "The park is off Chestnut Avenue. A pump track sits next to the car park, so start there for the bike loops." },
      { question: "Is Chestnut Nature Park free?",
        answer: "Yes, entry is free. Go early in the morning, plan about two hours, and check NParks for trail closures before you go." },
    ],
  }],
  ["60e438cc-3c59-4c3b-bcb1-e3df9d7cdb4d", {
    title: "Clementi 448 Market & Food Centre: What to Eat",
    description: "Clementi 448 Market & Food Centre at Block 448 Clementi Ave 3 reopened 29 June 2026. Eat at Song Fish Soup (Bib Gourmand 2024). Go for breakfast.",
    faq: [
      { question: "What should I eat at Clementi 448 Market?",
        answer: "Try Song Fish Soup at #01-38, a Michelin Bib Gourmand 2024 pick. Also try Fried Carrot Cake (#01-45), Boon Kee Wanton Noodle (#01-40), Fong's Rojak (#01-49) and Kian Seng Lor Mee." },
      { question: "Is Clementi 448 Market open after the renovation?",
        answer: "Yes. The food centre reopened on 29 June 2026 after renovation. It has about 51 food stalls and 92 market stalls." },
      { question: "Where is Clementi 448 Market?",
        answer: "It is at Block 448 Clementi Ave 3, near Clementi MRT. Go for breakfast or an early lunch and plan about one hour." },
    ],
  }],
  ["4786861e-d5d8-45a6-80b0-73d968f8a1a8", {
    title: "AMK Hub (Ang Mo Kio Hub): Food Court and Cinema",
    description: "AMK Hub at 53 Ang Mo Kio Ave 3 has a Kopitiam food court on Level 3 and a cinema on Level 4. Open 10am-10pm. Go mid-afternoon; plan one to two hours.",
    faq: [
      { question: "Where is the food court in AMK Hub?",
        answer: "The Kopitiam food court is on Level 3 of AMK Hub; it was formerly Foodfare. The cinema is one floor up on Level 4." },
      { question: "What are AMK Hub opening hours?",
        answer: "AMK Hub at 53 Ang Mo Kio Ave 3 is open 10am-10pm. Go in the mid-afternoon to avoid the busiest times." },
    ],
  }],
  ["4f78a93f-83cf-4f85-a8bb-8f51c672223b", {
    title: "Haig Road Market & Food Centre: Putu Piring Guide",
    description: "Haig Road Market & Food Centre at 14 Haig Road is home to Haig Road Putu Piring, seen on Netflix Street Food: Asia. About S$2-5 a pack. Go in the morning.",
    faq: [
      { question: "What is Haig Road Putu Piring?",
        answer: "Putu piring is a steamed rice-flour cake filled with gula melaka and served with coconut and pandan. The traditional Haig Road stall was featured in Netflix Street Food: Asia; a pack costs about S$2-5." },
      { question: "What else can I eat at Haig Road Food Centre?",
        answer: "Try kolo mee, claypot rice and kueh. The food centre is at 14 Haig Road; go in the morning and plan about one hour." },
    ],
  }],
]);

export function spotSearchSnippet(id: string): SpotSearchSnippet | undefined {
  return snippets.get(id);
}
