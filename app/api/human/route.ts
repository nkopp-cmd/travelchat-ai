import { NextRequest, NextResponse } from "next/server";
import { clientIp, verifyTurnstile } from "@/lib/turnstile";
import { HUMAN_COOKIE, HUMAN_PASS_SECONDS, issueHumanPass } from "@/lib/human-pass";

// Turns one Turnstile token (action "photos") into the human-pass cookie that the spot gallery needs.
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function POST(req: NextRequest) {
    let token: unknown;
    try {
        token = ((await req.json()) as { token?: unknown })?.token;
    } catch {
        token = undefined;
    }
    const verdict = await verifyTurnstile(token, { action: "photos", ip: clientIp(req.headers) });
    if (verdict === "off") return NextResponse.json({ ok: true }, { headers });
    if (verdict !== "ok") {
        console.log("[human-pass] outcome", JSON.stringify({ result: verdict }));
        return NextResponse.json({ ok: false }, { status: 403, headers });
    }
    const pass = await issueHumanPass(req.headers.get("user-agent") ?? "");
    const response = NextResponse.json({ ok: true }, { headers });
    if (pass) {
        response.cookies.set(HUMAN_COOKIE, pass, {
            httpOnly: true, secure: true, sameSite: "lax", path: "/api/spots", maxAge: HUMAN_PASS_SECONDS,
        });
    }
    console.log("[human-pass] outcome", JSON.stringify({ result: "ok" }));
    return response;
}
