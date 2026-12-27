"use client";

import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Camera, Download, Loader2, Instagram, CheckCircle, Sparkles, Archive, Share2, Cloud, ChevronDown, ExternalLink, X } from "@/components/ui/icons";
import Link from "next/link";
import { useToast } from "@/hooks/use-toast";
import { createStorySlideLoader, failFor, RefusedError, withRetries, type StorySlideLoader } from "@/lib/story-slide-loader";
import Image from "next/image";

interface ModelOption {
    provider: string;
    label: string;
    description: string;
    credits: number;
    available: boolean;
    tierLocked: boolean;
}

interface DayPlan {
    day: number;
    theme?: string;
    activities?: Array<{ name: string }>;
}

interface StoryDialogProps {
    itineraryId: string;
    itineraryTitle: string;
    totalDays: number;
    city?: string;
    dailyPlans?: DayPlan[];
}

type SlideType = "cover" | "day" | "summary";

interface StorySlide {
    type: SlideType;
    day?: number;
    label: string;
    url: string;
    aiBackground?: string; // base64 AI-generated background
}

/** Generate a descriptive filename for a story slide */
function getSlideFilename(slide: StorySlide, city?: string, totalDays?: number): string {
    const citySlug = city
        ? city.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "")
        : "trip";
    const daysStr = totalDays ? `${totalDays}days` : "";
    const slideSlug = slide.label.toLowerCase().replace(/\s+/g, "-");
    return `localley-${citySlug}-${daysStr}-${slideSlug}.png`;
}

/** Form field, R2 name and saved-link key of a slide: cover, day1, day2, ..., summary */
function getSlideKey(slide: StorySlide): string {
    return slide.type === "day" ? `day${slide.day}` : slide.type;
}

/** Direct download via <a download> — saves to Downloads/Files folder */
function downloadViaAnchor(blob: Blob, filename: string): void {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
}

/** Open native share sheet (mobile only) */
async function shareViaShareSheet(blob: Blob, filename: string): Promise<boolean> {
    const file = new File([blob], filename, { type: "image/png" });
    if (typeof navigator !== "undefined" && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
            await navigator.share({ files: [file] });
            return true;
        } catch (err) {
            if ((err as Error).name === "AbortError") return true; // User cancelled
        }
    }
    return false;
}

/**
 * On mobile: open share sheet (lets user save directly to Photos).
 * On desktop (or if share unavailable): standard <a download>.
 */
async function shareOrDownload(blob: Blob, filename: string): Promise<"shared" | "downloaded"> {
    const file = new File([blob], filename, { type: "image/png" });
    if (typeof navigator !== "undefined" && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
            await navigator.share({ files: [file] });
            return "shared";
        } catch (err) {
            if ((err as Error).name === "AbortError") return "shared"; // User dismissed
        }
    }
    downloadViaAnchor(blob, filename);
    return "downloaded";
}

export function StoryDialog({ itineraryId, itineraryTitle, totalDays, city, dailyPlans }: StoryDialogProps) {
    const [open, setOpen] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);
    const [slides, setSlides] = useState<StorySlide[]>([]);
    const [selectedSlide, setSelectedSlide] = useState<number>(0);
    const [downloadingIndex, setDownloadingIndex] = useState<number | null>(null);
    const [fullscreenSlide, setFullscreenSlide] = useState<number | null>(null);
    const [useAiBackgrounds, setUseAiBackgrounds] = useState(false);
    const [aiAvailable, setAiAvailable] = useState(false);

    const [generatingAi, setGeneratingAi] = useState(false);
    const [generationProgress, setGenerationProgress] = useState<string>("");
    const [isPaidUser, setIsPaidUser] = useState(false);
    const [aiQuota, setAiQuota] = useState<{ used: number; limit: number } | null>(null);
    const [brokenSlides, setBrokenSlides] = useState<Set<number>>(new Set());
    const [previewLoading, setPreviewLoading] = useState(false);
    const [cloudSaved, setCloudSaved] = useState(false);
    const [isSavingToCloud, setIsSavingToCloud] = useState(false);
    const [retentionDays, setRetentionDays] = useState<number | null>(null);
    const [userTier, setUserTier] = useState<string>("free");
    const [selectedModel, setSelectedModel] = useState<string | null>(null);
    const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
    const [savedSlides, setSavedSlides] = useState<Record<string, string> | null>(null);
    const [, setUsedProviders] = useState<string[]>([]);
    const { toast } = useToast();
    const slideLoader = useRef<StorySlideLoader | null>(null);
    // Slide url -> object URL of the one fetched PNG
    const [previews, setPreviews] = useState<Record<string, string>>({});
    useEffect(() => () => slideLoader.current?.dispose(), []);

    const handleImageError = (index: number) => {
        setBrokenSlides(prev => new Set(prev).add(index));
    };

    /** The slide's PNG. Fetched once; preview, cloud save, share and downloads all use the same blob. */
    const loadSlide = async (slide: StorySlide): Promise<Blob> => {
        const loader = (slideLoader.current ??= createStorySlideLoader());
        const { blob, previewUrl } = await loader.load(slide.url);
        if (slideLoader.current === loader) {
            setPreviews(prev => prev[slide.url] ? prev : { ...prev, [slide.url]: previewUrl });
        }
        return blob;
    };

    const showSlides = (newSlides: StorySlide[]) => {
        slideLoader.current?.dispose();
        const loader = slideLoader.current = createStorySlideLoader();
        setPreviews({});
        setSlides(newSlides);
        setSelectedSlide(0);
        newSlides.forEach((slide, index) => loadSlide(slide).catch((err) => {
            if (slideLoader.current !== loader) return; // A slide of an older story must not mark a new one broken
            console.error(`[STORY] Failed to load slide ${slide.label}:`, err);
            handleImageError(index);
        }));
    };

    // Check available image sources, models, and user tier — only once the dialog is first
    // opened (Nils 2026-10-23: lazy status fetches), so the itinerary page's first view makes
    // none of these calls (two dialog instances made six before).
    const [statusRequested, setStatusRequested] = useState(false);
    if (open && !statusRequested) setStatusRequested(true);
    useEffect(() => {
        if (!statusRequested) return;
        fetch("/api/images/story-background")
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then((data) => {
                setAiAvailable(data.sources?.ai ?? false);
                // Load model options from the API
                if (data.models && Array.isArray(data.models)) {
                    const currentModels = data.models.filter((m: ModelOption) => m.provider === "gemini");
                    setAvailableModels(currentModels);
                    // Auto-select the first available model
                    const firstAvailable = currentModels.find((m: ModelOption) => m.available);
                    if (firstAvailable) {
                        setSelectedModel(firstAvailable.provider);
                    }
                }
            })
            .catch((err) => {
                console.error("[STORY_DIALOG] Failed to check sources:", err);
                setAiAvailable(false);
            });

        fetch("/api/user/tier")
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then((data) => {
                const tier = data.tier || "free";
                setIsPaidUser(tier === "pro" || tier === "premium");
                setUserTier(tier);
            })
            .catch((err) => {
                console.error("[STORY_DIALOG] Failed to check tier:", err);
                setIsPaidUser(false);
            });

        fetch("/api/subscription/status")
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then((data) => {
                if (data.limits && data.usage) {
                    setAiQuota({
                        used: data.usage.aiImagesThisMonth || 0,
                        limit: data.limits.aiImagesPerMonth || 0,
                    });
                }
            })
            .catch(() => setAiQuota(null));
    }, [statusRequested]);

    // Auto-enable AI backgrounds when available and user has access (with quota remaining)
    useEffect(() => {
        if (aiAvailable && isPaidUser) {
            // Disable if quota exhausted
            if (aiQuota && aiQuota.limit > 0 && aiQuota.used >= aiQuota.limit) {
                setUseAiBackgrounds(false);
            } else {
                setUseAiBackgrounds(true);
            }
        }
    }, [aiAvailable, isPaidUser, aiQuota]);

    const generateSlides = () => {
        // Add paid=true query param for paid users to remove CTA
        const paidParam = isPaidUser ? "&paid=true" : "";
        // Cache-buster prevents browsers from showing stale gradient PNGs
        const cacheBust = `&_t=${Date.now()}`;

        const generatedSlides: StorySlide[] = [
            {
                type: "cover",
                label: "Cover",
                url: `/api/itineraries/${itineraryId}/story?slide=cover${paidParam}${cacheBust}`,
            },
        ];

        for (let i = 1; i <= totalDays; i++) {
            generatedSlides.push({
                type: "day",
                day: i,
                label: `Day ${i}`,
                url: `/api/itineraries/${itineraryId}/story?slide=day&day=${i}${paidParam}${cacheBust}`,
            });
        }

        generatedSlides.push({
            type: "summary",
            label: "Summary",
            url: `/api/itineraries/${itineraryId}/story?slide=summary${paidParam}${cacheBust}`,
        });

        return generatedSlides;
    };

    /**
     * Persist slides to cloud via FormData upload.
     * Uploads the PNGs the preview already loaded; only a slide that failed before is fetched again.
     * All or nothing: the server replaces the previous saved story, so a partial set would lose slides.
     */
    const persistSlidesToCloud = async (
        slidesToPersist: StorySlide[],
        itnId: string,
        onProgress?: (msg: string) => void,
    ): Promise<{ slides: Record<string, string>; retentionDays?: number } | null> => {
        const formData = new FormData();

        for (let i = 0; i < slidesToPersist.length; i++) {
            const slide = slidesToPersist[i];
            onProgress?.(`Rendering slide ${i + 1}/${slidesToPersist.length}...`);
            try {
                const blob = await loadSlide(slide);
                // A slide that failed earlier and loaded now is no longer broken
                setBrokenSlides(prev => prev.has(i) ? new Set([...prev].filter(index => index !== i)) : prev);
                formData.append(getSlideKey(slide), blob, `${getSlideKey(slide)}.png`);
            } catch (err) {
                console.error(`[STORY] Not saved, slide ${slide.label} is missing:`, err);
                return null;
            }
        }

        onProgress?.("Uploading to cloud...");
        try {
            return await withRetries(async () => {
                const response = await fetch(`/api/itineraries/${itnId}/story/persist`, {
                    method: "POST",
                    body: formData,
                });
                if (!response.ok) throw failFor(response.status);
                const data = await response.json();
                if (!data.success || slidesToPersist.some(slide => !data.slides?.[getSlideKey(slide)])) {
                    throw new Error("The server did not store every slide");
                }
                return { slides: data.slides, retentionDays: data.retentionDays };
            }, (error) => !(error instanceof RefusedError));
        } catch (err) {
            console.error("[STORY] Persist API failed:", err);
            return null;
        }
    };

    const generateBackground = async (
        slideType: "cover" | "day" | "summary",
        options: { theme: string; dayNumber?: number; activities?: string[]; excludeUrls?: string[]; slotIndex?: number }
    ): Promise<{ image: string; source: string; provider?: string } | undefined> => {
        if (!city) return undefined;
        console.log("[STORY] Generating background for:", { city, slideType, ...options });

        try {
            const requestBody = {
                type: slideType,
                city,
                theme: options.theme,
                dayNumber: options.dayNumber,
                activities: options.activities || [],
                preferAI: useAiBackgrounds,
                provider: useAiBackgrounds && selectedModel ? selectedModel : undefined,
                cacheKey: slideType === "day"
                    ? `${itineraryId}-day-${options.dayNumber}`
                    : `${itineraryId}-${slideType}`,
                excludeUrls: options.excludeUrls || [],
                slotIndex: options.slotIndex,
            };

            const response = await fetch("/api/images/story-background", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(requestBody),
            });

            if (!response.ok) {
                console.error("[STORY] Background API returned HTTP", response.status);
                return undefined;
            }

            const data = await response.json();
            console.log("[STORY] Response:", {
                success: data.success,
                hasImage: !!data.image,
                source: data.source,
                provider: data.provider,
                failedProviders: data.failedProviders,
                error: data.error,
            });

            if (data.success && data.image) {
                // Track which AI provider was actually used
                if (data.provider) {
                    setUsedProviders(prev => {
                        const next = [...new Set([...prev, data.provider])];
                        return next;
                    });
                }
                return { image: data.image, source: data.source, provider: data.provider };
            } else if (data.error) {
                console.error("[STORY] API returned error:", data.error, data.failedProviders);
                // Surface AI failures to the user
                if (data.failedProviders?.length > 0) {
                    const providerErrors = data.failedProviders
                        .map((fp: { provider: string; error: string }) => `${fp.provider}: ${fp.error}`)
                        .join(", ");
                    console.error("[STORY] Provider failures:", providerErrors);
                }
            }
        } catch (error) {
            console.error("[STORY] Background generation failed:", error);
        }
        return undefined;
    };

    const handleGenerate = async () => {
        setIsGenerating(true);
        setBrokenSlides(new Set());
        setCloudSaved(false);
        setRetentionDays(null);
        setSlides([]); // Clear stale slides from previous generation
        setUsedProviders([]); // Reset provider tracking
        const imageSources: string[] = [];

        try {
            if (city) {
                setGeneratingAi(true);

                const backgrounds: Record<string, string> = {};
                const totalSlides = 2 + totalDays; // cover + days + summary
                let completedCount = 0;
                const usedUrls: string[] = [];

                setGenerationProgress(`Generating backgrounds (0/${totalSlides})...`);
                toast({
                    title: "Generating backgrounds...",
                    description: `Creating ${totalSlides} images`,
                });

                // --- Phase 1: Generate cover first (await) so we get its URL for dedup ---
                const coverResult = await generateBackground("cover", {
                    theme: "iconic landmarks and stunning cityscape view",
                    excludeUrls: [],
                    slotIndex: 0,
                });
                completedCount++;
                setGenerationProgress(`Generated ${completedCount}/${totalSlides}...`);
                if (coverResult) {
                    backgrounds.cover = coverResult.image;
                    usedUrls.push(coverResult.image);
                    imageSources.push(coverResult.source);
                }

                // --- Phase 2: Generate all days + summary in parallel, excluding cover URL ---
                const phase2Promises: Promise<void>[] = [];

                for (let j = 0; j < totalDays; j++) {
                    const dayNumber = j + 1;
                    const dayPlan = dailyPlans?.[j];
                    const theme = dayPlan?.theme || `Day ${dayNumber} adventures`;
                    const activities = dayPlan?.activities?.map(a => a.name) || [];

                    phase2Promises.push(
                        generateBackground("day", {
                            theme,
                            dayNumber,
                            activities,
                            excludeUrls: [...usedUrls],
                            slotIndex: dayNumber,
                        }).then(result => {
                            completedCount++;
                            setGenerationProgress(`Generated ${completedCount}/${totalSlides}...`);
                            if (result) {
                                backgrounds[`day${dayNumber}`] = result.image;
                                usedUrls.push(result.image);
                                imageSources.push(result.source);
                            }
                        })
                    );
                }

                phase2Promises.push(
                    generateBackground("summary", {
                        theme: "beautiful panoramic travel scenery at sunset",
                        excludeUrls: [...usedUrls],
                        slotIndex: totalDays + 1,
                    }).then(result => {
                        completedCount++;
                        setGenerationProgress(`Generated ${completedCount}/${totalSlides}...`);
                        if (result) {
                            backgrounds.summary = result.image;
                            usedUrls.push(result.image);
                            imageSources.push(result.source);
                        }
                    })
                );

                await Promise.allSettled(phase2Promises);

                // --- Save backgrounds to database ---
                setGenerationProgress("Saving backgrounds...");
                let saveFailed = false;

                const bgToSave: Record<string, string> = {};
                if (backgrounds.cover) bgToSave.cover = backgrounds.cover;
                if (backgrounds.summary) bgToSave.summary = backgrounds.summary;
                for (let i = 1; i <= totalDays; i++) {
                    const dayKey = `day${i}`;
                    if (backgrounds[dayKey]) bgToSave[dayKey] = backgrounds[dayKey];
                }

                if (Object.keys(bgToSave).length > 0) {
                    console.log("[STORY] Saving backgrounds to database:", Object.keys(bgToSave));
                    try {
                        const saveRes = await fetch(`/api/itineraries/${itineraryId}/ai-backgrounds`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(bgToSave),
                        });
                        if (!saveRes.ok) {
                            const errText = await saveRes.text().catch(() => "unknown");
                            console.error("[STORY] Failed to save backgrounds:", saveRes.status, errText);
                            saveFailed = true;
                        } else {
                            console.log("[STORY] Backgrounds saved successfully");
                        }
                    } catch (err) {
                        console.error("[STORY] Save request failed:", err);
                        saveFailed = true;
                    }
                }

                setGeneratingAi(false);

                // Generate slides (so user can see them while save happens)
                const generatedSlides = generateSlides();
                showSlides(generatedSlides);

                // Persist rendered PNGs to Supabase Storage for sharing
                // Uses client-side rendering → FormData upload (avoids broken server-to-server fetch on Vercel)
                setGenerationProgress("Saving slides for sharing...");
                try {
                    const persistResult = await persistSlidesToCloud(generatedSlides, itineraryId, (progress) => {
                        setGenerationProgress(progress);
                    });
                    if (persistResult) {
                        setSavedSlides(persistResult.slides);
                        setCloudSaved(true);
                        if (persistResult.retentionDays) setRetentionDays(persistResult.retentionDays);
                        console.log("[STORY] Slides persisted for sharing:", Object.keys(persistResult.slides || {}));

                        // Send email notification after slides are persisted
                        if (isPaidUser) {
                            fetch(`/api/itineraries/${itineraryId}/notify-story-ready`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ city }),
                            }).catch(err => console.log("[STORY] Email notification skipped:", err));
                        }
                    }
                } catch (err) {
                    console.error("[STORY] Auto-persist failed:", err);
                }

                setGenerationProgress("");

                // Show accurate toast based on actual results
                const bgCount = Object.keys(bgToSave).length;
                if (bgCount === 0) {
                    toast({
                        title: "Stories ready (gradient fallback)",
                        description: "Background generation failed — slides use branded gradients",
                        variant: "destructive",
                    });
                } else if (saveFailed) {
                    toast({
                        title: "Stories generated",
                        description: `${bgCount} backgrounds created but failed to save`,
                        variant: "destructive",
                    });
                } else {
                    toast({
                        title: "Stories generated!",
                        description: `${generatedSlides.length} slides ready`,
                    });
                }
            } else {
                // No city — generate slides with gradient fallback
                const generatedSlides = generateSlides();
                showSlides(generatedSlides);
                toast({
                    title: "Stories generated!",
                    description: `${generatedSlides.length} slides ready (gradient backgrounds)`,
                });
            }
        } catch (error) {
            console.error("Error generating stories:", error);
            toast({
                title: "Generation failed",
                description: "Please try again",
                variant: "destructive",
            });
        } finally {
            setIsGenerating(false);
            setGeneratingAi(false);
            setGenerationProgress("");
        }
    };

    // Detect if Web Share API with files is available (mobile)
    const isMobileShare = typeof navigator !== "undefined" && !!navigator.canShare;

    const handleDownload = async (index: number) => {
        const slide = slides[index];
        if (!slide) return;

        setDownloadingIndex(index);
        try {
            const blob = await loadSlide(slide);
            const filename = getSlideFilename(slide, city, totalDays);
            downloadViaAnchor(blob, filename);

            toast({
                title: "Image saved!",
                description: "Check your Downloads folder",
            });
        } catch (error) {
            console.error("Download error:", error);
            toast({
                title: "Download failed",
                description: "Please try again",
                variant: "destructive",
            });
        } finally {
            setDownloadingIndex(null);
        }
    };

    const handleShare = async (index: number) => {
        const slide = slides[index];
        if (!slide) return;

        setDownloadingIndex(index);
        try {
            const blob = await loadSlide(slide);
            const filename = getSlideFilename(slide, city, totalDays);
            const shared = await shareViaShareSheet(blob, filename);

            if (shared) {
                toast({ title: "Shared!", description: `${slide.label} sent to share sheet` });
            } else {
                // Fallback to download if share not available
                downloadViaAnchor(blob, filename);
                toast({ title: "Image saved!", description: "Check your Downloads folder" });
            }
        } catch (error) {
            console.error("Share error:", error);
            toast({ title: "Share failed", description: "Please try again", variant: "destructive" });
        } finally {
            setDownloadingIndex(null);
        }
    };

    const handleDownloadAll = async () => {
        if (isMobileShare) {
            // On mobile, individual share sheets per slide is terrible UX — use ZIP instead
            await handleDownloadZip();
            return;
        }
        for (let i = 0; i < slides.length; i++) {
            await handleDownload(i);
            // Small delay between downloads
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    };

    const handleDownloadZip = async () => {
        setDownloadingIndex(-1); // -1 indicates "zipping all"
        try {
            const JSZip = (await import("jszip")).default;
            const zip = new JSZip();

            for (let i = 0; i < slides.length; i++) {
                setGenerationProgress(`Preparing ${i + 1}/${slides.length}...`);
                const slide = slides[i];
                try {
                    const blob = await loadSlide(slide);
                    zip.file(getSlideFilename(slide, city, totalDays), blob);
                } catch (err) {
                    console.error(`[STORY] ZIP: Failed to load slide ${i}:`, err); // Skip it instead of breaking entire ZIP
                }
            }

            setGenerationProgress("Creating ZIP...");
            const zipBlob = await zip.generateAsync({ type: "blob" });

            const citySlug = city?.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "trip";
            const zipFilename = `localley-${citySlug}-${totalDays}days-stories.zip`;

            // ZIP always uses <a download> (no benefit from share sheet)
            const url = window.URL.createObjectURL(zipBlob);
            const a = document.createElement("a");
            a.href = url;
            a.download = zipFilename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);

            toast({
                title: "Downloaded!",
                description: `All ${slides.length} slides saved as ZIP`,
            });
        } catch (error) {
            console.error("ZIP download error:", error);
            toast({
                title: "Download failed",
                description: "Please try again",
                variant: "destructive",
            });
        } finally {
            setDownloadingIndex(null);
            setGenerationProgress("");
        }
    };

    const handleSaveToCloud = async () => {
        setIsSavingToCloud(true);
        try {
            const result = await persistSlidesToCloud(slides, itineraryId, (progress) => {
                setGenerationProgress(progress);
            });

            if (!result) {
                throw new Error("Failed to save");
            }

            setCloudSaved(true);
            setSavedSlides(result.slides);
            if (result.retentionDays) setRetentionDays(result.retentionDays);

            toast({
                title: "Saved to Localley!",
                description: `Your story slides are saved for ${result.retentionDays} days`,
            });
        } catch (error) {
            console.error("[STORY] Cloud save error:", error);
            toast({
                title: "Save failed",
                description: "Could not save to cloud. Try downloading instead.",
                variant: "destructive",
            });
        } finally {
            setIsSavingToCloud(false);
            setGenerationProgress("");
        }
    };

    const selectedPreview = previews[slides[selectedSlide]?.url ?? ""];

    return (
        <>
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <Button className="gap-2">
                    <Sparkles className="h-4 w-4" />
                    <Instagram className="h-4 w-4" />
                    Stories
                </Button>
            </DialogTrigger>
            <DialogContent
                className="sm:max-w-2xl max-h-[90vh] overflow-y-auto flex flex-col"
                // The fullscreen view is outside this dialog: a tap there must not close the dialog under it.
                onInteractOutside={(e) => { if ((e.target as Element).closest("[data-story-fullscreen]")) e.preventDefault(); }}
            >
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <Camera className="h-5 w-5" />
                        Generate Story Slides
                    </DialogTitle>
                    <DialogDescription>
                        Create Instagram/TikTok-ready story slides for &quot;{itineraryTitle}&quot;
                    </DialogDescription>
                </DialogHeader>

                {slides.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-6 sm:py-12">
                        <div className="w-32 h-56 sm:w-48 sm:h-80 rounded-2xl bg-raised flex items-center justify-center mb-4 sm:mb-6 shadow-raised">
                            <div className="text-white text-center px-4">
                                <Instagram className="h-12 w-12 mx-auto mb-4 opacity-80" />
                                <p className="text-sm opacity-80">1080 × 1920</p>
                                <p className="text-xs opacity-60">Story Format</p>
                            </div>
                        </div>
                        <p className="text-muted-foreground text-center mb-4 max-w-sm">
                            Generate beautiful story slides optimized for Instagram and TikTok
                        </p>

                        {/* AI Backgrounds Toggle (only show if AI is available) */}
                        {aiAvailable && city && (
                            <div className="flex flex-col items-center gap-2 mb-6">
                                <div className="flex items-center gap-3 p-3 rounded-lg bg-primary/10">
                                    <Switch
                                        id="ai-backgrounds"
                                        checked={useAiBackgrounds}
                                        onCheckedChange={setUseAiBackgrounds}
                                        disabled={aiQuota !== null && aiQuota.limit > 0 && aiQuota.used >= aiQuota.limit}
                                    />
                                    <Label htmlFor="ai-backgrounds" className="flex items-center gap-2 cursor-pointer">
                                        <Sparkles className="h-4 w-4 text-primary" />
                                        <span className="text-sm">Use AI-generated backgrounds (Pro)</span>
                                    </Label>
                                </div>

                                {useAiBackgrounds && selectedModel && (
                                    <p className="text-xs text-muted-foreground text-center mt-2">
                                        This story will use ~{(availableModels.find(m => m.provider === selectedModel)?.credits || 3) * (totalDays + 2)} credits ({totalDays + 2} slides)
                                    </p>
                                )}

                                {aiQuota && isPaidUser && (
                                    <p className="text-xs text-muted-foreground">
                                        {aiQuota.limit - aiQuota.used > 0
                                            ? `${aiQuota.limit - aiQuota.used} credits remaining this month`
                                            : "Credit quota reached — branded gradients will be used"}
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Image source info */}
                        {city && (
                            <p className="text-xs text-muted-foreground text-center mb-4">
                                {useAiBackgrounds && aiAvailable
                                    ? "Using AI-generated images"
                                    : "Branded gradient backgrounds"}
                            </p>
                        )}

                        <Button
                            onClick={handleGenerate}
                            disabled={isGenerating}
                        >
                            {isGenerating ? (
                                <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    {generationProgress || (generatingAi ? "Generating AI backgrounds..." : "Generating...")}
                                </>
                            ) : (
                                <>
                                    {useAiBackgrounds ? (
                                        <Sparkles className="mr-2 h-4 w-4" />
                                    ) : (
                                        <Camera className="mr-2 h-4 w-4" />
                                    )}
                                    Generate {totalDays + 2} Slides
                                </>
                            )}
                        </Button>
                    </div>
                ) : (
                    <div className="flex flex-col gap-4 flex-1 overflow-hidden">
                        {/* Preview */}
                        <div className="flex gap-4 flex-1 min-h-0">
                            {/* Slide selector */}
                            <div className="flex flex-col gap-2 overflow-y-auto pr-2 w-24 flex-shrink-0">
                                {slides.map((slide, index) => (
                                    <button
                                        key={index}
                                        onClick={() => { setPreviewLoading(true); setSelectedSlide(index); }}
                                        className={`relative w-20 h-36 rounded-lg overflow-hidden transition-all flex-shrink-0 ${
                                            selectedSlide === index
                                                ? " "
                                                : " "
                                        }`}
                                    >
                                        {brokenSlides.has(index) ? (
                                            <div className="absolute inset-0 bg-raised flex items-center justify-center">
                                                <span className="text-white text-xs text-center px-1">{slide.label}</span>
                                            </div>
                                        ) : !previews[slide.url] ? (
                                            <div className="absolute inset-0 bg-raised flex items-center justify-center">
                                                <Loader2 className="h-5 w-5 text-muted-foreground animate-spin" />
                                            </div>
                                        ) : (
                                            <Image
                                                src={previews[slide.url]}
                                                alt={slide.label}
                                                fill
                                                className="object-cover"
                                                unoptimized
                                                onError={() => handleImageError(index)}
                                            />
                                        )}
                                        <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-xs py-1 text-center">
                                            {slide.label}
                                        </div>
                                    </button>
                                ))}
                            </div>

                            {/* Main preview — tap to open fullscreen */}
                            <div className="flex-1 flex flex-col items-center">
                                <button
                                    onClick={() => setFullscreenSlide(selectedSlide)}
                                    className="relative w-full max-w-[240px] aspect-[9/16] rounded-2xl overflow-hidden shadow-xl cursor-pointer transition-all"
                                >
                                    {brokenSlides.has(selectedSlide) ? (
                                        <div className="absolute inset-0 bg-raised flex items-center justify-center p-4">
                                            <span className="text-white text-lg font-bold text-center">{slides[selectedSlide]?.label || "Slide"}</span>
                                        </div>
                                    ) : (
                                        <>
                                            {selectedPreview && <Image
                                                src={selectedPreview}
                                                alt={slides[selectedSlide]?.label || ""}
                                                fill
                                                className="object-cover"
                                                unoptimized
                                                onError={() => handleImageError(selectedSlide)}
                                                onLoad={() => setPreviewLoading(false)}
                                            />}
                                            {(previewLoading || !selectedPreview) && (
                                                <div className="absolute inset-0 bg-black/30 flex items-center justify-center z-10">
                                                    <Loader2 className="h-8 w-8 text-white animate-spin" />
                                                </div>
                                            )}
                                        </>
                                    )}
                                </button>
                                <p className="text-sm text-muted-foreground mt-3">
                                    {slides[selectedSlide]?.label} • 1080 × 1920
                                </p>
                                {isMobileShare && (
                                    <p className="text-xs text-muted-foreground mt-1">
                                        Tap image to open full size
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap gap-2 items-center justify-between pt-4">
                            {/* Cloud Save (primary) */}
                            <div className="flex items-center gap-2">
                                <Button
                                    onClick={handleSaveToCloud}
                                    disabled={isSavingToCloud || cloudSaved || downloadingIndex !== null}
                                    className={cloudSaved
                                        ? "bg-raised text-foreground hover:bg-raised"
                                        : ""
                                    }
                                >
                                    {isSavingToCloud ? (
                                        <>
                                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                            {generationProgress || "Saving..."}
                                        </>
                                    ) : cloudSaved ? (
                                        <>
                                            <CheckCircle className="mr-2 h-4 w-4" />
                                            Saved
                                        </>
                                    ) : (
                                        <>
                                            <Cloud className="mr-2 h-4 w-4" />
                                            Save to Localley
                                        </>
                                    )}
                                </Button>
                                {cloudSaved && retentionDays && (
                                    <span className="text-xs text-muted-foreground">
                                        Stored for {retentionDays} days
                                    </span>
                                )}
                                {!cloudSaved && !isSavingToCloud && (
                                    <span className="text-xs text-muted-foreground hidden sm:inline">
                                        {userTier === "premium" ? "90 days" : userTier === "pro" ? "30 days" : "7 days"} cloud storage
                                    </span>
                                )}
                            </div>

                            {/* Download options */}
                            <div className="flex items-center gap-2">
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="outline" disabled={downloadingIndex !== null || isSavingToCloud}>
                                            {downloadingIndex !== null ? (
                                                <>
                                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                    {downloadingIndex === -1
                                                        ? (generationProgress || "Creating ZIP...")
                                                        : "Downloading..."}
                                                </>
                                            ) : (
                                                <>
                                                    <Download className="mr-2 h-4 w-4" />
                                                    Download
                                                    <ChevronDown className="ml-1 h-3 w-3" />
                                                </>
                                            )}
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuItem onClick={() => handleDownload(selectedSlide)}>
                                            <Download className="mr-2 h-4 w-4" />
                                            {isMobileShare ? "Share Current Slide" : "Download Current Slide"}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={handleDownloadZip}>
                                            <Archive className="mr-2 h-4 w-4" />
                                            Download All as ZIP
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                                {savedSlides && (
                                    <Link href={`/itineraries/${itineraryId}/stories`} target="_blank">
                                        <Button variant="outline" className="gap-2">
                                            <ExternalLink className="h-4 w-4" />
                                            Shareable Link
                                        </Button>
                                    </Link>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>

        {/* Fullscreen lightbox — plain <img> enables iOS long-press "Save Image" */}
        {fullscreenSlide !== null && slides[fullscreenSlide] && (
            <div
                className="fixed inset-0 z-[100] bg-black/90 flex flex-col items-center justify-center p-4"
                // The open dialog turns pointer events off for the whole page (Radix, on <body>).
                style={{ pointerEvents: "auto" }}
                data-story-fullscreen
                onClick={() => setFullscreenSlide(null)}
            >
                <button
                    onClick={() => setFullscreenSlide(null)}
                    aria-label="Close full screen"
                    className="absolute top-4 right-4 text-foreground/80 hover:text-foreground z-10"
                >
                    <X className="h-6 w-6" />
                </button>
                <div onClick={(e) => e.stopPropagation()}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        // The saved link first: iOS long-press saves it with a file name. Undefined while the slide loads.
                        src={savedSlides?.[getSlideKey(slides[fullscreenSlide])] || previews[slides[fullscreenSlide].url]}
                        // A save from another tab replaces the story and ends this saved link: show the loaded picture.
                        onError={(e) => {
                            const preview = previews[slides[fullscreenSlide].url];
                            if (preview && e.currentTarget.src !== preview) e.currentTarget.src = preview;
                        }}
                        alt={slides[fullscreenSlide].label}
                        className="max-h-[80vh] max-w-full object-contain rounded-xl"
                    />
                </div>
                <p className="text-muted-foreground text-sm mt-3">
                    {isMobileShare
                        ? "Long-press the image to save to Photos"
                        : slides[fullscreenSlide].label}
                </p>
                {!isMobileShare && (
                    <Button
                        variant="outline"
                        size="sm"
                        className="mt-2 text-foreground hover:bg-raised"
                        onClick={(e) => { e.stopPropagation(); handleDownload(fullscreenSlide); }}
                        disabled={downloadingIndex !== null}
                    >
                        <Download className="mr-2 h-4 w-4" />
                        Save Image
                    </Button>
                )}
            </div>
        )}
        </>
    );
}
