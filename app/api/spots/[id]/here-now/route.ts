import { NextRequest, NextResponse } from "next/server";
import { appDataDb } from "@/lib/app-data/backend";
import { auth } from "@/lib/auth/server";
import { checkIn, hereNowCount, isMissingTable, nowSeconds, validSpotId, type CheckinDb, type HereNow } from "@/lib/spots/here-now";

// "Here now" for one spot: GET = anonymous count (+ "mine" when signed in), POST = check in (signed in).
// The body carries no position: the 150 m test runs in the browser (item 2: the position never reaches the server).
const headers = { "Cache-Control": "no-store" };
const unavailable: HereNow = { status: "unavailable" };

function database(): CheckinDb | null {
    try { return appDataDb() as unknown as CheckinDb; } catch { return null; }
}

async function answer(run: (db: CheckinDb) => Promise<HereNow>): Promise<NextResponse> {
    const db = database();
    if (!db) return NextResponse.json(unavailable, { headers });
    try {
        return NextResponse.json(await run(db), { headers });
    } catch (error) {
        if (!isMissingTable(error)) console.error("[HERE_NOW] D1 failed", error);
        return NextResponse.json(unavailable, { headers });
    }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!validSpotId(id)) return NextResponse.json({ error: "Bad spot" }, { status: 400, headers });
    const { userId } = await auth(request.headers);
    return answer((db) => hereNowCount(db, id, userId ?? null, nowSeconds()));
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!validSpotId(id)) return NextResponse.json({ error: "Bad spot" }, { status: 400, headers });
    const origin = request.headers.get("origin");
    if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    const { userId } = await auth(request.headers);
    if (!userId) return NextResponse.json({ error: "Sign in to check in" }, { status: 401, headers });
    return answer((db) => checkIn(db, id, userId, nowSeconds()));
}
