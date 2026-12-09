"use client";

import { useState } from "react";

// Report one message, review or photo (item 5B). POST /api/ugc/report; two reports from different users hide it.
export type ReportTargetType = "message" | "message_image" | "review" | "review_image";
const REASONS: Array<[string, string]> = [
    ["spam", "Spam or advert"], ["abuse", "Abuse or hate"], ["unsafe", "Unsafe advice"], ["nudity", "Nudity"],
    ["personal_data", "Personal data"], ["wrong", "Wrong place"], ["other", "Other"],
];

export function ReportButton({ targetType, targetId, label = "Report" }: { targetType: ReportTargetType; targetId: string; label?: string }) {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState("spam");
    const [state, setState] = useState<"idle" | "sending" | "done" | string>("idle");

    if (state === "done") return <span className="text-xs text-muted-foreground" data-testid="ugc-reported">Reported. Thank you.</span>;
    if (!open) {
        return (
            <button type="button" data-testid="ugc-report" onClick={() => setOpen(true)}
                className="min-h-8 text-xs text-muted-foreground underline-offset-2 hover:underline">
                {label}
            </button>
        );
    }
    const send = async () => {
        setState("sending");
        try {
            const response = await fetch("/api/ugc/report", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ targetType, targetId, reason }),
            });
            if (response.ok) return setState("done");
            if (response.status === 401) return setState("Sign in to report.");
            const data = await response.json().catch(() => ({})) as { error?: string };
            setState(data.error ?? "Could not send. Try again.");
        } catch {
            setState("Could not send. Try again.");
        }
    };
    return (
        <span className="inline-flex flex-wrap items-center gap-2 text-xs" data-testid="ugc-report-form">
            <label className="sr-only" htmlFor={`reason-${targetType}-${targetId}`}>Reason</label>
            <select id={`reason-${targetType}-${targetId}`} value={reason} onChange={(e) => setReason(e.target.value)}
                className="min-h-8 rounded-md bg-surface px-2 text-xs">
                {REASONS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
            <button type="button" data-testid="ugc-report-send" disabled={state === "sending"} onClick={send}
                className="min-h-8 rounded-md bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50">
                Send report
            </button>
            <button type="button" onClick={() => { setOpen(false); setState("idle"); }} className="min-h-8 text-muted-foreground">Cancel</button>
            {state !== "idle" && state !== "sending" && <span role="alert" className="text-destructive">{state}</span>}
        </span>
    );
}
