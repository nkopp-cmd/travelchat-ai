"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { currentPagePath, signUpGateHref } from "@/lib/auth/gate-href";
import { PhotoGrid, type PhotoView } from "@/components/ugc/photo-grid";
import { PhotoPicker } from "@/components/ugc/photo-picker";
import { ReportButton } from "@/components/ugc/report-button";
import { saveDraft, takeDraft } from "@/lib/ugc/draft";
import { createTurnstileField } from "@/lib/turnstile-client";

// Spot room chat (item 4). One GET for the last 50 messages, then a read-only WebSocket to the spot's Durable
// Object for new ones. Reconnects with backoff, at most MAX_RECONNECTS times per page view, then stays on the
// last list. Posting is POST /api/spots/<id>/room; a 401 keeps the typed text (Push QE1) and shows the sign-up link;
// the text comes back into the box after sign-up.
export interface RoomMessage { id: string; author: string; body: string; createdAt: string; photos?: PhotoView[] }
const ROOM_PHOTOS_MAX = 4;
export const MAX_RECONNECTS = 5;
const SPOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function photoForm(body: string, photos: File[]): FormData {
    const form = new FormData();
    form.set("body", body);
    for (const photo of photos) form.append("photos", photo);
    return form;
}

function timeLabel(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const minutes = Math.round((Date.now() - date.getTime()) / 60_000);
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h`;
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function merge(list: RoomMessage[], extra: RoomMessage[]): RoomMessage[] {
    const seen = new Set(list.map((m) => m.id));
    const next = [...list, ...extra.filter((m) => !seen.has(m.id))];
    return next.slice(-100);
}

export function SpotRoom({ spotId }: { spotId: string }) {
    const [messages, setMessages] = useState<RoomMessage[] | null>(null);
    const [draft, setDraft] = useState("");
    const [photos, setPhotos] = useState<File[]>([]);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [needsSignIn, setNeedsSignIn] = useState(false);
    const valid = SPOT_ID.test(spotId);
    const human = useRef(createTurnstileField("spot-chat"));
    const humanBox = useRef<HTMLDivElement>(null);

    const load = useCallback(async (signal?: AbortSignal) => {
        const response = await fetch(`/api/spots/${spotId}/room`, { signal, cache: "no-store" });
        const data = await response.json() as { status: string; messages?: RoomMessage[] };
        if (data.status !== "ok" || !data.messages) return false;
        setMessages((old) => merge(old ?? [], data.messages ?? []));
        return true;
    }, [spotId]);

    useEffect(() => {
        if (!valid) return;
        const controller = new AbortController();
        let socket: WebSocket | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let attempts = 0;
        let stopped = false;
        const connect = () => {
            if (stopped || typeof WebSocket === "undefined") return;
            const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
            socket = new WebSocket(`${scheme}//${window.location.host}/ws/spot-room/${spotId}`);
            socket.onopen = () => {
                if (attempts > 0) void load(controller.signal).catch(() => undefined);
                attempts = 0;
            };
            socket.onmessage = (event) => {
                try {
                    const data = JSON.parse(String(event.data)) as { type?: string; message?: RoomMessage };
                    if (data.type === "message" && data.message?.id) setMessages((old) => merge(old ?? [], [data.message as RoomMessage]));
                } catch { /* ignore a bad frame */ }
            };
            socket.onclose = () => {
                socket = null;
                if (stopped || attempts >= MAX_RECONNECTS) return;
                attempts += 1;
                timer = setTimeout(connect, 1000 * 2 ** (attempts - 1));
            };
        };
        load(controller.signal).then((ok) => { if (ok) connect(); }).catch(() => undefined);
        return () => {
            stopped = true;
            controller.abort();
            if (timer) clearTimeout(timer);
            socket?.close(1000, "leave");
        };
    }, [spotId, valid, load]);

    // Push QE1: restore the text a signed-out visitor typed before sign-up.
    useEffect(() => {
        if (!valid) return;
        const kept = takeDraft("room", spotId);
        if (kept) setDraft(kept.text);
    }, [spotId, valid]);

    const send = async (event: FormEvent) => {
        event.preventDefault();
        const body = draft.trim();
        if ((!body && !photos.length) || sending) return;
        setSending(true);
        setError(null);
        try {
            const token = await human.current.token(humanBox.current);
            const response = await fetch(`/api/spots/${spotId}/room`, {
                method: "POST",
                ...(token ? { headers: { "X-Turnstile-Token": token } } : {}),
                ...(photos.length ? { body: photoForm(body, photos) } : {
                    headers: { "Content-Type": "application/json", ...(token ? { "X-Turnstile-Token": token } : {}) },
                    body: JSON.stringify({ body }),
                }),
            });
            human.current.reset();
            if (response.status === 401) { saveDraft("room", spotId, { text: draft }); setNeedsSignIn(true); return; }
            const data = await response.json().catch(() => ({})) as { status?: string; message?: RoomMessage; error?: string };
            if (!response.ok || data.status !== "ok" || !data.message) {
                setError(data.error ?? "Could not send. Try again.");
                return;
            }
            setMessages((old) => merge(old ?? [], [data.message as RoomMessage]));
            setDraft("");
            setPhotos([]);
        } catch {
            setError("Could not send. Try again.");
        } finally {
            setSending(false);
        }
    };

    if (!valid || messages === null) return null;
    return (
        <section data-testid="spot-room" aria-label="Spot chat" className="space-y-3 rounded-2xl bg-raised p-4">
            <h2 className="text-xl font-bold">Chat about this spot</h2>
            {messages.length === 0
                ? <p className="text-sm text-muted-foreground">No messages yet. Ask about queues, opening hours or what to order.</p>
                : (
                    <ol data-testid="spot-room-messages" aria-live="polite" className="max-h-80 space-y-2 overflow-y-auto">
                        {messages.map((m) => (
                            <li key={m.id} className="text-sm leading-6">
                                <span className="font-semibold">{m.author}</span>{" "}
                                <span className="text-xs text-muted-foreground">{timeLabel(m.createdAt)}</span>
                                {m.body && <p className="whitespace-pre-line break-words">{m.body}</p>}
                                <PhotoGrid photos={m.photos ?? []} parentId={m.id} reportType="message_image" alt={`Photo from ${m.author}`} />
                                <ReportButton targetType="message" targetId={m.id} />
                            </li>
                        ))}
                    </ol>
                )}
            {needsSignIn
                ? (
                    <Link data-testid="spot-room-signin" href={signUpGateHref(currentPagePath())}
                        className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">
                        {draft.trim() ? "Sign up to send your message" : "Sign in to join the chat"}
                    </Link>
                )
                : (
                    <form onSubmit={send} onFocus={() => void human.current.start(humanBox.current)} className="space-y-2">
                        <div className="flex items-end gap-2">
                        <label className="sr-only" htmlFor={`room-${spotId}`}>Message</label>
                        <textarea id={`room-${spotId}`} data-testid="spot-room-input" value={draft} maxLength={1000} rows={2}
                            onChange={(e) => setDraft(e.target.value)} placeholder="Ask or share a tip"
                            className="min-h-11 flex-1 resize-none rounded-lg bg-surface px-3 py-2 text-base" />
                        <button type="submit" data-testid="spot-room-send" disabled={sending || (!draft.trim() && !photos.length)}
                            className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                            Send
                        </button>
                        </div>
                        <PhotoPicker id={`room-photos-${spotId}`} files={photos} onChange={setPhotos} max={ROOM_PHOTOS_MAX} />
                        <div ref={humanBox} data-testid="spot-room-turnstile" className="empty:hidden" />
                    </form>
                )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </section>
    );
}
