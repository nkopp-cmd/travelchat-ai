"use client";
import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useUser } from "@/lib/auth/client";
import { TIER_CONFIGS } from "@/lib/subscription";
import { Button } from "@/components/ui/button";
import { LocalleySignup } from "@/components/newsletter/localley-signup";
import { trackFunnelStep } from "@/lib/funnel-analytics";
import { dropPaymentParam, dropQueryParam, waitForPaidTier } from "@/lib/trips/paid-return";
import { useInAppBrowser } from "@/lib/in-app-browser";
import { GENERATED_PREVIEW_KEY, newsletterCitySlug, GENERATED_PREVIEW_PATH, type GeneratedPreview, parseGeneratedPreview, generatedPreviewSnapshot, generatedPreviewServerSnapshot, subscribeGeneratedPreview } from "@/lib/trips/generated-preview";

function Preview({ initialDraft }: { initialDraft: GeneratedPreview | null }) {
  const router = useRouter(), search = useSearchParams(), { isLoaded, isSignedIn } = useUser();
  const raw = useSyncExternalStore(subscribeGeneratedPreview, generatedPreviewSnapshot, generatedPreviewServerSnapshot);
  // The server copy (cookie + KV) renders in the first HTML; the browser copy takes over after hydration.
  const draft = useMemo(() => parseGeneratedPreview(raw) ?? initialDraft, [raw, initialDraft]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  // Push BN2: in a social-app WebView the kept trip lives only there; the email verify link opens the system browser.
  const inApp = useInAppBrowser();
  // Push BH1: the error shows next to the button that was used; automatic resumes report at the top.
  const [errorAt, setErrorAt] = useState<"top" | "bottom">("top");
  const viewed = useRef(false);
  // Push GB1: a trip loaded from the server (other browser after the verify link) is kept in this browser too, so the
  // Stripe return (?payment=success, no draft id) still finds it. The draft id leaves the address bar once loaded.
  useEffect(() => {
    if (!draft) return;
    dropQueryParam("draft");
    if (raw !== null) return;
    try { localStorage.setItem(GENERATED_PREVIEW_KEY, JSON.stringify(draft)); } catch { /* the server copy still covers 24 h */ }
  }, [draft, raw]);
  useEffect(() => {
    if (!draft || viewed.current) return;
    viewed.current = true;
    trackFunnelStep("preview_view", "preview");
  }, [draft]);
  const returned = useRef(false), paidReturn = useRef(search.get("payment") === "success"), unmounted = useRef(false);
  const [checkoutClosed, setCheckoutClosed] = useState(false);
  useEffect(() => { unmounted.current = false; return () => { unmounted.current = true; }; }, []);
  useEffect(() => {
    if (search.get("payment") !== "canceled") return;
    dropPaymentParam(); setCheckoutClosed(true);
  }, [search]);
  async function save(at: "top" | "bottom" = "top") {
    if (!draft || busy) return;
    setErrorAt(at);
    if (!isSignedIn) { router.push(`/sign-up?redirect_url=${encodeURIComponent(`${GENERATED_PREVIEW_PATH}?continue=save`)}`); return; }
    setBusy(true); setError("");
    try {
      // Always ask the server. A checkout URL or browser draft never grants paid access.
      const response = await fetch("/api/itineraries/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        draftId: draft.id, title: draft.itinerary.title, city: draft.itinerary.city, days: draft.itinerary.days,
        activities: draft.itinerary.dailyPlans, insights: draft.itinerary.insights, localScore: draft.itinerary.localScore,
      }) });
      const data = await response.json();
      if (response.status === 402) {
        if (paidReturn.current) throw new Error("Payment confirmation is still processing. Try saving again shortly; no new checkout is needed.");
        trackFunnelStep("checkout_start", "preview");
        const checkout = await fetch("/api/subscription/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tier: "pro", billingCycle: "monthly", returnTo: "itinerary-preview", source: "preview" }) });
        const result = await checkout.json();
        if (!checkout.ok || !result.url) throw new Error(result.error?.message || "Checkout is unavailable. Your itinerary is still here.");
        const target = new URL(result.url); if (target.protocol !== "https:" || target.hostname !== "checkout.stripe.com") throw new Error("Unexpected checkout address.");
        window.location.assign(target.toString()); return;
      }
      if (!response.ok || !data.id) throw new Error(data.error?.message || "Could not save. Your itinerary remains in this browser.");
      localStorage.removeItem(GENERATED_PREVIEW_KEY); router.push(`/itineraries/${data.id}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save your itinerary."); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!draft || !isLoaded || !isSignedIn || search.get("payment") !== "success" || returned.current) return;
    returned.current = true;
    // Bounded re-reads (webhook delay), then one save. Never another automatic checkout.
    void (async () => {
      const result = await waitForPaidTier(async () => { const r = await fetch("/api/subscription/status", { cache: "no-store" }); const s = await r.json(); return r.ok ? s.tier : null; }, { stopped: () => unmounted.current });
      if (result === "stopped") return;
      dropPaymentParam();
      if (result === "pending") { setError("Payment confirmation is still processing. Your itinerary is safe here. Try saving again shortly."); return; }
      await save();
    })();
    // The return is deliberately consumed once for this loaded draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, isLoaded, isSignedIn, search]);
  // Back from sign-up/sign-in after a signed-out Save: run that same save once (paid -> saved trip, free -> checkout).
  const resumed = useRef(false);
  useEffect(() => {
    if (!draft || !isLoaded || !isSignedIn || search.get("continue") !== "save" || search.has("payment") || resumed.current) return;
    resumed.current = true;
    dropQueryParam("continue");
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, isLoaded, isSignedIn, search]);
  // Push BO1: the email verify link opens another browser (system or mail app). The user is signed in there, but the
  // kept trip stays in the browser that made it, so say where it is instead of the plain start state.
  if (!draft && search.get("continue") === "save") return <section data-testid="preview-other-browser" className="mx-auto max-w-xl space-y-5 p-6"><h1 className="text-2xl font-semibold">Your trip is in the browser where you made it</h1><p>{isLoaded && isSignedIn ? "You are signed in. " : ""}Go back to that app or browser, open your trip and tap Save this trip there. It is kept there for 24 hours.</p><Button asChild variant="secondary"><Link href="/itineraries/new">Plan a new trip here</Link></Button></section>;
  if (!draft) return <section className="mx-auto max-w-xl space-y-5 p-6"><h1 className="text-2xl font-semibold">Start with a trip idea</h1><p>This browser has no current itinerary preview. Unsaved previews last 24 hours.</p><Button asChild><Link href="/itineraries/new">Start planning</Link></Button></section>;
  return <section aria-label="Generated itinerary" className="mx-auto w-full max-w-4xl space-y-8 px-4 py-8 sm:px-6">
    <header className="space-y-4"><p className="text-sm text-muted-foreground">Your trip, ready to explore · Not saved yet</p><h1 className="break-words text-3xl font-semibold tracking-tight sm:text-5xl">{draft.itinerary.title}</h1><p className="text-muted-foreground">{draft.itinerary.city} · {draft.itinerary.days} days</p><p>View your full itinerary free. Pro saves it to your account and unlocks editing, from ${TIER_CONFIGS.pro.price}/month. Existing paid members can save now.</p>{/* Push BH1: the save action sits in the first screen, not only after every stop. */}<Button data-testid="preview-save-top" disabled={!isLoaded || busy} onClick={() => void save("top")} className="min-h-12 h-auto w-full whitespace-normal sm:w-auto">{busy ? "Keeping your itinerary ready…" : "Save this trip"}</Button>{error && errorAt === "top" && <p role="alert">{error}</p>}{inApp ? <p data-testid="preview-inapp-note" className="text-sm text-foreground">Your trip is kept in this app&apos;s browser only. Sign up with email and a password. After you confirm the email, come back here and sign in with that password to save it.</p> : <p className="text-sm text-muted-foreground">Kept on this browser for 24 hours. Use the same browser to sign up and complete checkout.</p>}{checkoutClosed && <p role="status" data-testid="preview-checkout-closed" className="rounded-lg bg-raised px-4 py-3 text-sm text-foreground">Checkout closed. You were not charged. Your itinerary is still here.</p>}</header>
    {draft.itinerary.dailyPlans.map((day, i) => <section key={i} className="space-y-5 rounded-3xl bg-card p-5 shadow-lg sm:p-8"><div><p className="text-sm font-medium text-primary">Day {day.day}</p><h2 className="mt-2 text-xl font-semibold">{day.theme || `Explore ${draft.itinerary.city}`}</h2></div><ol className="space-y-6">{day.activities.map((activity, j) => <li key={j} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-4"><span className="text-sm text-muted-foreground">{activity.time || `${j + 1}`}</span><div className="min-w-0 space-y-2"><h3 className="break-words font-semibold">{activity.name}</h3>{activity.description && <p className="break-words text-sm leading-6 text-muted-foreground">{activity.description}</p>}{typeof activity.address === "string" && <p className="break-words text-sm text-muted-foreground">{activity.address}</p>}{(typeof activity.duration === "string" || typeof activity.cost === "string") && <p className="text-sm text-muted-foreground">{[activity.duration, activity.cost].filter((value): value is string => typeof value === "string").join(" · ")}</p>}</div></li>)}</ol></section>)}
    {draft.itinerary.insights && draft.itinerary.insights.length > 0 && <section className="space-y-3 rounded-3xl bg-card p-6"><h2 className="text-xl font-semibold">Good to know</h2><ul className="space-y-3 text-sm leading-6 text-muted-foreground">{draft.itinerary.insights.map((insight, i) => { const text = typeof insight === "string" ? insight : insight && typeof insight === "object" && "text" in insight && typeof insight.text === "string" ? insight.text : null; return text ? <li key={i}>{text}</li> : null; })}</ul></section>}
    <section className="space-y-4 rounded-3xl bg-secondary p-6"><h2 className="text-xl font-semibold">Make this trip yours</h2><p>Save it, then adjust the stops and timing. Pro is a subscription, not a charge for each edit.</p>{error && errorAt === "bottom" && <p role="alert">{error}</p>}<Button disabled={!isLoaded || busy} onClick={() => void save("bottom")} className="min-h-12 h-auto whitespace-normal">{busy ? "Keeping your itinerary ready…" : "Save & unlock editing"}</Button><p className="text-sm text-muted-foreground">No payment is needed to read this itinerary. Cancel checkout to return here.</p></section>
    {/* Not ready to pay: keep the visitor by email (double opt-in, plain form, 0 KB JS). */}
    <LocalleySignup source="preview" city={newsletterCitySlug(draft.itinerary.city)} heading={`More ${draft.itinerary.city} picks by email`} />
  </section>;
}
export default function PreviewClient({ initialDraft }: { initialDraft: GeneratedPreview | null }) { return <Suspense fallback={<p className="p-6">Opening your itinerary…</p>}><Preview initialDraft={initialDraft} /></Suspense>; }
