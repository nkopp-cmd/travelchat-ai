/**
 * AI image model credit costs and tier access configuration
 *
 * Each model costs a different number of credits per image.
 * Higher-tier models produce better quality but cost more credits.
 */

import type { ImageProvider } from "@/lib/image-provider";
import { AI_PICTURE_CREDITS, type SubscriptionTier } from "@/lib/subscription";
import { isImagenAvailable } from "@/lib/imagen";

export interface ModelInfo {
    credits: number;
    label: string;
    description: string;
}

export const MODEL_CREDITS: Record<ImageProvider, ModelInfo> = {
    flux: { credits: 1, label: "FLUX", description: "Fast, high-quality" },
    seedream: { credits: 2, label: "Seedream", description: "Rich detail, vivid colors" },
    gemini: { credits: AI_PICTURE_CREDITS, label: "AI backgrounds", description: "Custom travel backgrounds" },
};

/** Which models each tier can access */
export const TIER_MODELS: Record<SubscriptionTier, ImageProvider[]> = {
    free: [],
    pro: ["gemini"],
    premium: ["gemini"],
};

/** Get models available to a tier (filtered by API key availability) */
export function getAvailableModels(tier: SubscriptionTier): Array<{
    provider: ImageProvider;
    label: string;
    description: string;
    credits: number;
    available: boolean;
    tierLocked: boolean;
}> {
    const bypassTierCheck = process.env.BYPASS_IMAGE_TIER_CHECK === "true";
    const allProviders: ImageProvider[] = ["gemini"];
    const tierModels = bypassTierCheck ? allProviders : TIER_MODELS[tier];

    const apiAvailability: Record<ImageProvider, boolean> = {
        flux: false,
        seedream: false,
        gemini: isImagenAvailable(),
    };

    return allProviders.map((provider) => {
        const info = MODEL_CREDITS[provider];
        const hasApiKey = apiAvailability[provider];
        const hasTierAccess = tierModels.includes(provider);

        return {
            provider,
            label: info.label,
            description: info.description,
            credits: info.credits,
            available: hasApiKey && hasTierAccess,
            tierLocked: !hasTierAccess && !bypassTierCheck,
        };
    });
}

/** Get credit cost for a provider */
export function getModelCredits(provider: ImageProvider): number {
    return MODEL_CREDITS[provider].credits;
}

/** Check if a tier can use a specific model */
export function canUseTierModel(tier: SubscriptionTier, provider: ImageProvider): boolean {
    if (provider !== "gemini") return false;
    if (process.env.BYPASS_IMAGE_TIER_CHECK === "true") return true;
    return TIER_MODELS[tier].includes(provider);
}
