// Push one stored room message to the open sockets of its spot (SpotRoom Durable Object, item 4).
import type { RoomMessage } from "@/lib/spots/room";

interface SpotRoomNamespace { idFromName(name: string): unknown; get(id: unknown): { fetch(url: string, init: RequestInit): Promise<Response> } }
const cloudflareContextSymbol = Symbol.for("__cloudflare-context__");

function spotRoomBinding(): SpotRoomNamespace | null {
    const context = (globalThis as Record<symbol, { env?: Record<string, unknown> } | undefined>)[cloudflareContextSymbol];
    const binding = context?.env?.SPOT_ROOM as SpotRoomNamespace | undefined;
    return binding && typeof binding.idFromName === "function" ? binding : null;
}

/** Best effort: a failed push never fails the post (the message is in D1; clients see it on the next load). */
export async function broadcastRoomMessage(spotId: string, message: RoomMessage): Promise<void> {
    const room = spotRoomBinding();
    if (!room) return;
    try {
        await room.get(room.idFromName(spotId)).fetch("https://spot-room/broadcast", {
            method: "POST",
            body: JSON.stringify({ type: "message", message }),
        });
    } catch (error) {
        console.error("[SPOT_ROOM] broadcast failed", error);
    }
}

