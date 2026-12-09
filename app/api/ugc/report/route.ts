import { NextRequest, NextResponse } from "next/server";
import { appDataDb } from "@/lib/app-data/backend";
import { auth } from "@/lib/auth/server";
import { fileReport, type ReportDb } from "@/lib/ugc/reports";
import { parseReport } from "@/lib/ugc/rules";

// Report a spot-room message, a review or one of their photos (item 5). Session + same origin. Two reports from
// different users hide the item until an admin checks it.
const headers = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== request.nextUrl.origin) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    const { userId } = await auth(request.headers);
    if (!userId) return NextResponse.json({ error: "Sign in to report" }, { status: 401, headers });
    const report = parseReport(await request.json().catch(() => null));
    if (!report) return NextResponse.json({ error: "Bad report" }, { status: 400, headers });
    try {
        const result = await fileReport(appDataDb() as unknown as ReportDb, report, userId);
        if (result.status === "missing") return NextResponse.json({ error: "Not found" }, { status: 404, headers });
        if (result.status === "own") return NextResponse.json({ error: "You cannot report your own post" }, { status: 400, headers });
        if (result.status === "limited") return NextResponse.json({ error: "Too many reports today" }, { status: 429, headers });
        return NextResponse.json({ ok: true }, { headers });
    } catch (error) {
        console.error("[UGC_REPORT] failed", error instanceof Error ? error.message : "unknown");
        return NextResponse.json({ error: "Try again later" }, { status: 503, headers });
    }
}
