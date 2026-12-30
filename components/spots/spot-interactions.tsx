"use client";

import { Button } from "@/components/ui/button";
import { Share2, Heart, Check, Loader2 } from "@/components/ui/icons";
import { useState, useEffect, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { useUser } from "@/lib/auth/client";
import { useToast } from "@/hooks/use-toast";
import { currentPagePath, signUpGateHref } from "@/lib/auth/gate-href";
import { saveLimitToast } from "@/components/spots/save-limit-toast";
import { claimContinue, dropUnclaimedContinue, SAVE_SPOT_PREFIX, saveSpotAction, withContinue } from "@/lib/auth/resume-action";
import { absoluteUrl } from "@/lib/seo/meta";

interface SpotInteractionsProps {
    spotId: string;
    spotName: string;
}

export function SpotInteractions({ spotId, spotName }: SpotInteractionsProps) {
    const [isLiked, setIsLiked] = useState(false);
    const [isSharing, setIsSharing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const { toast } = useToast();
    const router = useRouter();
    const { isLoaded, isSignedIn } = useUser();
    const shareUrl = absoluteUrl(`/spots/${encodeURIComponent(spotId)}`);

    // Check if spot is already saved on mount
    useEffect(() => {
        // Runs after every claim of this render; drops a save-spot value that no card on the page owns.
        if (isLoaded) dropUnclaimedContinue(SAVE_SPOT_PREFIX);
        if (!isLoaded || !isSignedIn) {
            setIsLoading(false);
            return;
        }

        // Back from the sign-up gate for this spot: save it once (POST is idempotent), else read the saved state.
        const resume = claimContinue(saveSpotAction(spotId));
        const checkSavedStatus = async () => {
            setIsLoading(true);
            try {
                const response = resume
                    ? await fetch("/api/spots/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spotId }) })
                    : await fetch(`/api/spots/save?spotId=${spotId}`);
                const data = await response.json().catch(() => ({}));
                if (response.ok) setIsLiked(data.saved === true);
                if (resume) {
                    if (response.ok && data.saved === true) toast({ title: "Spot saved!", description: `${spotName} added to your saved spots` });
                    else toast(saveLimitToast(data, () => router.push("/pricing")) ?? { title: "Spot not saved", description: data.error?.message || "Could not save this spot. Please try again.", variant: "destructive" });
                }
            } catch {
                // Status read: fail silently. A resumed save must say it did not happen.
                if (resume) toast({ title: "Spot not saved", description: "Could not save this spot. Please try again.", variant: "destructive" });
            } finally {
                setIsLoading(false);
            }
        };
        checkSavedStatus();
        // toast/spotName are display-only; the resume runs once per spot.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isLoaded, isSignedIn, spotId]);

    const handleShare = async (event: MouseEvent<HTMLElement>) => {
        const details = event.currentTarget.closest("details");
        if (details?.open || (!navigator.share && !navigator.clipboard?.writeText)) return;
        event.preventDefault();
        if (isSharing) return;

        setIsSharing(true);

        try {
            // Try native share API first
            if (navigator.share) {
                await navigator.share({
                    title: spotName,
                    text: `Check out ${spotName} on Localley!`,
                    url: shareUrl,
                });

                const reward = isSignedIn ? await fetch("/api/gamification/award", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "share", spotId }),
                }).then((response) => response.ok ? response.json() : null).catch(() => null) : null;

                if (typeof reward?.xpAwarded === "number" && reward.xpAwarded > 0) {
                    toast({ title: "Shared successfully!", description: `+${reward.xpAwarded} XP earned for sharing` });
                } else {
                    toast({ title: "Shared successfully!" });
                }
            } else {
                // Fallback: copy to clipboard
                await navigator.clipboard.writeText(shareUrl);
                toast({
                    title: "Link copied!",
                    description: "Share link copied to clipboard",
                });
            }
        } catch (error) {
            if ((error as Error).name !== "AbortError") {
                if (details) details.open = true;
                toast({
                    title: "Share failed",
                    description: "Could not share this spot",
                    variant: "destructive",
                });
            }
        } finally {
            setIsSharing(false);
        }
    };

    const handleLike = async () => {
        if (!isSignedIn) {
            toast({
                title: "Create a free account to save spots",
                description: `Save ${spotName} to your trip list.`,
            });
            router.push(signUpGateHref(withContinue(currentPagePath(), saveSpotAction(spotId))));
            return;
        }

        const newLikedState = !isLiked;
        setIsSaving(true);

        try {
            const response = await fetch("/api/spots/save", {
                method: newLikedState ? "POST" : "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ spotId }),
            });

            if (!response.ok) {
                const full = saveLimitToast(await response.json().catch(() => null), () => router.push("/pricing"));
                if (full) { toast(full); return; }
                throw new Error("Failed to update saved status");
            }

            setIsLiked(newLikedState);

            if (newLikedState) {
                toast({
                    title: "Spot saved!",
                    description: `${spotName} added to your saved spots`,
                });
            } else {
                toast({
                    title: "Spot removed",
                    description: `${spotName} removed from saved spots`,
                });
            }
        } catch {
            toast({
                title: "Error",
                description: "Could not update saved status. Please try again.",
                variant: "destructive",
            });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="flex gap-2">
            <details className="relative">
                <Button asChild size="icon" variant="secondary"
                    className="h-10 w-10 cursor-pointer list-none rounded-full bg-white/10 text-white backdrop-blur-sm hover:bg-white/20 [&::-webkit-details-marker]:hidden">
                    <summary onClick={handleShare} aria-label={`Share ${spotName}`} aria-busy={isSharing}>
                        {isSharing ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
                    </summary>
                </Button>
                <label className="absolute right-0 top-full z-10 mt-2 block w-56 rounded-xl bg-raised p-3 text-sm text-foreground shadow-lg">
                    Spot link
                    <input type="text" readOnly value={shareUrl} className="mt-1.5 w-full rounded-md bg-background px-2 py-1.5" />
                </label>
            </details>
            <Button
                size="icon"
                variant="secondary"
                className={`rounded-full h-10 w-10 backdrop-blur-sm transition-colors ${isLiked
                        ? "bg-red-500/80 text-white hover:bg-red-600/80"
                        : "bg-white/10 hover:bg-white/20 text-white"
                    }`}
                onClick={handleLike}
                disabled={isSaving || isLoading || !isLoaded}
                aria-label={isLiked ? `Remove ${spotName} from saved spots` : `Save ${spotName}`}
                aria-pressed={isLiked}
                aria-busy={isSaving || isLoading}
            >
                {isSaving || isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                    <Heart className={`h-4 w-4 ${isLiked ? "fill-current" : ""}`} />
                )}
            </Button>
        </div>
    );
}
