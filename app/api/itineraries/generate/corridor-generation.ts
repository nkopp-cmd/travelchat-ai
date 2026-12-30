import { logItineraryFormatFailure } from "./diagnostics";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase";
import { addThumbnailsToItinerary, addAIThumbnailsToItinerary } from "@/lib/activity-images";
import { hasFeature, SubscriptionTier } from "@/lib/subscription";
import { checkAndIncrementUsage, checkUsageLimit, getUserTier } from "@/lib/usage-tracking";
import { validateCityForItinerary } from "@/lib/cities";
import { Errors } from "@/lib/api-errors";
import { geocodeItineraryActivities } from "@/lib/geocoding";
import type { DailyPlan } from "@/lib/llm/types";
import { shouldShowPublicSpot } from "@/lib/spots/public-quality";
import { itinerarySpotPoolQuery } from "./spot-pool";
import { buildItineraryPlanPayload } from "@/lib/itineraries/normalize-daily-plans";
import { generateItineraryTextWithFallback } from "./provider-fallback";
import {
  buildItinerarySpotContext,
  getPaceStopRange,
  groundCoveredDays,
  fitItineraryPool,
  type ItineraryGroundingPreferences,
  type ItineraryGroundingSpot,
} from "@/lib/itineraries/grounded-generation";
import {
  MultiCityTripRequestSchema,
  PlannerValidationError,
  planCorridorTrip,
} from "@/lib/trips/corridor-planner";
import { buildCorridorRequest } from "@/lib/trips/wizard-corridor";
import { DRAFT_COOKIE, draftCookieOptions, keepServerDraft } from "@/lib/trips/preview-draft-store";
import {
  buildCorridorUserPrompt,
  corridorLegsFromPlan,
  corridorRouteLabel,
  corridorTransferInsights,
  splitDailyPlansByLeg,
} from "@/lib/itineraries/corridor-prompt";
import {
  OPENAI_MODEL,
  SYSTEM_PROMPT,
  generateWithOpenAI,
  getOrCreateUserDbId,
  parseAndSanitizeItinerary,
} from "./shared";

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

type CorridorInput = {
  destinations: Array<{ destinationSlug: string }>;
  totalDays: number;
};

type CorridorPreferences = {
  interests?: string[];
  budget?: "budget" | "cheap" | "moderate" | "luxury" | "splurge";
  localnessLevel?: number;
  pace?: "relaxed" | "moderate" | "active" | "packed";
  groupType?: "solo" | "couple" | "family" | "friends" | "business";
};

export async function handleCorridorGeneration({
  req,
  corridor,
  preferences,
  userId,
  isAnonymous,
  onTripTaken,
}: {
  req: NextRequest;
  corridor: CorridorInput;
  preferences: CorridorPreferences;
  userId: string | null;
  isAnonymous: boolean;
  /** Called when the trip was counted, so the caller can give it back when this function throws. */
  onTripTaken?: (at: Date) => void;
}): Promise<NextResponse> {
  if (process.env.MULTI_CITY_PREVIEW_API !== "on") {
    return notFound();
  }

  let tier: SubscriptionTier = "free";
  if (!isAnonymous && userId) {
    tier = await getUserTier(userId);
    const allowance = await checkUsageLimit(userId, "itineraries_created", tier);
    if (!allowance.allowed) {
      return Errors.limitExceeded(
        "itineraries",
        allowance.currentUsage,
        allowance.limit,
        allowance.periodResetAt,
      );
    }
  }

  const plannerRequest = buildCorridorRequest({
    destinationSlugs: corridor.destinations.map((item) => item.destinationSlug),
    totalDays: corridor.totalDays,
    budget: preferences.budget === "cheap" ? "cheap" : preferences.budget === "splurge" ? "splurge" : "moderate",
    pace: preferences.pace || "moderate",
    groupType: preferences.groupType || "solo",
    interests: preferences.interests || [],
  });

  const parsed = MultiCityTripRequestSchema.safeParse(plannerRequest);
  if (!parsed.success) {
    return Errors.validationError(
      parsed.error.issues.map((issue) => issue.message).join(" ") || "Invalid multi-city request",
    );
  }

  let plan;
  try {
    plan = planCorridorTrip(parsed.data);
  } catch (error) {
    if (error instanceof PlannerValidationError) {
      return NextResponse.json(
        { error: "unsupported_route", message: error.issues.map((issue) => issue.message).join(" ") },
        { status: 422 },
      );
    }
    throw error;
  }

  const cityNameBySlug: Record<string, string> = {};
  for (const stop of plan.stops) {
    const validation = validateCityForItinerary(stop.destinationSlug);
    if (!validation.valid || !validation.city) {
      return Errors.validationError(`City "${stop.destinationSlug}" is not available for itineraries yet.`);
    }
    cityNameBySlug[stop.destinationSlug] = validation.city.name;
  }

  const legs = corridorLegsFromPlan(plan, cityNameBySlug);
  const routeLabel = corridorRouteLabel(legs);
  const interests = preferences.interests || [];
  const pace = preferences.pace || "moderate";
  const localnessLevel = preferences.localnessLevel || 3;

  const supabase = createSupabaseAdmin();
  const groundingByLeg: Array<{ leg: (typeof legs)[number]; spots: ItineraryGroundingSpot[]; effective: ItineraryGroundingPreferences }> = [];
  for (const leg of legs) {
    const spotsQuery = itinerarySpotPoolQuery(supabase, leg.cityName);

    const { data: spots, error: spotsError } = await spotsQuery;
    if (spotsError) {
      throw new Error(`Could not load verified itinerary spots: ${spotsError.message}`);
    }
    const visibleSpots = (spots || []).filter((spot) => shouldShowPublicSpot(spot));
    const { spots: groundingSpots, covered, effective } = fitItineraryPool(visibleSpots as ItineraryGroundingSpot[], {
      days: leg.dayIndexes.length, interests, localnessLevel, pace,
    });
    if (!covered) {
      return NextResponse.json({
        error: "insufficient_verified_spots",
        message: `Localley does not yet have enough verified, photographed ${leg.cityName} spots for this leg of the trip. Try fewer days in ${leg.cityName}, a slower pace, or broader interests.`,
      }, { status: 422 });
    }
    groundingByLeg.push({ leg, spots: groundingSpots, effective });
  }

  if (!isAnonymous && userId) {
    const at = new Date();
    const { allowed, usage, tier: userTier } = await checkAndIncrementUsage(userId, "itineraries_created");
    tier = userTier;
    if (!allowed) {
      return Errors.limitExceeded(
        "itineraries",
        usage.currentUsage,
        usage.limit,
        usage.periodResetAt,
      );
    }
    onTripTaken?.(at);
  }

  // One number range over all cities, in the order of the candidate lists below.
  const numberedSpots = groundingByLeg.flatMap(({ spots }) => spots);
  const userPrompt = buildCorridorUserPrompt({
    plan,
    legs,
    totalDays: corridor.totalDays,
    interests,
    budget: preferences.budget,
    localnessLevel,
    pace,
    groupType: preferences.groupType,
    spotContextByLeg: groundingByLeg.map((entry, index) => ({
      slug: entry.leg.slug,
      cityName: entry.leg.cityName,
      context: [
        `For this city use ${entry.effective.pace === "flexible" ? "one stop per day" : entry.effective.pace + " pace"} and prioritize ${entry.effective.interests?.join(", ") || "general exploration"}.`,
        buildItinerarySpotContext(entry.spots, groundingByLeg.slice(0, index).flatMap(({ spots }) => spots).length),
      ].join("\n"),
    })),
  });

  const aiResponse = await generateItineraryTextWithFallback(
    {
      systemPrompt: SYSTEM_PROMPT,
      userPrompt,
      temperature: 0.8,
      maxTokens: 3000,
    },
    {
      generateWithOpenAI,
      openaiModel: OPENAI_MODEL,
    },
  );
  let rawContent = aiResponse.rawContent;
  let aiProvider = aiResponse.provider;
  let aiModel = aiResponse.model;
  let fallbackUsed = aiResponse.fallbackUsed;
  let fallbackReason = aiResponse.fallbackReason;

  let itineraryData;
  try {
    itineraryData = parseAndSanitizeItinerary(rawContent, aiProvider, numberedSpots);
  } catch {
    if (aiProvider === "glm") {
      logItineraryFormatFailure("glm", rawContent);
      rawContent = await generateWithOpenAI(SYSTEM_PROMPT, userPrompt);
      aiProvider = "openai";
      aiModel = OPENAI_MODEL;
      fallbackUsed = true;
      fallbackReason = "glm_invalid_json";
      itineraryData = parseAndSanitizeItinerary(rawContent, aiProvider, numberedSpots);
    } else {
      logItineraryFormatFailure("openai", rawContent);
      throw new Error("AI generated invalid response format. Please try again.");
    }
  }

  // A combined pool can move a stop across a border and reapply preferences a leg could not meet.
  const modelDays = itineraryData.dailyPlans;
  itineraryData.dailyPlans = groundingByLeg.flatMap(({ leg, spots, effective }) => {
    const input = leg.dayIndexes.map((day) => modelDays.find((item: { day: number }) => item.day === day) ?? { day });
    const grounded = groundCoveredDays(input, spots, effective);
    const { min, max } = getPaceStopRange(effective.pace);
    return grounded.map((plan, index) => {
      const count = plan.activities?.length ?? 0;
      if (count < min || count > max) throw new Error("Incomplete grounded corridor day");
      return { ...plan, day: leg.dayIndexes[index], city: leg.cityName };
    });
  });

  try {
    const chunks = splitDailyPlansByLeg(
      itineraryData.dailyPlans as Array<{ day: number }>,
      legs,
    );
    const geocodedChunks = [];
    for (const chunk of chunks) {
      geocodedChunks.push(await geocodeItineraryActivities(chunk.plans as DailyPlan[], chunk.leg.cityName));
    }
    itineraryData.dailyPlans = geocodedChunks.flat();
  } catch (geoError) {
    console.error("[generate-corridor] Geocoding failed (non-fatal):", geoError);
  }

  const useAIImages = !isAnonymous && hasFeature(tier, "activityImages") === "ai-generated";
  if (useAIImages) {
    itineraryData.dailyPlans = await addAIThumbnailsToItinerary(
      itineraryData.dailyPlans,
      routeLabel,
      6,
    );
  } else {
    itineraryData.dailyPlans = addThumbnailsToItinerary(itineraryData.dailyPlans, routeLabel);
  }

  const transferInsights = corridorTransferInsights(plan, cityNameBySlug);
  itineraryData.insights = [...(itineraryData.insights || []), ...transferInsights];

  let savedItinerary = null;
  if (!isAnonymous && userId) {
    const userDbId = await getOrCreateUserDbId(supabase, userId);
    if (userDbId) {
      const { data, error: saveError } = await supabase
        .from("itineraries")
        .insert([
          {
            user_id: userDbId,
            clerk_user_id: userId,
            title: itineraryData.title,
            subtitle: itineraryData.subtitle,
            city: routeLabel,
            days: corridor.totalDays,
            activities: buildItineraryPlanPayload(itineraryData.dailyPlans, itineraryData.insights),
            local_score: itineraryData.localScore,
            shared: false,
            highlights: itineraryData.highlights,
            estimated_cost: itineraryData.estimatedCost,
          },
        ])
        .select()
        .single();

      if (saveError) {
        console.error("Error saving corridor itinerary:", saveError);
      } else {
        savedItinerary = data;
      }
    } else {
      console.error("Cannot save itinerary: no user_id found");
    }

    try {
      await fetch(`${req.nextUrl.origin}/api/gamification/award`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cookie": req.headers.get("cookie") || "",
        },
        body: JSON.stringify({ action: "create_itinerary" }),
      });
    } catch (xpError) {
      console.error("Error awarding XP:", xpError);
    }
  }

  const itinerary = {
    id: savedItinerary?.id,
    ...itineraryData,
    city: routeLabel,
    days: corridor.totalDays,
    corridor: {
      route: routeLabel,
      legs: legs.map((leg) => ({
        slug: leg.slug,
        cityName: leg.cityName,
        nights: leg.nights,
        dayIndexes: leg.dayIndexes,
      })),
    },
  };
  // Anonymous trips open as a preview; keep a server copy so the preview page renders it in HTML.
  const preview = isAnonymous ? await keepServerDraft(itinerary) : null;
  const response = NextResponse.json({
    success: true,
    isAnonymous,
    itinerary,
    ...(preview && { preview: { id: preview.id } }),
    meta: {
      provider: aiProvider,
      model: aiModel,
      fallbackUsed,
      fallbackReason,
      primaryProvider: aiResponse.primaryProvider,
      primaryModel: aiResponse.primaryModel,
      primaryConfigured: aiResponse.primaryConfigured,
      plannerVersion: plan.plannerVersion,
    },
    ...(isAnonymous && {
      signupPrompt: {
        message: "Sign up to save this itinerary and create more!",
        benefits: [
          "Save and access your itineraries anytime",
          "Choose Pro or Premium for ongoing trip planning",
          "Chat with Alley for personalized tips",
          "Export to PDF and share with friends",
        ],
        signupUrl: "/sign-up",
      },
    }),
  });
  if (preview) response.cookies.set(DRAFT_COOKIE, preview.id, draftCookieOptions());
  return response;
}
