"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ArrowRight, Calendar } from "@/components/ui/icons";
import { keptTripLabel } from "@/components/auth/kept-trip-line";
import { cn } from "@/lib/utils";
import {
  GENERATED_PREVIEW_PATH,
  generatedPreviewServerSnapshot,
  generatedPreviewSnapshot,
  parseGeneratedPreview,
  subscribeGeneratedPreview,
} from "@/lib/trips/generated-preview";

const DAY_MS = 86_400_000;

/** How long this browser still keeps the unsaved plan: "20 more hours", "1 more hour", "less than an hour". */
export function keptTripTimeLeft(createdAt: number, now = Date.now()): string {
  const hours = Math.floor((createdAt + DAY_MS - now) / 3_600_000);
  return hours < 1 ? "less than an hour" : `${hours} more ${hours === 1 ? "hour" : "hours"}`;
}

/**
 * A free plan is not saved to the account, so the dashboard and the trip list read as empty after the visitor made
 * one. Read from the copy this browser keeps (no request); the server HTML renders nothing.
 */
export function KeptTripCard({ className }: { className?: string }) {
  const raw = useSyncExternalStore(subscribeGeneratedPreview, generatedPreviewSnapshot, generatedPreviewServerSnapshot);
  const preview = parseGeneratedPreview(raw);
  const trip = keptTripLabel(preview);
  if (!preview || !trip) return null;
  return (
    <Link
      href={GENERATED_PREVIEW_PATH}
      data-testid="kept-trip-card"
      className={cn(
        "group flex min-h-11 w-full items-center gap-3 rounded-2xl bg-surface p-4 text-left shadow-surface transition-colors hover:bg-raised",
        className,
      )}
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
        <Calendar className="h-6 w-6" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words font-semibold">Open your plan: {trip.title}</span>
        <span className="block text-[13px] text-muted-foreground">
          {trip.detail}. Not saved yet, kept in this browser for {keptTripTimeLeft(preview.createdAt)}.
        </span>
      </span>
      <ArrowRight className="h-5 w-5 shrink-0 text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
    </Link>
  );
}
