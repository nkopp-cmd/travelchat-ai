"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Star, Loader2, Calendar } from "@/components/ui/icons";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { reviewCandidateSuffix } from "@/lib/app-data/review-candidate-url";
import { PhotoPicker } from "@/components/ugc/photo-picker";
import { currentPagePath, signUpGateHref } from "@/lib/auth/gate-href";
import { saveDraft, takeDraft } from "@/lib/ugc/draft";

const REVIEW_PHOTOS_MAX = 6;
import { REVIEW_TEXT_MAX, REVIEW_TEXT_MIN, reviewText } from "@/lib/spots/review-rules";

interface ReviewFormProps {
    spotId: string;
    onSuccess?: () => void;
    existingReview?: {
        id: string;
        rating: number;
        comment: string | null;
        visit_date: string | null;
    };
}

export function ReviewForm({ spotId, onSuccess, existingReview }: ReviewFormProps) {
    const { isSignedIn } = useAuth();
    const { toast } = useToast();
    const [rating, setRating] = useState(existingReview?.rating || 0);
    const [hoveredRating, setHoveredRating] = useState(0);
    const [comment, setComment] = useState(existingReview?.comment || "");
    const [visitDate, setVisitDate] = useState(existingReview?.visit_date || "");
    const [loading, setLoading] = useState(false);

    const [photos, setPhotos] = useState<File[]>([]);
    const isEditing = !!existingReview;
    const [needsSignUp, setNeedsSignUp] = useState(false);

    // Push QE1: restore the review a signed-out visitor wrote before sign-up.
    useEffect(() => {
        if (isEditing) return;
        const kept = takeDraft("review", spotId);
        if (!kept) return;
        setComment(kept.text);
        if (kept.rating) setRating(kept.rating);
    }, [spotId, isEditing]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!isSignedIn) {
            saveDraft("review", spotId, { text: comment, rating });
            setNeedsSignUp(true);
            return;
        }

        if (rating === 0) {
            toast({
                title: "Rating required",
                description: "Please select a star rating",
                variant: "destructive",
            });
            return;
        }

        setLoading(true);

        try {
            const url = isEditing
                ? `/api/spots/${spotId}/reviews/${existingReview.id}`
                : `/api/spots/${spotId}/reviews`;

            const candidate = reviewCandidateSuffix();
            const response = await fetch(`${url}${candidate ? `?${candidate}` : ""}`, {
                method: isEditing ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    rating,
                    comment: comment.trim(),
                    visitDate: visitDate || null,
                }),
            });

            if (response.ok) {
                const saved = await response.json().catch(() => null) as { id?: string } | null;
                const reviewId = existingReview?.id ?? saved?.id;
                if (photos.length && reviewId) {
                    const form = new FormData();
                    for (const photo of photos) form.append("photos", photo);
                    const upload = await fetch(`/api/spots/${spotId}/reviews/${reviewId}/photos`, { method: "POST", body: form });
                    if (!upload.ok) {
                        const problem = await upload.json().catch(() => ({})) as { error?: string };
                        toast({ title: "Photos not saved", description: problem.error || "Your review is saved. Try the photos again.", variant: "destructive" });
                    } else {
                        setPhotos([]);
                    }
                }
                toast({
                    title: isEditing ? "Review updated!" : "Review submitted!",
                    description: "Thanks for sharing your experience",
                });
                if (!isEditing) {
                    setRating(0);
                    setComment("");
                    setVisitDate("");
                }
                onSuccess?.();
            } else {
                const error = await response.json();
                toast({
                    title: "Error",
                    description: error.error || "Failed to submit review",
                    variant: "destructive",
                });
            }
        } catch {
            toast({
                title: "Error",
                description: "Something went wrong. Please try again.",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    const displayRating = hoveredRating || rating;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-lg">
                    {isEditing ? "Edit Your Review" : "Write a Review"}
                </CardTitle>
            </CardHeader>
            <CardContent>
                <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Star Rating */}
                    <div className="space-y-2">
                        <Label>Your Rating</Label>
                        <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                    key={star}
                                    type="button"
                                    onClick={() => setRating(star)}
                                    onMouseEnter={() => setHoveredRating(star)}
                                    onMouseLeave={() => setHoveredRating(0)}
                                    aria-label={`Rate ${star} star${star === 1 ? "" : "s"}`}
                                    aria-pressed={rating === star}
                                    className="rounded p-1 transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    disabled={loading}
                                >
                                    <Star
                                        className={cn(
                                            "h-8 w-8 transition-colors",
                                            star <= displayRating
                                                ? "fill-yellow-400 text-yellow-400"
                                                : "text-gray-300"
                                        )}
                                    />
                                </button>
                            ))}
                            {displayRating > 0 && (
                                <span className="ml-2 text-sm text-muted-foreground">
                                    {displayRating === 1 && "Poor"}
                                    {displayRating === 2 && "Fair"}
                                    {displayRating === 3 && "Good"}
                                    {displayRating === 4 && "Very Good"}
                                    {displayRating === 5 && "Excellent"}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Comment */}
                    <div className="space-y-2">
                        <Label htmlFor="comment">Your review</Label>
                        <Textarea
                            id="comment"
                            placeholder="Share your experience... What made this spot special? Any tips for visitors?"
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                            minLength={REVIEW_TEXT_MIN}
                            maxLength={REVIEW_TEXT_MAX}
                            required
                            rows={4}
                            disabled={loading}
                        />
                        <p className="text-xs text-muted-foreground text-right">
                            {comment.trim().length < REVIEW_TEXT_MIN
                                ? `${REVIEW_TEXT_MIN - comment.trim().length} more characters`
                                : `${comment.length}/${REVIEW_TEXT_MAX}`}
                        </p>
                    </div>

                    {/* Visit Date */}
                    <div className="space-y-2">
                        <Label htmlFor="visitDate" className="flex items-center gap-2">
                            <Calendar className="h-4 w-4" />
                            When did you visit? (optional)
                        </Label>
                        <input
                            type="date"
                            id="visitDate"
                            value={visitDate}
                            onChange={(e) => setVisitDate(e.target.value)}
                            max={new Date().toISOString().split("T")[0]}
                            className="flex h-10 w-full rounded-md bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                            disabled={loading}
                        />
                    </div>

                    <PhotoPicker id={`review-photos-${spotId}`} files={photos} onChange={setPhotos} max={REVIEW_PHOTOS_MAX} />

                    {needsSignUp && (
                        <p data-testid="review-signup" className="rounded-lg bg-surface p-3 text-sm">
                            Your review is saved on this device.{" "}
                            <Link href={signUpGateHref(currentPagePath())} className="font-semibold text-primary underline underline-offset-2">
                                Sign up to post your review
                            </Link>
                        </p>
                    )}

                    {/* Submit */}
                    <Button
                        type="submit"
                        className="w-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700"
                        disabled={loading || rating === 0 || !reviewText(comment)}
                    >
                        {loading ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                {isEditing ? "Updating..." : "Submitting..."}
                            </>
                        ) : (
                            isEditing ? "Update Review" : "Submit Review"
                        )}
                    </Button>
                </form>
            </CardContent>
        </Card>
    );
}
