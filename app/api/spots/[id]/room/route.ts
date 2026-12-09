import { NextRequest, NextResponse } from "next/server";
import { appDataDb } from "@/lib/app-data/backend";
import { currentUser } from "@/lib/auth/server";
import { broadcastRoomMessage } from "@/lib/spots/room-broadcast";
import { authorName, isMissingTable, listRoom, postRoomMessage, validSpotId, type RoomDb } from "@/lib/spots/room";

// Spot room (item 4). GET = the last 50 visible messages (public, read-only). POST = one message (session, same
// origin, 20 per 10 min per account). After the D1 write the SpotRoom Durable Object pushes it to open sockets.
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
    const payload = await request.json().catch(() => null) as { body?: unknown } | null;
    const db = database();
    if (!db) return NextResponse.json(unavailable, { status: 503, headers });
    const spotId = id.toLowerCase();
    try {
        const result = await postRoomMessage(db, {
            spotId, userId: user.id, author: authorName(user.firstName, user.lastName),
            body: payload?.body, now: new Date(), id: crypto.randomUUID(),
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
