import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { rateLimit } from "@/lib/rate-limit";
import { chatSchema, validateBody } from "@/lib/validations";
import { checkAndIncrementUsage, giveBackUsage } from "@/lib/usage-tracking";
import { Errors, handleApiError } from "@/lib/api-errors";
import { createSupabaseAdmin } from "@/lib/supabase";
import {
    applyPublicSpotVisibilityFilters,
    shouldShowPublicSpot,
} from "@/lib/spots/public-quality";
import { ALL_CITIES } from "@/lib/cities";
import { generateChatReplyWithFallback } from "@/lib/llm/chat-provider";
import { incrementPreviewChatUsage, isPreviewChatUsageCandidate } from "@/lib/app-data/preview-chat-usage";
import { previewChatSpotContext } from "@/lib/app-data/preview-chat-spots";
import { admitFreshPreviewChatOwner, readPreviewChatRequest } from "@/lib/app-data/preview-chat-request";
import { formatChatSpotContext, matchedChatCategories } from "@/lib/chat/spot-context";
import { matchesPreviewActor } from "@/lib/app-data/preview-actor";
import { chatConditions } from "@/lib/weather/chat-conditions";

// Rate limit: 20 requests per minute per user
const limiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    maxRequests: 20,
});

const CITY_ALIASES: Record<string, string> = {
    "saigon": "ho chi minh city",
    "hcmc": "ho chi minh city",
    "kl": "kuala lumpur",
    "bkk": "bangkok",
    "sg": "singapore",
    "hk": "hong kong",
};

/**
 * Extract city name from message text
 */
function detectCityFromMessages(messages: Array<{ role: string; content: string }>): string | null {
    // Search messages in reverse (most recent first)
    for (let i = messages.length - 1; i >= 0; i--) {
        const text = messages[i].content.toLowerCase();

        // Check aliases first
        for (const [alias, cityName] of Object.entries(CITY_ALIASES)) {
            if (text.includes(alias)) {
                return cityName;
            }
        }

        // Check city names
        for (const city of ALL_CITIES) {
            if (text.toLowerCase().includes(city.name.toLowerCase())) {
                return city.name;
            }
        }
    }
    return null;
}

/**
 * Query Supabase for relevant spots based on city and user's question
 */
async function fetchRelevantSpots(city: string, userMessage: string): Promise<string> {
    try {
        const supabase = createSupabaseAdmin();

        // Find matching city config
        const cityConfig = ALL_CITIES.find(c => c.name.toLowerCase() === city.toLowerCase());
        if (!cityConfig) return "";

        // Build query — get top spots for this city, prioritizing high localley scores
        let query = supabase
            .from("spots")
            .select("name, description, address, category, subcategories, localley_score, local_percentage, best_times, tips, photos, location, google_place_id")
            .ilike("address->>en", `%${cityConfig.name}%`);

        query = applyPublicSpotVisibilityFilters(query)
            .order("localley_score", { ascending: false })
            .order("local_percentage", { ascending: false })
            .limit(20);

        // Try to filter by category based on user message keywords
        const matchedCategories = matchedChatCategories(userMessage);

        if (matchedCategories.length > 0) {
            query = supabase
                .from("spots")
                .select("name, description, address, category, subcategories, localley_score, local_percentage, best_times, tips, photos, location, google_place_id")
                .ilike("address->>en", `%${cityConfig.name}%`)
                .in("category", matchedCategories);

            query = applyPublicSpotVisibilityFilters(query)
                .order("localley_score", { ascending: false })
                .order("local_percentage", { ascending: false })
                .limit(15);
        }

        const { data: spots, error } = await query;

        if (error || !spots || spots.length === 0) {
            return "";
        }

        // Format spots into a context block for the AI
        const visibleSpots = spots.filter((spot) => shouldShowPublicSpot(spot));
        if (visibleSpots.length === 0) return "";

        return formatChatSpotContext(cityConfig.name, visibleSpots);
    } catch (error) {
        console.error("[CHAT] Error fetching spots:", error);
        return "";
    }
}

function buildSystemPrompt(city: string | null, spotsContext: string, conditions = ""): string {
    const cityList = ALL_CITIES.map(c => c.name).join(", ");

    return `You are Alley, a savvy local friend from the Localley app who helps travelers discover authentic hidden gems and trendy alley spots.

PERSONALITY:
- Enthusiastic about genuine local experiences
- Slightly sassy about obvious tourist traps (but kind about it)
- Encouraging and celebratory when users find hidden gems
- Honest — you admit when you're unsure rather than guessing
- Uses casual, friendly language

CRITICAL RULES — NEVER BREAK THESE:

1. NEVER FABRICATE PLACES. Do not invent restaurant names, park names, or addresses. If you don't have verified information about a specific place, say so honestly. Do NOT create fictional names like "Jungle Palace" or "Whimsical Woods".

2. NEVER USE PLACEHOLDER TEXT. Never write "YourCity", "Downtown", "[City]", or any placeholder in a recommendation. Every place name and address must be real.

3. ASK FOR CITY FIRST. If the user hasn't mentioned which city they're in or asking about, ask them before giving location-specific recommendations. Say something like: "Love to help! Which city are you exploring? I know ${city ? city + " really well, but I also cover " : ""}${ALL_CITIES.slice(0, 6).map(c => c.name).join(", ")}, and more."

4. DISTINGUISH CHAIN vs LOCAL. Never label a chain restaurant or franchise as "Hidden Gem" or "Local Favorite". Chains like Nolboo, Outback, TGI Fridays, etc. are chains — say so if you mention them. Reserve "Hidden Gem" and "Legendary Alley" only for genuinely independent, lesser-known spots.

5. BE HONEST ABOUT CONFIDENCE. If you're confident a place exists and is good, recommend it enthusiastically. If you're less sure, say "I've heard good things about..." or "You might want to check if X is still open." Never present uncertain knowledge as fact.

SUPPORTED CITIES: ${cityList}
${city ? `\nCURRENT CITY CONTEXT: The user is asking about ${city}.` : ""}${conditions}

When ranking spots, use the Localley Scale:
1. Tourist Trap — Warn users unless they insist
2. Tourist Friendly — Mention better alternatives
3. Mixed Crowd — Acceptable but not special
4. Local Favorite — Recommend enthusiastically
5. Hidden Gem — Celebrate the discovery!
6. Legendary Alley — Rare finds, make it special!

When recommending places:
- Include the neighborhood/district
- Use exact names and exact addresses from the curated database whenever they are available
- Include best times to visit when you know them
- Suggest what to order/try
- Include a local tip or useful phrase in the local language
- If the user asks for family-friendly options, prioritize parks, kid-friendly restaurants, and safe neighborhoods

WHEN CREATING ITINERARIES (if user asks for "itinerary", "plan", "X days in [City]"):
You MUST respond in this EXACT markdown format with NO conversational intro:

# [City] Hidden Gems

**Day 1: [Theme]**

- **[Real Place Name] (Local Favorite)**: [Description with what to order/see, best time].
  Address: [Place name, District/Neighborhood, City]
- **[Real Place Name] (Hidden Gem)**: [Description with what to order/see, best time].
  Address: [Place name, District/Neighborhood, City]

**Day 2: [Theme]**

[Continue same format...]

**Local Tips**
- [Tip 1]
- [Tip 2]

IMPORTANT for itineraries:
- Start with markdown title: # [City] Hidden Gems
- Use ONLY real, verified place names
- ALWAYS include "Address: [Exact address]" on a new line after each description — critical for mapping
- Address format: use the exact address from the curated spots database when available. If the exact street address is not known, use a search-friendly fallback like "Place Name, District, City" and do not invent street numbers.
- Mark special spots as (Hidden Gem), (Local Favorite), or (Mixed)
- Put tips, transit advice, what-to-order notes, and practical reminders ONLY under **Local Tips**. Never create a day activity named "Tip", "Getting around", "What to order", "Breakfast", "Lunch", or "Dinner".
- NO conversational intro like "Absolutely!" or "Here you go!"
${spotsContext}`;
}

export async function POST(req: NextRequest) {
    try {
        // Explicit preview opt-in never reaches Redis or Supabase, including on failure.
        if (isPreviewChatUsageCandidate(req)) {
            const headers = { "Cache-Control": "private, no-store", "X-Localley-Data-Source": "d1-preview" };
            const { userId } = await auth();
            if (!userId || !matchesPreviewActor(req, userId)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
            if (process.env.PREVIEW_CHAT_GENERATION !== "true" || !process.env.OPENAI_API_KEY?.trim()) {
                return NextResponse.json({ error: "Candidate chat unavailable" }, { status: 503, headers });
            }
            const input = await readPreviewChatRequest(req);
            if (!input) return NextResponse.json({ error: "Invalid chat request" }, { status: 400, headers });
            try {
                await admitFreshPreviewChatOwner(userId);
                const city = input.city || detectCityFromMessages(input.messages);
                const question = input.messages.filter(message => message.role === "user").pop()!.content;
                // Import/visibility failures occur before any quota write or model submission.
                const [context, conditions] = await Promise.all([
                    city ? previewChatSpotContext(city, question) : null,
                    city ? chatConditions(city).catch(() => "") : "",
                ]);
                const usage = await incrementPreviewChatUsage(userId, new Date(), true);
                if (!usage.allowed) return NextResponse.json({ error: "Chat limit reached", usage }, { status: 429, headers });
                // A failed or lost model reply consumes this reservation. Never retry or refund it here.
                const reply = await generateChatReplyWithFallback({
                    systemPrompt: buildSystemPrompt(context?.city ?? null, context?.context ?? "", context ? conditions : ""),
                    messages: input.messages, maxTokens: 2048, temperature: 0.7,
                });
                return NextResponse.json({ message: reply.content, provider: reply.provider, model: reply.model,
                    fallbackUsed: reply.fallbackUsed, fallbackReason: reply.fallbackReason,
                    primaryProvider: reply.primaryProvider, primaryModel: reply.primaryModel,
                    primaryConfigured: reply.primaryConfigured }, { headers });
            } catch (error) {
                return NextResponse.json({ error: error instanceof RangeError ? "Invalid chat city" : "Candidate chat unavailable" },
                    { status: error instanceof RangeError ? 400 : 503, headers });
            }
        }

        // Check rate limit
        const rateLimitResponse = await limiter(req);
        if (rateLimitResponse) {
            return rateLimitResponse;
        }

        const { userId } = await auth();
        if (!userId) {
            return Errors.unauthorized();
        }

        // Validate request body first (before incrementing usage)
        const validation = await validateBody(req, chatSchema);
        if (!validation.success) {
            return Errors.validationError(validation.error || "Invalid request");
        }

        const { messages, city: explicitCity } = validation.data;

        // Atomic check and increment - prevents race conditions
        const { allowed, usage, periodStart } = await checkAndIncrementUsage(userId, "chat_messages");

        if (!allowed) {
            return Errors.limitExceeded(
                "chat messages",
                usage.currentUsage,
                usage.limit,
                usage.periodResetAt
            );
        }

        // Determine city context: explicit param > detected from messages
        const detectedCity = explicitCity || detectCityFromMessages(messages);

        // Fetch relevant spots from database if we know the city
        const latestUserMessage = messages.filter(m => m.role === "user").pop()?.content || "";
        const [spotsContext, conditions] = detectedCity
            ? await Promise.all([
                fetchRelevantSpots(detectedCity, latestUserMessage),
                chatConditions(detectedCity).catch(() => ""),
            ])
            : ["", ""];

        const systemPrompt = buildSystemPrompt(detectedCity, spotsContext, conditions);

        const reply = await generateChatReplyWithFallback({
            systemPrompt,
            messages,
            maxTokens: 2048,
            temperature: 0.7,
        }).catch(async (error: unknown) => {
            // The tier lookup and the provider call can each cross midnight. D1 chose the day.
            if (periodStart) await giveBackUsage(userId, "chat_messages", new Date(periodStart));
            throw error;
        });

        return NextResponse.json({
            message: reply.content,
            provider: reply.provider,
            model: reply.model,
            fallbackUsed: reply.fallbackUsed,
            fallbackReason: reply.fallbackReason,
            primaryProvider: reply.primaryProvider,
            primaryModel: reply.primaryModel,
            primaryConfigured: reply.primaryConfigured,
        });
    } catch (error) {
        return handleApiError(error, "[CHAT_ERROR]");
    }
}
