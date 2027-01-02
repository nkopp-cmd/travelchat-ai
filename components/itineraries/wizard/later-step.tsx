"use client";

import { useEffect, useState, type ComponentType } from "react";

// The city picker is the first screen, so the later steps are separate files. They are kept in state and not in
// next/dynamic: React holds a lazy part back for 300 ms after its "Loading" fallback, on every one of the steps.
const files: Record<number, () => Promise<ComponentType>> = {
  1: () => import("./step-duration").then((m) => m.StepDuration),
  2: () => import("./step-interests").then((m) => m.StepInterests),
  3: () => import("./step-preferences").then((m) => m.StepPreferences),
};
const loaded = new Map<number, ComponentType>();

async function loadStep(index: number) {
  const step = loaded.get(index) ?? await files[index]();
  loaded.set(index, step);
  return step;
}

/** Fetches the file of a step before its tap. No such step or a failed download: nothing happens, the step tries again. */
export function preloadStep(index: number) {
  if (files[index] && !loaded.has(index)) loadStep(index).catch(() => {});
}

export function LaterStep({ index }: { index: number }) {
  const [Step, setStep] = useState<ComponentType | null>(() => loaded.get(index) ?? null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (Step) return;
    let shown = true;
    loadStep(index).then((step) => { if (shown) setStep(() => step); }, (reason) => { if (shown) setError(reason); });
    return () => { shown = false; };
  }, [Step, index]);
  if (error) throw error; // The error page of the planner, as before.
  if (!Step) return <p role="status" className="px-4 py-8 text-center text-sm text-muted-foreground">Loading trip options…</p>;
  return <Step />;
}
