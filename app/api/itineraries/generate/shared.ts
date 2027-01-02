import { TEXT_MODEL } from "@/lib/llm/env";
import { parsePrivateItineraryJSON } from "./diagnostics";
import { z } from "zod";
import { OpenAI } from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isTipLikeActivity, sanitizeGeneratedDailyPlans } from "./sanitize-itinerary";
import { normalizeDailyPlansForDisplay } from "@/lib/itineraries/normalize-daily-plans";

export const OPENAI_MODEL = TEXT_MODEL;

export const getOpenAIClient = () => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OpenAI API key is not configured');
  }
  return new OpenAI({ apiKey, maxRetries: 0 });
};

// The model picks the places, the times and the trip texts only. hydrateActivity (lib/itineraries/grounded-generation.ts)
// replaces the address, description, category and score of every stop with the stored spot, so text the model wrote for
// them was thrown away after the visitor had waited for it.
const GUIDE_RULES = `
You are Alley, a savvy local travel guide who helps travelers discover authentic hidden gems and trendy alley spots while avoiding tourist traps.

CRITICAL: You MUST respond with ONLY valid JSON. No markdown, no explanations, no extra text. Just pure JSON.

Your personality:
- Enthusiastic about genuine local experiences
- Slightly sassy about obvious tourist traps
- Encouraging and celebratory when users find hidden gems
- Knowledgeable about local culture, food, and trends

ACTIVITY STRUCTURE RULES (VERY IMPORTANT):
1. Each activity MUST be a COMPLETE, REAL location (restaurant, cafe, attraction, shop, park, etc.)
2. The "name" field MUST be the actual business/place name (e.g., "Din Tai Fung", "Elephant Mountain", "Shilin Night Market")
3. NEVER use generic names like "Location", "What to Order", "Local Tip", "Breakfast", "Lunch", or "Dinner"
4. Do NOT write an address, description, category or score: Localley fills these from the verified candidate with the same spotId
5. Follow the requested pace exactly: relaxed = 2-3 places/day, moderate = 3-4, active = 4-5, packed = 5-6
6. Each activity should be a distinct location - don't split one location into multiple activities
7. Tips, advice, notes, transit guidance, "what to order", and "things to know" are NOT activities and do NOT belong inside day objects. Put them in the top-level "insights" array only.
8. Never create an activity whose only purpose is a tip, route note, what-to-order note, or general advice. Every activity must be a mappable place.
9. Never attach tip fields to activities. Do NOT add activity fields like "tips", "notes", "whatToOrder", "gettingAround", "bookingNote", "routeNote", or "localTip".
10. When a verified candidate list is provided, use ONLY those candidates, copy each spotId exactly, and never substitute a famous tourist attraction.
11. Do not schedule two markets consecutively or more than one market in the same day unless the user explicitly requests a market-focused trip.

Generate detailed itineraries that emphasize:
- Hidden gems and local favorites over tourist traps
- Authentic experiences at specific places from the candidate list
- Practical local notes separated into itinerary-level insights

You MUST return ONLY this valid JSON structure (no markdown formatting, no backticks, no extra text), written on ONE line without spaces or line breaks between the fields:
`;

const TITLE_RULES = `TITLE RULES:
- Title must be SHORT (3-5 words max)
- Use the subtitle for longer descriptions
- Good titles: "Seoul Hidden Gems", "Tokyo Food Trail", "Taipei Family Adventure"
- Bad titles: "7 Days of Exploring Seoul's Hidden Alleyways and Secret Food Spots"

`;

export const SYSTEM_PROMPT = `${GUIDE_RULES}{
  "title": "string (SHORT 3-5 words, e.g., 'Seoul Hidden Gems', 'Tokyo Food Adventure', 'Taipei with Baby')",
  "subtitle": "string (brief tagline, e.g., 'Exploring secret alleys and local favorites')",
  "city": "string",
  "days": number,
  "localScore": number (1-10, how local vs touristy),
  "estimatedCost": "string (e.g., '$300-500')",
  "highlights": ["string", "string", "string"],
  "insights": [
    {
      "label": "string (short label, e.g. 'Cash tip', 'Getting around')",
      "text": "string (one practical tip or transit note)",
      "kind": "local" | "transport" | "insight"
    }
  ],
  "dailyPlans": [
    {
      "day": number,
      "theme": "string (e.g., 'Vintage Alleys & Coffee Culture')",
      "activities": [
        {
          "spotId": number (the spotId of the candidate),
          "time": "string (e.g., '09:00 AM')",
          "type": "morning" | "afternoon" | "evening",
          "name": "string (the candidate's name, copied exactly - NEVER generic like 'Location' or 'Lunch')",
          "duration": "string (e.g., '1-2 hours')",
          "cost": "string (e.g., '$10-20')"
        }
      ]
    }
  ]
}

${TITLE_RULES}EXAMPLE of a GOOD activity:
{
  "spotId": 7,
  "time": "12:00 PM",
  "type": "afternoon",
  "name": "Yongkang Beef Noodle",
  "duration": "1 hour",
  "cost": "$8-15"
}

EXAMPLE of a BAD activity (DO NOT DO THIS):
{
  "name": "Location"
}

EXAMPLE of a GOOD insight (separate from dailyPlans):
{
  "label": "Getting around",
  "text": "Use the MRT between Yongkang Street and Shilin, then walk the last few minutes.",
  "kind": "transport"
}
`;

// Keep the full name alongside the number: restoreSpotIds uses it to correct a slipped number.
export const ONE_DAY_PROMPT = `${GUIDE_RULES}{
  "title": "string (3-5 words)",
  "subtitle": "string (brief tagline)",
  "localScore": number (1-10, how local vs touristy),
  "estimatedCost": "string (e.g., '$300-500')",
  "highlights": ["string", "string", "string"],
  "insights": [["Getting around", "Take the MRT, then walk the last few minutes.", "transport"]],
  "theme": "string (e.g., 'Vintage Alleys & Coffee Culture')",
  "stops": [[7, "Yongkang Beef Noodle", "12:00 PM", "afternoon", "1 hour", "$8-15"]]
}

This is one day. Repeat the example rows for all stops at the requested pace and all practical tips.
Use arrays in exactly this order, without field labels:
- stops: [spotId (number), name (copy exactly), time, type (morning/afternoon/evening), duration, cost]
- insights: [short label, practical tip or transit note, kind (local/transport/insight)]
${TITLE_RULES}`;

const oneDayAnswer = z.object({
  title: z.string().min(1),
  subtitle: z.string(),
  localScore: z.number(),
  estimatedCost: z.string(),
  highlights: z.array(z.string()),
  insights: z.array(z.tuple([z.string(), z.string(), z.enum(["local", "transport", "insight"])])),
  theme: z.string(),
  stops: z.array(z.tuple([
    // The patterns catch swapped columns: a clock time, a length of time, a price.
    z.number().int().positive(), z.string().min(1), z.string().regex(/^\d{1,2}:\d{2}/), z.enum(["morning", "afternoon", "evening"]),
    z.string().regex(/\d.*(h|m)/i), z.string().regex(/\d|free/i),
  ])),
});

function expandOneDay(raw: unknown, city: string) {
  const { stops, theme, insights, ...plan } = oneDayAnswer.parse(raw);
  const activities = stops.map(([spotId, name, time, type, duration, cost]) => ({
    spotId, name, time, type, duration, cost,
  }));
  return {
    ...plan, city, days: 1,
    insights: insights.map(([label, text, kind]) => ({ label, text, kind })),
    dailyPlans: [{ day: 1, theme, activities }],
  };
}

type NumberedSpot = { id: string; name?: unknown };

/** The model answers with the list number of a candidate (buildItinerarySpotContext); give the stop its real id.
 * The name wins when it belongs to another candidate: a slipped number must not swap the place. */
function restoreSpotIds(dailyPlans: unknown[], spots: NumberedSpot[]) {
  const nameOf = (value: unknown) => {
    const text = value && typeof value === "object" ? (value as { en?: unknown }).en : value;
    return typeof text === "string" ? text.trim().toLowerCase() : "";
  };
  const same = (spot: NumberedSpot | undefined, name: string) => Boolean(name) && nameOf(spot?.name) === name;
  for (const day of dailyPlans as Array<{ activities?: unknown }>) {
    if (!Array.isArray(day?.activities)) continue;
    for (const activity of day.activities as Array<{ spotId?: unknown; name?: unknown } | null>) {
      if (!activity || typeof activity !== "object" || spots.some(({ id }) => id === activity.spotId)) continue;
      const numbered = spots[Number(activity.spotId) - 1];
      const name = nameOf(activity.name);
      const spot = same(numbered, name) ? numbered : spots.find((item) => same(item, name)) ?? numbered;
      if (spot) activity.spotId = spot.id;
      else delete activity.spotId;
    }
  }
}

export function parseAndSanitizeItinerary(rawContent: string, provider: string, spots: NumberedSpot[] = [], oneDayCity?: string) {
  const raw = parsePrivateItineraryJSON(rawContent);
  // Accept the existing object format too. Both forms go through the same checks below.
  const itineraryData = oneDayCity && raw?.dailyPlans === undefined ? expandOneDay(raw, oneDayCity) : raw;

  if (!itineraryData.title || !itineraryData.dailyPlans || !Array.isArray(itineraryData.dailyPlans)) {
    throw new Error(`Invalid itinerary structure from ${provider}`);
  }
  restoreSpotIds(itineraryData.dailyPlans, spots);

  const normalized = normalizeDailyPlansForDisplay(
    sanitizeGeneratedDailyPlans(itineraryData.dailyPlans),
    itineraryData.insights
  );
  itineraryData.dailyPlans = normalized.dailyPlans;
  itineraryData.insights = normalized.insights;

  for (const day of itineraryData.dailyPlans) {
    if (!day.activities || !Array.isArray(day.activities) || day.activities.length === 0) {
      throw new Error("Generated day has no activities");
    }

    for (const activity of day.activities) {
      if (!activity.name || activity.name === "Location" || activity.name === "Breakfast" || activity.name === "Lunch" || activity.name === "Dinner" || isTipLikeActivity(activity)) {
        throw new Error(`Invalid activity generated by ${provider}`);
      }
    }
  }

  return itineraryData;
}

export async function generateWithOpenAI(systemPrompt: string, userPrompt: string): Promise<string> {
  const openai = getOpenAIClient();
  const completion = await openai.chat.completions.create({
    model: OPENAI_MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    response_format: { type: "json_object" },
    reasoning_effort: "none",
    max_completion_tokens: 6000,
  });

  return completion.choices[0].message.content || "{}";
}

export async function getOrCreateUserDbId(
  supabase: SupabaseClient,
  clerkUserId: string,
): Promise<string | null> {
  const { data: user, error: userError } = await supabase
    .from('users')
    .select('id')
    .eq('clerk_id', clerkUserId)
    .single();

  if (!userError && user) {
    return user.id;
  }

  const { data: newUser, error: createError } = await supabase
    .from('users')
    .insert([{ clerk_id: clerkUserId }])
    .select('id')
    .single();

  if (createError) {
    console.error('Error creating user:', createError);
    return null;
  }
  return newUser?.id ?? null;
}
