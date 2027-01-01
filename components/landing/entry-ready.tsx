"use client";

import { useEffect } from "react";

// The entry document may have queued a tap or received text before hydration.
export function useEntryReady(setQuery?: (value: string) => void) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("localley:entry-ready", { detail: setQuery }));
  }, [setQuery]);
}

export function EntryReady() {
  useEntryReady();
  return null;
}
