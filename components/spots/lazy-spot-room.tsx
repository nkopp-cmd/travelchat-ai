"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";

type RoomComponent = ComponentType<{ spotId: string }>;

/** The spot room code, its GET and its WebSocket load only when the section comes near the viewport. */
export function LazySpotRoom({ spotId }: { spotId: string }) {
    const holder = useRef<HTMLDivElement>(null);
    const [Room, setRoom] = useState<RoomComponent | null>(null);

    useEffect(() => {
        const node = holder.current;
        if (!node || Room) return;
        let cancelled = false;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                observer.disconnect();
                import("./spot-room").then((mod) => { if (!cancelled) setRoom(() => mod.SpotRoom); });
            }
        }, { rootMargin: "600px 0px" });
        observer.observe(node);
        return () => { cancelled = true; observer.disconnect(); };
    }, [Room]);

    if (Room) return <Room spotId={spotId} />;
    return <div ref={holder} data-testid="spot-room-placeholder" aria-hidden="true" />;
}
