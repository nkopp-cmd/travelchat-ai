"use client";

import { useEffect, useState } from "react";
import { currentPagePath, signUpGateHref } from "@/lib/auth/gate-href";
import { CHECKIN_RADIUS_M, validSpotId, type HereNow as HereNowState } from "@/lib/spots/here-now";
import { distanceMeters, type GeoPoint } from "@/lib/spots/near";

// "Here now" (plan localley-spot-live-community item 3): only a COUNT of the last 2 h, never who.
// The 150 m test runs here with the browser position; the request carries only the spot id.
export function HereNow({ spotId, spot, user }: { spotId: string; spot: GeoPoint | null; user?: GeoPoint | null }) {
    const [state, setState] = useState<HereNowState | null>(null);
    const [busy, setBusy] = useState(false);
    const [needsAccount, setNeedsAccount] = useState(false);
    const valid = validSpotId(spotId);
    useEffect(() => {
        if (!valid) return;
        const controller = new AbortController();
        fetch(`/api/spots/${spotId}/here-now`, { signal: controller.signal, credentials: "same-origin" })
            .then((response) => (response.ok ? response.json() : null))
            .then((body: HereNowState | null) => { if (body) setState(body); })
            .catch(() => undefined);
        return () => controller.abort();
    }, [spotId, valid]);
    if (!valid || !state || state.status !== "ok") return null;
    const near = Boolean(user && spot) && distanceMeters(user as GeoPoint, spot as GeoPoint) <= CHECKIN_RADIUS_M;
    const checkIn = async () => {
        setBusy(true);
        try {
            const response = await fetch(`/api/spots/${spotId}/here-now`, { method: "POST", credentials: "same-origin" });
            if (response.status === 401) { setNeedsAccount(true); return; }
            const body = (await response.json().catch(() => null)) as HereNowState | null;
            if (body?.status === "ok") setState(body);
        } catch {
            // Offline: keep the old count; the visitor can tap again.
        } finally {
            setBusy(false);
        }
    };
    if (state.count === 0 && !near) return null;
    return (
        <div className="flex items-center gap-2 text-[13px]" data-testid="here-now">
            {state.count > 0 && (
                <span className="text-foreground" data-testid="here-now-count">
                    {state.count} here now
                </span>
            )}
            {state.mine && <span className="text-muted-foreground">· you checked in</span>}
            {near && !state.mine && !needsAccount && (
                <button type="button" onClick={checkIn} disabled={busy} data-testid="here-now-checkin"
                    className="inline-flex min-h-11 items-center rounded-xl bg-raised px-3 font-medium text-primary disabled:opacity-60">
                    I&apos;m here
                </button>
            )}
            {needsAccount && (
                <a href={signUpGateHref(currentPagePath())} className="min-h-11 inline-flex items-center font-medium text-primary">
                    Sign in to check in
                </a>
            )}
        </div>
    );
}
