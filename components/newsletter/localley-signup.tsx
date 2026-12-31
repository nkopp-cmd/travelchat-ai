import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { TURNSTILE_LOADER, TURNSTILE_SITE_KEY } from "@/lib/turnstile";

export const NEWSLETTER_SUBSCRIBE_ACTION = "/api/newsletter/subscribe";

/**
 * Localley's own newsletter sign-up (shared/plans/localley-newsletter.md). A plain HTML form: 0 KB JS, works without
 * scripts, posts to the double opt-in API. `source` names the page for list analytics (letters, digits, hyphens).
 */
export function LocalleySignup({ source, city, className, heading = "The Localley newsletter" }: {
  source: string;
  city?: string;
  className?: string;
  heading?: string;
}) {
  return (
    <aside className={cn("rounded-2xl bg-surface px-5 py-5 shadow-surface", className)} aria-labelledby={`newsletter-${source}`}>
      <p id={`newsletter-${source}`} className="font-semibold">{heading}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Asia picks that locals rate, plus how to pay, get around and plan your days. About twice a month, free.
      </p>
      <form method="post" action={NEWSLETTER_SUBSCRIBE_ACTION} data-turnstile="" className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <label htmlFor={`newsletter-email-${source}`} className="sr-only">Email address</label>
        <Input id={`newsletter-email-${source}`} type="email" name="email" required autoComplete="email"
          inputMode="email" placeholder="you@example.com" maxLength={254} className="sm:flex-1" />
        <input type="hidden" name="source" value={source} />
        {city ? <input type="hidden" name="city" value={city} /> : null}
        {/* Honeypot: hidden from people and screen readers; bots that fill it get the normal answer and no mail. */}
        <div aria-hidden="true" className="absolute -left-[10000px] size-0 overflow-hidden">
          <label htmlFor={`newsletter-website-${source}`}>Website</label>
          <input id={`newsletter-website-${source}`} type="text" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        <Button type="submit" className="min-h-12 font-semibold">Subscribe to newsletter</Button>
        {/* Push N3: Turnstile renders here after the first focus (api.js loads lazily); interaction-only widgets
            stay invisible for most people. */}
        <div className="cf-turnstile basis-full empty:hidden" data-sitekey={TURNSTILE_SITE_KEY} data-action="newsletter-signup"
          data-appearance="interaction-only" data-size="flexible" />
      </form>
      <script dangerouslySetInnerHTML={{ __html: TURNSTILE_LOADER }} />
      <p className="mt-2 text-xs text-muted-foreground">
        We send a confirmation link first. Unsubscribe in one click.{" "}
        {/* Push EK1: every page with the form links /newsletter, so Google can find the page (0 links before). */}
        {source !== "newsletter-page" ? <><Link href="/newsletter" prefetch={false} className="underline underline-offset-2">What you get</Link>{" · "}</> : null}
        <a href="/privacy" className="underline underline-offset-2">Privacy</a>
      </p>
    </aside>
  );
}
