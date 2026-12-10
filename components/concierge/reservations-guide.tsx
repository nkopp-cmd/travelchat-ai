import Link from "next/link";

/** Content-first guide under the CN1 form: how it works, cost, tips. Shared by the page and its notice pages. */
export function ReservationsGuide() {
  return (
    <div className="mt-10 space-y-6 text-[15px] leading-7 text-muted-foreground [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_li]:ml-5 [&_li]:list-disc">
      <section>
        <h2>How it works</h2>
        <ol className="ml-5 list-decimal space-y-1">
          <li>Send the restaurant or pop-up, date, time and party size. Pay USD 15 by card.</li>
          <li>We contact the venue in Korean by phone, Catchtable or Naver Booking.</li>
          <li>You get an email with the confirmed time and any venue rules, normally within 24 hours.</li>
          <li>If we cannot confirm a table within 48 hours, we refund the full USD 15 automatically.</li>
        </ol>
      </section>
      <section>
        <h2>What it costs</h2>
        <ul>
          <li>USD 15 per request, for our booking work. This is a service fee; we never sell or resell a reservation.</li>
          <li>Some venues ask for a no-show deposit (often KRW 10,000-50,000 per person). We tell you the exact amount before we commit. You pay it at cost; we add nothing on top.</li>
          <li>Your meal is paid at the restaurant, as usual.</li>
        </ul>
      </section>
      <section>
        <h2>Good to know</h2>
        <ul>
          <li>Book 2-30 days ahead for the best chance. Popular tasting menus open on a fixed day each month and sell out in minutes; give us a second-choice date.</li>
          <li>Seoul restaurants often release a table after 10-15 minutes. Arrive on time.</li>
          <li>Not sure where to eat? Browse <Link prefetch={false} className="text-primary underline" href="/spots/city/seoul">places locals rate in Seoul</Link> first, then send us the name.</li>
        </ul>
      </section>
      <section>
        <h2>Questions</h2>
        <p>Email <a className="text-primary underline" href="mailto:hello@localley.io">hello@localley.io</a>. See our <Link prefetch={false} className="text-primary underline" href="/terms">terms</Link> and <Link prefetch={false} className="text-primary underline" href="/privacy">privacy policy</Link>.</p>
      </section>
    </div>
  );
}
