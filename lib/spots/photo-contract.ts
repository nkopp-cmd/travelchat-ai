export type PhotoGalleryResponse = {
    /** "challenge": the visitor must pass the Turnstile human check (POST /api/human) before the billed call. */
    status: "available" | "unavailable" | "challenge";
    photos: Array<{
        id: string;
        url: string;
        sourceLabel: string;
        attributions: Array<{ displayName: string; uri?: string }>;
    }>;
    message?: string;
};
