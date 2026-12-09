"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LOCATE_TIMEOUT_MS, type NearSpot, type NearSpotsResponse } from "@/lib/spots/near";

export type LocateStatus = "idle" | "asking" | "near" | "empty" | "denied" | "off" | "timeout" | "error";
export interface UserPoint { lat: number; lng: number }
/** The exact, moving position after the tap. Lives only in React state: never sent, never stored. */
export interface LivePoint extends UserPoint { accuracy: number }

/** Session only: closing the tab forgets it. Rounded to ~110 m, as the server query. */
export const LAST_POSITION_KEY = "ll-last-position";

function readSessionPoint(): UserPoint | null {
    try {
        const value = JSON.parse(sessionStorage.getItem(LAST_POSITION_KEY) ?? "null") as UserPoint | null;
        return value && Number.isFinite(value.lat) && Number.isFinite(value.lng) ? value : null;
    } catch {
        return null;
    }
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * "My location" for the /spots map (localley-mobile-map-ux-asia-growth.md item 2). Asks the browser for the
 * position only when called (a tap), never on load. One request for the nearest spots after a fix.
 */
export function useLocate(onNear?: () => void) {
    const [status, setStatus] = useState<LocateStatus>("idle");
    const [point, setPoint] = useState<UserPoint | null>(null);
    // Increments on each fix, so the map recentres on every tap, also at the same point.
    const [fix, setFix] = useState(0);
    const [spots, setSpots] = useState<NearSpot[]>([]);
    const [live, setLive] = useState<LivePoint | null>(null);
    const run = useRef(0);
    const watchId = useRef<number | null>(null);
    const onNearRef = useRef(onNear);
    useEffect(() => { onNearRef.current = onNear; }, [onNear]);

    // A position from earlier in this session shows the dot again (no prompt, no recentre).
    useEffect(() => {
        const saved = readSessionPoint();
        if (saved) queueMicrotask(() => setPoint((current) => current ?? saved));
    }, []);

    // Live updates after the opt-in tap: the dot, its accuracy ring and every distance follow the walk.
    const startWatch = useCallback((geo: Geolocation) => {
        if (watchId.current !== null) return;
        watchId.current = geo.watchPosition((position) => {
            setLive({ lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy });
        }, (error) => {
            if (error.code !== error.PERMISSION_DENIED || watchId.current === null) return;
            geo.clearWatch(watchId.current);
            watchId.current = null;
            setLive(null);
        }, { enableHighAccuracy: true, maximumAge: 5_000 });
    }, []);
    useEffect(() => () => {
        if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current);
        watchId.current = null;
    }, []);

    const locate = useCallback(() => {
        const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
        if (!geo) return setStatus("off");
        const id = ++run.current;
        setStatus("asking");
        // Some browsers never call back when the prompt is ignored: our own timer ends the wait.
        const timer = setTimeout(() => { if (run.current === id) { run.current++; setStatus("timeout"); } }, LOCATE_TIMEOUT_MS);
        geo.getCurrentPosition((position) => {
            if (run.current !== id) return;
            clearTimeout(timer);
            setLive({ lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy });
            startWatch(geo);
            // Only this rounded copy (~110 m) is kept for the session and sent for the nearest-spots query.
            const next = { lat: round(position.coords.latitude), lng: round(position.coords.longitude) };
            try { sessionStorage.setItem(LAST_POSITION_KEY, JSON.stringify(next)); } catch { /* private mode */ }
            fetch(`/api/spots/near?lat=${next.lat}&lng=${next.lng}`)
                .then((response) => response.json() as Promise<NearSpotsResponse>)
                .then((body) => {
                    if (run.current !== id) return;
                    if (body.status !== "ok") return setStatus("error");
                    setSpots(body.spots);
                    setPoint(next);
                    setFix((value) => value + 1);
                    setStatus(body.spots.length > 0 ? "near" : "empty");
                    if (body.spots.length > 0) onNearRef.current?.();
                })
                .catch(() => { if (run.current === id) setStatus("error"); });
        }, (error) => {
            if (run.current !== id) return;
            clearTimeout(timer);
            setStatus(error.code === error.PERMISSION_DENIED ? "denied" : error.code === error.TIMEOUT ? "timeout" : "off");
        }, { enableHighAccuracy: false, maximumAge: 300_000, timeout: LOCATE_TIMEOUT_MS });
    }, [startWatch]);

    /** Leaves "Near you" and hides the message; the dot stays. */
    const reset = useCallback(() => { run.current++; setStatus("idle"); }, []);

    return { status, point, live, fix, spots, locate, reset };
}
