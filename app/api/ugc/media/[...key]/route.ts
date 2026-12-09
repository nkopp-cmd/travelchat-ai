import { NextRequest, NextResponse } from "next/server";
import { appDataDb } from "@/lib/app-data/backend";
import { photoVisible, type ReportDb } from "@/lib/ugc/reports";
import { parseUgcKey } from "@/lib/ugc/rules";
import { ugcBucket } from "@/lib/ugc/photos";

// Spot-room and review photos from R2 (item 5). Public like the rooms and reviews themselves, but only while the
// photo and its message/review are visible; a short cache lets a hidden photo disappear within 10 minutes.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ key: string[] }> }) {
    const key = (await params).key.join("/");
    const parsed = parseUgcKey(key);
    if (!parsed) return new NextResponse(null, { status: 404 });
    try {
        if (!(await photoVisible(appDataDb() as unknown as ReportDb, parsed.scope, parsed.largeKey))) return new NextResponse(null, { status: 404 });
        const object = await ugcBucket()?.get(key);
        if (!object) return new NextResponse(null, { status: 404 });
        return new NextResponse(object.body, {
            headers: { "content-type": "image/webp", "cache-control": "public, max-age=600", "x-content-type-options": "nosniff" },
        });
    } catch (error) {
        console.error("[UGC_MEDIA] failed", error instanceof Error ? error.message : "unknown");
        return new NextResponse(null, { status: 404 });
    }
}
