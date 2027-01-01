"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { MessageCircle, X } from "@/components/ui/icons";

type RoomComponent = ComponentType<{ spotId: string }>;
const SHEET_STATE = "llSpotChat";

/**
 * Spot chat over the current screen (Nils 2026-12-10: "people don't like to switch page and don't know how to get
 * back"). Bottom sheet on phones, right panel on wide screens. The X, a tap outside, Escape and the phone Back button
 * all close it and leave the map or page exactly where it was. The room code loads only on the first open.
 */
export function SpotRoomSheet({ spotId, spotName, open, onClose }: {
    spotId: string; spotName: string; open: boolean; onClose: () => void;
}) {
    const [Room, setRoom] = useState<RoomComponent | null>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const pushed = useRef(false);

    useEffect(() => {
        if (!open || Room) return;
        let cancelled = false;
        import("./spot-room").then((mod) => { if (!cancelled) setRoom(() => mod.SpotRoom); });
        return () => { cancelled = true; };
    }, [open, Room]);

    const close = useCallback(() => {
        // Drop our history entry; a late popstate only calls onClose a second time, which is harmless.
        if (pushed.current && window.history.state?.[SHEET_STATE] === spotId) {
            pushed.current = false;
            window.history.back();
        }
        onClose();
    }, [onClose, spotId]);

    // Back button closes the sheet instead of leaving the page: one history entry while it is open.
    useEffect(() => {
        if (!open) return;
        window.history.pushState({ ...(window.history.state ?? {}), [SHEET_STATE]: spotId }, "");
        pushed.current = true;
        const onPop = () => { pushed.current = false; onClose(); };
        const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
        window.addEventListener("popstate", onPop);
        window.addEventListener("keydown", onKey);
        closeButton.current?.focus();
        return () => {
            window.removeEventListener("popstate", onPop);
            window.removeEventListener("keydown", onKey);
        };
        // Only open/spotId may re-run this: re-running on a new close callback would push a second history entry.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, spotId]);

    if (!open || typeof document === "undefined") return null;
    return createPortal(
        <div data-testid="spot-room-sheet" className="fixed inset-0 z-[1000]">
            <button type="button" aria-label="Close chat" tabIndex={-1} onClick={close}
                className="absolute inset-0 h-full w-full cursor-default bg-black/50" />
            <div role="dialog" aria-modal="true" aria-label={`Chat about ${spotName}`}
                className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col rounded-t-2xl bg-background shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[420px] md:rounded-none md:rounded-l-2xl">
                <div className="flex items-center gap-3 px-4 pb-2 pt-3">
                    <p className="min-w-0 flex-1 truncate text-base font-semibold">{spotName}</p>
                    <button ref={closeButton} type="button" onClick={close} data-testid="spot-room-sheet-close"
                        aria-label="Close chat" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted">
                        <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
                    {Room ? <Room spotId={spotId} /> : <p className="p-4 text-sm text-muted-foreground">Loading chat…</p>}
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** Round chat button for the spot page: opens the same sheet, so the visitor never leaves the page. */
export function SpotChatButton({ spotId, spotName }: { spotId: string; spotName: string }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <div className="spot-nav-slot">
                <button type="button" onClick={() => setOpen(true)} data-testid="spot-chat-open" aria-label="Chat about this spot"
                    className="spot-nav-action fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:bottom-6">
                    <MessageCircle weight="fill" className="h-6 w-6" aria-hidden="true" />
                </button>
            </div>
            <SpotRoomSheet spotId={spotId} spotName={spotName} open={open} onClose={() => setOpen(false)} />
        </>
    );
}
