import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CONCIERGE_PRICE_CENTS, TIME_WINDOWS } from "@/lib/concierge/request";
import { TURNSTILE_LOADER, TURNSTILE_SITE_KEY } from "@/lib/turnstile";

export const CONCIERGE_REQUEST_ACTION = "/api/concierge/request";

const label = "text-sm font-medium";
// The page is static: a spot-page link passes ?venue=<name>; fill the field in the browser (value, never HTML).
const VENUE_PREFILL = `(()=>{const v=new URLSearchParams(location.search).get("venue"),i=document.getElementById("concierge-venue");if(v&&i&&!i.value)i.value=v.slice(0,300)})()`;
// B17: count a started form (first input) for visitors from a phone-only result. The prefill above fires no input event.
const FORM_START = `(()=>{const f=document.currentScript.closest("form");if(f&&new URLSearchParams(location.search).get("from")==="phone-only")f.addEventListener("input",()=>{fetch("/api/seoul/book/step?s=form",{keepalive:true}).catch(()=>{})},{once:true})})()`;
const select = "flex h-12 w-full rounded-md bg-field text-field-foreground px-3 text-base shadow-xs outline-none focus-visible:ring-ring/50 focus-visible:ring-[3px]";

/** CN1 request form: plain HTML (0 KB JS besides the lazy Turnstile loader), posts to Stripe Checkout via the API. */
export function ConciergeForm({ className }: { className?: string }) {
  return (
    <form method="post" action={CONCIERGE_REQUEST_ACTION} data-turnstile="" data-testid="concierge-form"
      className={cn("grid gap-4 rounded-2xl bg-surface p-5 shadow-surface", className)}>
      <div className="grid gap-1.5">
        <label htmlFor="concierge-venue" className={label}>Restaurant or pop-up (name or link)</label>
        <Input id="concierge-venue" name="venue" required minLength={2} maxLength={300}
          placeholder="e.g. Mingles, or a Naver Map / Catchtable link" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1.5">
          <label htmlFor="concierge-date" className={label}>Date</label>
          <Input id="concierge-date" name="date" type="date" required />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="concierge-party" className={label}>People</label>
          <Input id="concierge-party" name="party" type="number" inputMode="numeric" min={1} max={20} defaultValue={2} required />
        </div>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="concierge-time" className={label}>Time</label>
        <select id="concierge-time" name="time" required className={select} defaultValue="dinner (19-21)">
          {TIME_WINDOWS.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
        </select>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="concierge-email" className={label}>Your email</label>
        <Input id="concierge-email" name="email" type="email" required autoComplete="email" inputMode="email" maxLength={254}
          placeholder="you@example.com" />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="concierge-note" className={label}>Notes (optional)</label>
        <Input id="concierge-note" name="note" maxLength={500} placeholder="Allergies, a second-choice time, a birthday..." />
      </div>
      {/* Honeypot: hidden from people and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[10000px] size-0 overflow-hidden">
        <label htmlFor="concierge-website">Website</label>
        <input id="concierge-website" type="text" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <Button type="submit" className="min-h-12 text-base font-semibold">
        Book my table: USD {CONCIERGE_PRICE_CENTS / 100}
      </Button>
      <div className="cf-turnstile empty:hidden" data-sitekey={TURNSTILE_SITE_KEY} data-action="concierge-request"
        data-appearance="interaction-only" data-size="flexible" />
      <p className="text-xs text-muted-foreground">
        Secure card payment by Stripe. Confirmed within 24 hours, or a full automatic refund after 48 hours.
      </p>
      <script dangerouslySetInnerHTML={{ __html: VENUE_PREFILL }} />
      <script dangerouslySetInnerHTML={{ __html: FORM_START }} />
      <script dangerouslySetInnerHTML={{ __html: TURNSTILE_LOADER }} />
    </form>
  );
}
