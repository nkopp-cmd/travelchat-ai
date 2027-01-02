"use client";

import { Suspense, useState, type ReactNode } from "react";

// Stays false on the server and until the first page of this tab is hydrated (MainContentShell).
let started = false;

/** Tells later pages that the first load is over. */
export function markStarted() {
  started = true;
}

/**
 * The job of a loading.tsx, on a first load only: the skeleton streams before the page.
 * On a tap there is no skeleton: React would hold the finished page back until 300 ms after it.
 * The old page stays and fades on a slow network (lib/page-wait.ts).
 */
export function FirstLoad({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  const [first] = useState(() => !started);
  return first ? <Suspense fallback={fallback}>{children}</Suspense> : children;
}
