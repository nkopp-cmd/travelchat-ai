import { NextRequest, NextResponse } from "next/server";
import { appDataDb } from "@/lib/app-data/backend";
import { currentUser } from "@/lib/auth/server";
import { deleteUgcPhotos } from "@/lib/ugc/photos";
import { broadcastRoomMessage } from "@/lib/spots/room-broadcast";
import { authorName, isMissingTable, listRoom, postRoomMessage, validSpotId, ROOM_PHOTOS_MAX, type RoomDb } from "@/lib/spots/room";
import { clientIp, verifyTurnstile } from "@/lib/turnstile";
import { readPhotoForm, storePhotoSet } from "@/lib/ugc/upload";

// Spot room (item 4). GET = the last 50 visible messages (public, read-only). POST = one message (session, same
// origin, 20 per 10 min per account). JSON {body} or multipart (body + up to 4 "photos"). After the D1 write the
// SpotRoom Durable Object pushes it to open sockets.
const headers = { "Cache-Control": "no-store" };
const unavailable = { status: "unavailable" } as const;

function database(): RoomDb | null {
    try { return appDataDb() as unknown as RoomDb; } catch { return null; }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!validSpotId(id)) return NextResponse.json({ error: "Bad spot" }, { status: 400, headers });
    const db = database();
    if (!db) return NextResponse.json(unavailable, { headers });
    try {
        return NextResponse.json(await listRoom(db, id.toLowerCase()), { headers });
    } catch (error) {
        if (!isMissingTable(error)) console.error("[SPOT_ROOM] list failed", error);
        return NextResponse.json(unavailable, { headers });
    }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!validSpotId(id)) return NextResponse.json({ error: "Bad spot" }, { status: 400, headers });
    const origin = request.headers.get("origin");
    if (!origin || origin !== request.nextUrl.origin) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    const user = await currentUser(request.headers);
    if (!user) return NextResponse.json({ error: "Sign in to post" }, { status: 401, headers });
    // Push N3: one Turnstile token per post in X-Turnstile-Token (off while TURNSTILE_SECRET_KEY is unset).
    const human = await verifyTurnstile(request.headers.get("x-turnstile-token"), { action: "spot-chat", ip: clientIp(request.headers) });
    if (human === "missing" || human === "failed") return NextResponse.json({ error: "Check failed. Wait a moment and send again." }, { status: 403, headers });
    const form = await readPhotoForm(request, ROOM_PHOTOS_MAX);
    if ("error" in form) return NextResponse.json({ error: form.error }, { status: 400, headers });
    const db = database();
    if (!db) return NextResponse.json(unavailable, { status: 503, headers });
    const spotId = id.toLowerCase();
    try {
        const messageId = crypto.randomUUID();
        const result = await postRoomMessage(db, {
            spotId, userId: user.id, author: authorName(user.firstName, user.lastName),
            body: form.body, now: new Date(), id: messageId, accountCreatedAt: user.createdAt,
            photoCount: form.photos.length,
            storePhotos: () => storePhotoSet(form.photos, "rooms", messageId),
            dropPhotos: deleteUgcPhotos,
        });
        if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 400, headers });
        if (result.status === "limited") return NextResponse.json({ error: "Slow down: 20 messages per 10 minutes." }, { status: 429, headers });
        await broadcastRoomMessage(spotId, result.message);
        return NextResponse.json(result, { status: 201, headers });
    } catch (error) {
        if (!isMissingTable(error)) console.error("[SPOT_ROOM] post failed", error);
        return NextResponse.json(unavailable, { status: 503, headers });
    }
}
