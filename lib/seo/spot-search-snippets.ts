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
  // UC2 2026-12-14: still pos 10.6, 42 imp, 0 clicks (GSC 2026-11-14..12-11). Gap: opening hours and what is nearby.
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
      { question: "What time does Min Buri Market open?",
        answer: "The fresh-market stalls open early and are busiest from about 6am to late morning, so go before noon and allow one hour. Mueang Min Market (Chatuchak 2) keeps longer hours, about 9am-6pm on weekdays and 6am-8pm at weekends." },
      { question: "What is near Min Buri Market?",
        answer: "Min Buri Local Museum, in the former Min Buri city hall, is in the same district. Kwan-Riam Floating Market on Khlong Saen Saep (Soi Seri Thai 60) opens on Saturdays, Sundays and public holidays, 7am-8pm." },
    ],
  }],
  // SEO refresh 2026-12-28: "indra square" pos 10.0, 52 imp; "indra market bangkok" pos 11.7, 31 imp; "indra square bangkok"
  // pos 12.1, 29 imp; "indra market bangkok what to buy" pos 8.3, 7 imp. Sources disagree on closing time (8:30pm or 9pm).
  ["d2b8807f-0acc-4b19-8d8a-858be3935933", {
    title: "Indra Square (Indra Market), Bangkok: What to Buy",
    description: "Indra Square is a wholesale mall in Pratunam, Bangkok, for low-cost clothes, shoes, bags and souvenirs. Most guides list 10am-9pm daily. Plan 1-2 hours.",
    faq: [
      { question: "What is Indra Square in Bangkok?",
        answer: "Indra Square is a wholesale shopping mall in Pratunam, Bangkok, with small stalls for clothes, shoes, bags and souvenirs. Thai traders buy stock here to resell, and visitors can buy single pieces too." },
      { question: "What can I buy at Indra Market Bangkok?",
        answer: "Buy clothes, accessories, shoes, bags and souvenirs. Ask for a lower price when you take more than two items; many Pratunam shops start the wholesale price at three pieces." },
      { question: "Is Indra Market the same as Indra Square?",
        answer: "Travellers use both names for the Indra mall in Pratunam. Pratunam Market is a different place: it is the street market around the mall, about 130 m away." },
      { question: "What time does Indra Square open?",
        answer: "Most guides list Indra Square as open daily from 10am to 9pm, and one lists 9am to 8:30pm. Come around midday, when all stalls have had time to open and the evening crowds are not there yet." },
      { question: "How do I get to Indra Square?",
        answer: "Take the Airport Rail Link to Ratchaprarop station, which serves the Pratunam area, then walk south along Ratchaprarop Road. From Suvarnabhumi Airport it is the last stop before Phaya Thai." },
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
  // SEO refresh 2026-12-09 (QB3): next spot pages with impressions (pos 14-27, 2026-11-10..12-08) and the generic title.
  ["7662a412-8cc4-4d5c-a17c-080743b97313", {
    title: "Gillman Barracks, Singapore: Art Galleries Guide",
    description: "Gillman Barracks is a cluster of contemporary art galleries in former colonial barracks at 9 Lock Road. Most open Tue-Sat 11am-7pm; avoid Mondays.",
    faq: [
      { question: "What is Gillman Barracks?",
        answer: "Gillman Barracks is a cluster of contemporary art galleries in former colonial military barracks at 9 Lock Road, Singapore. Restaurants sit among the galleries, so you can add a meal." },
      { question: "What are Gillman Barracks opening hours?",
        answer: "Each gallery sets its own hours. Many open Tuesday to Saturday from 11am to 7pm, with shorter Sunday hours, and most close on Mondays. Check each gallery before you go." },
      { question: "How do I get to Gillman Barracks?",
        answer: "Labrador Park MRT station is not far away. Plan 1.5 to 2 hours to walk between galleries along Lock Road and Malan Road." },
    ],
  }],
  ["a5c1cd14-edbc-4002-8df1-0346eda5db69", {
    title: "Ang Mo Kio Town Garden West: Park Walk Guide",
    description: "Ang Mo Kio Town Garden West is a hilly 20-hectare park on Ang Mo Kio Avenue 6 with a 120-step staircase and butterflies. Free. Go in the morning.",
    faq: [
      { question: "What is there to do at Ang Mo Kio Town Garden West?",
        answer: "Climb the 120-step staircase to the hilltop plaza, walk or jog the hilly paths and look for butterflies. The park also sits on the Central Urban Loop park connector." },
      { question: "Where is Ang Mo Kio Town Garden West?",
        answer: "It is on Ang Mo Kio Avenue 6, opposite Ang Mo Kio Town Library. Ang Mo Kio Hub is about 840 m away." },
      { question: "Is Ang Mo Kio Town Garden West open during construction?",
        answer: "North-South Corridor construction is happening near the park, but NParks says the park stays open. Check NParks for current notices before you go." },
    ],
  }],
  ["5fb16bb3-eb18-4348-b084-7deda7e09493", {
    title: "Jin Feng Lu Rou Fan, Taipei: Braised Pork Rice Guide",
    description: "Jin Feng Lu Rou Fan serves braised pork rice at 10 Roosevelt Road Section 1, near Chiang Kai-shek Memorial Hall MRT. Lunch queues move fast; bring cash.",
    faq: [
      { question: "What should I order at Jin Feng Lu Rou Fan?",
        answer: "Order lu rou fan, braised pork over rice. Small bowls are cheap, so pick a small one and try more than one dish." },
      { question: "Where is Jin Feng Lu Rou Fan?",
        answer: "The shop is at 10 Roosevelt Road Section 1 in Taipei, near Chiang Kai-shek Memorial Hall MRT. Nanmen Market is about 50 m away." },
      { question: "How long is the queue at Jin Feng Lu Rou Fan?",
        answer: "The queue is long at lunch but moves quickly. A meal takes about 30-45 minutes including the line; come outside the lunch rush for a shorter wait." },
    ],
  }],
  ["b4f284c2-df77-4744-a6de-79aec7b582e5", {
    title: "Tim Ho Wan, Hong Kong: Dim Sum Guide and What to Order",
    description: "Tim Ho Wan is the cheap Hong Kong dim sum chain that started in Mong Kok in 2009. Order the baked BBQ pork bun first; come off-peak for a short queue.",
    faq: [
      { question: "What should I order at Tim Ho Wan?",
        answer: "Order the baked BBQ pork bun first: a crisp, crumbly top over sweet, sticky pork. Then add a few steamed dim sum baskets and share them with the table." },
      { question: "Does Tim Ho Wan have a Michelin star?",
        answer: "Tim Ho Wan earned a Michelin star around 2010. Sources disagree on which branches hold a star today, so check the current Michelin Guide listing before you pick a branch." },
      { question: "Where is Tim Ho Wan in Sham Shui Po?",
        answer: "The Sham Shui Po branch is at G/F, 9-11 Fuk Wing Street. Expect a queue at busy branches, come at an off-peak hour and plan about an hour." },
    ],
  }],
  ["85e9f222-6a4f-4a74-b68a-a087c8f0f7c1", {
    title: "Soi Rambuttri, Bangkok: Bars and Food Near Khao San",
    description: "Soi Rambuttri is a lantern-lit lane beside Khao San Road with bars, street food and foot massage, but calmer. Go after dark; beer from about 100 baht.",
    faq: [
      { question: "What is Soi Rambuttri?",
        answer: "Soi Rambuttri is a horseshoe-shaped lane right beside Khao San Road in Banglamphu. It has the same guesthouses, bars and food stalls, but it feels calmer, with paper lanterns at night." },
      { question: "Where should I eat on Soi Rambuttri?",
        answer: "Food runs from street carts to sit-down restaurants, with grills, Thai-Lao places and vegetarian-friendly spots. Bombay Blues, toward Chao Fah Road, is a favourite for Indian food." },
      { question: "When is the best time to visit Soi Rambuttri?",
        answer: "Go in the evening after dark and allow about an hour for the loop, longer for a meal. Check happy-hour times before you sit down; beer and shots start at about 100 baht." },
    ],
  }],
  // Push QC2 (2026-12-09): next 5 spot pages with GSC impressions; facts only from the live page.
  ["0e6ea773-043c-4dc5-bb33-774383212d53", {
    title: "Bedok Reservoir Park, Singapore: 4.3 km Loop, Kayaks",
    description: "Bedok Reservoir Park has a 4.3 km loop by the water, open 24 hours and 200 m from Bedok Reservoir MRT. Go early in the morning; bring water and a hat.",
    faq: [
      { question: "How long is the loop at Bedok Reservoir Park?",
        answer: "The track around the reservoir is 4.3 km and flat. Plan about an hour for one lap at a relaxed pace, longer if you also paddle." },
      { question: "How do I get to Bedok Reservoir Park?",
        answer: "Take the MRT to Bedok Reservoir station; the park is about 200 m away. It is open 24 hours, and early morning is the coolest, quietest time." },
      { question: "Can you kayak at Bedok Reservoir?",
        answer: "Kayak rentals have been listed from around $10 for 2 hours, but rentals can be limited. Check availability and price with the operator before you go." },
    ],
  }],
  ["15186257-a2a5-441e-8680-90cb399631f3", {
    title: "Taipei 101: Observatory Hours, Tickets and Tips",
    description: "Taipei 101's 89th-floor observatory is open 10:00-21:00, last entry about 20:15. Tickets cost about NT$600; go near sunset for day and night views.",
    faq: [
      { question: "What are the Taipei 101 observatory opening hours?",
        answer: "The 89th-floor observatory is open 10:00-21:00, and the last entry is around 20:15. Plan about 1.5 hours for the visit." },
      { question: "How much is a Taipei 101 ticket?",
        answer: "The 89th floor costs about NT$600, and the 101st-floor level is an extra NT$380. Children 115 cm or under enter free. Check the official site for current prices." },
      { question: "When is the best time to visit Taipei 101?",
        answer: "Go near sunset to see the city in daylight and then lit up. Book online ahead to cut the ticket queue, and eat at the basement food court after." },
    ],
  }],
  ["39ae8bb8-6273-4f75-9ade-88b57d950822", {
    title: "Redhill Market, Singapore: Pork Porridge, Kaya Toast",
    description: "Redhill Market at 85 Redhill Lane is a quiet hawker centre for breakfast. Redhill Pork Porridge (#01-46) opens at 6am; 108 Cafe serves kaya toast.",
    faq: [
      { question: "What should I eat at Redhill Market?",
        answer: "Start with Redhill Pork Porridge at stall #01-46: sliced pork, meatballs, liver or fried dough sticks on a rice base. For kaya toast and coffee, go to 108 Cafe at #01-08." },
      { question: "When should I go to Redhill Market?",
        answer: "Come in the morning. The porridge stall starts at 6am and serves until stocks run out, so go early. Allow 45 minutes to an hour for breakfast." },
      { question: "Where is Redhill Market?",
        answer: "The food centre is at 85 Redhill Lane in Singapore. Abundance (Redhill) is about 400 m away, and 5 more rated spots are within a 10-minute walk." },
    ],
  }],
  ["45dc723e-71b7-44bc-bc85-efcd35debf10", {
    title: "Tampines Central Park, Singapore: Walks and Events",
    description: "Tampines Central Park is a big green space in Tampines town with jogging paths, a Ng Eng Teng sculpture and community events. Go early or late.",
    faq: [
      { question: "What can you do at Tampines Central Park?",
        answer: "Walk the jogging paths, find the sculpture by Ng Eng Teng, and catch a community, food or music event. Families use the playgrounds and exercise stations." },
      { question: "When is the best time to visit Tampines Central Park?",
        answer: "Come in the early morning or late afternoon, when the heat eases and residents are out. Plan about an hour, and bring water." },
      { question: "What is near Tampines Central Park?",
        answer: "The park is next to the Tampines town centre, so pair it with a meal nearby. Tampines Mall is about 870 m away." },
    ],
  }],
  ["d545228b-534b-47fa-bdc1-9a0e39ee2298", {
    title: "Everton Park HDB Food Centre, Singapore: What to Eat",
    description: "Everton Park HDB Food Centre is a local hawker centre where Singaporeans eat. Try the char kway teow, bring cash and come for breakfast, 7-10 AM.",
    faq: [
      { question: "What should I eat at Everton Park HDB Food Centre?",
        answer: "Try the char kway teow. It is a local hawker centre with real prices, where residents eat rather than tourists." },
      { question: "Do Everton Park hawker stalls take cards?",
        answer: "Plan on cash only. Go early: breakfast time, between 7 and 10 AM, is the best time to come." },
      { question: "What is near Everton Park HDB Food Centre?",
        answer: "Nylon Coffee Roasters is about 60 m away and NUS Baba House about 220 m away, so add a coffee or a heritage house visit to your meal." },
    ],
  }],
  // SEO refresh 2026-12-14: "bruin theater" pos 6.7, 22 imp, 0 clicks, all from Korea (GSC 90 d). That query means the
  // Regency Bruin in Los Angeles, so the page keeps its own intent (Corner Theater, Busan) and one FAQ line tells the
  // two apart. The old meta was the generic guide text, cut off mid-sentence. Facts only from the live page.
  ["cf1afaba-551b-4706-b48b-7d99b0f9b832", {
    title: "Corner Theater Busan (모퉁이극장): Indie Cinema Guide",
    description: "Corner Theater is a 72-seat indie cinema on the 3rd floor at 13 Gwangbokjungang-ro, Busan. Tickets ₩8,000, a 7-minute walk from Nampo Station Exit 1.",
    faq: [
      { question: "What is Corner Theater in Busan?",
        answer: "BNK Busan Bank Art Cinema Corner Theater is an independent cinema in Jung-gu, Busan, with one screen and 72 seats on the third floor. It shows Korean independent films and classics, and the Busan International Short Film Festival screens programs here." },
      { question: "How much is a ticket at Corner Theater?",
        answer: "A regular screening costs ₩8,000 per adult, and morning screenings are cheaper. Check the subtitle language before you book." },
      { question: "How do I get to Corner Theater?",
        answer: "Walk seven minutes from Nampo Station Exit 1 to 13 Gwangbokjungang-ro. Diamond/Busan Tower is about 150 m away, so pair the film with a walk up to Yongdusan Park." },
      { question: "Is Corner Theater the same as the Bruin Theater?",
        answer: "No. The Bruin Theater is the Regency Bruin in Westwood, Los Angeles, next to UCLA. Corner Theater is a small independent cinema in Busan, near Nampo Station." },
    ],
  }],
]);

/** Every spot id with a hand-written snippet (tests check the limits for all of them). */
export function spotSearchSnippetIds(): string[] {
  return [...snippets.keys()];
}

export function spotSearchSnippet(id: string): SpotSearchSnippet | undefined {
  return snippets.get(id);
}
