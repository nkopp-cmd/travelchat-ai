import { NextResponse, type NextRequest } from "next/server";
import { ACCOUNT_HINT_COOKIE, hasAccountHint, hasValidSessionCookie } from "@/lib/auth/session-cookie";
import { safeRedirect, VERIFIED_PATH } from "@/lib/auth/redirect";
import { getCityBySlug } from "@/lib/cities";
import { spotsListingHref } from "@/lib/spots/hub-url";

// About one year (browsers cap cookie lifetime near 400 days). Value "1" only; httpOnly, no user data.
const ACCOUNT_HINT_OPTIONS = { path: "/", maxAge: 60 * 60 * 24 * 365, httpOnly: true, secure: true, sameSite: "lax" } as const;

// Public routes that don't require authentication. Patterns follow the old Clerk
// createRouteMatcher list: "(.*)" = any suffix, ":id" = one path segment.
const PUBLIC_ROUTES = [
    '/',
    '/sign-in(.*)',
    '/sign-up(.*)',
    '/forgot-password',
    '/verified',  // Verify-mail return hop: 307 to a same-site page (lib/auth/redirect.ts)
    '/reset-password',
    '/api/auth(.*)',  // Better Auth endpoints (sign-in, sign-up, callbacks, get-session)
    '/api/test-auth(.*)',  // Preview-only test mailbox; the route returns 404 unless AUTH_MAIL_MODE=outbox
    '/api/webhooks(.*)',
    '/api/subscription/webhook',  // Stripe webhook — must be public (no cookies on Stripe POST)
    '/api/connect/webhook',  // Stripe Connect webhook — must be public (no cookies on Stripe POST)
    '/guide/apply',  // Allow browsing the guide application page
    '/pricing(.*)',  // Allow anonymous users to see pricing
    '/help(.*)',  // Static phrase cards for travellers (no account data)
    '/blog(.*)',
    '/vs(.*)',    // Static planner comparison pages (lib/vs, no account data)  // Static journal posts and RSS (content/blog, no account data)
    '/privacy',  // Public privacy policy (Google OAuth branding needs it without sign-in)
    '/terms',  // Public terms of use
    '/credits',  // Public photo credits (licence attribution)
    '/credits/:city',  // Public photo credits of one city (Push AS3)
    '/newsletter(.*)',  // Newsletter sign-up, static answer pages, token button pages (no account data)
    '/api/newsletter/subscribe',  // Double opt-in form post: honeypot + per-IP limit in the route
    '/seoul/book(.*)',
    '/api/seoul/book/miss',  // B6 miss beacon: 204 only, the Worker log keeps ?q= for the research queue  // Seoul booking checker + venue answers (lib/seoul-book, static, no account data)
    '/api/seoul/book/step',  // B17 view/click/form-start beacon of phone-only results: 204 only
    '/seoul/reservations(.*)',  // CN1 concierge: static page + notices; status page is token-scoped and noindex
    '/api/concierge/request',  // CN1 form post: honeypot + Turnstile + per-IP limit, then Stripe Checkout
    '/api/concierge/sweep',  // CN1 48 h auto-refund sweep: acts only on the published rule, rate limited
    '/api/newsletter/confirm',  // Token-only POST from the confirm page
    '/api/newsletter/unsubscribe',  // Token-only POST, also RFC 8058 one-click from mail clients
    '/trending',  // Public viral-event index (R2 feed of public news sources)
    '/trending/:slug',  // Public viral-event page
    '/itineraries/preview', // Browser-only generated itinerary; no account data
    '/itineraries/new',  // Allow anonymous itinerary creation (1 free)
    '/api/itineraries/generate',  // Allow anonymous generation API
    '/api/itineraries/demo',  // Demo itinerary endpoint
    '/api/cities',  // City listing for destination picker (must work for anonymous users)
    '/api/conditions',  // Season + weather chips for the landing picks; fixed city list, cached
    '/api/conditions/:city',  // Planner trip outlook: season table + MET forecast for one reviewed city, cached
    '/api/events/referral',  // Landing referrer/UTM beacon: same-origin, rate-limited, no user data
    '/api/events/spots',  // Spot-card analytics beacon: same-origin, bounded daily aggregates, no user data
    '/api/help/open',  // Helper 5 nearby spots: public spot rows only, rate-limited in the route, no user data
    '/api/version',  // Release proof: the deployed commit sha (Gravity release lane smoke check)
    '/go/gyg',  // Push GC1: redirect to a GetYourGuide city search with our partner id; no user data, noindex
    '/go/book', // Push BK1: redirect to a partner booking search (GYG today; Klook/Booking when their ids exist); no user data, noindex
    '/api/itineraries/:id/story/media/:generation/:slide',  // Story slides: the route enforces owner/shared + unexpired.
    '/api/places/naver-local', // Bounded public KR name/address references; no app writes
    '/api/places/photo',  // Public spot image proxy; API key stays server-side
    '/api/spots/pins',  // Map pin index: public catalog coordinates for one filter, edge-cached
    '/api/spots/pins/:key',  // One map pin's card: public spot fields, fetched on tap
    '/api/spots/:id/room',  // Spot room: GET is public read-only; POST checks the session in the route
    '/api/spots/:id/here-now',  // "Here now" count per spot (GET anonymous); POST check-in checks the session in the route
    '/api/human',  // Turnstile token -> human-pass cookie for the spot gallery (lib/human-pass)
    '/api/spots/near',  // "My location" on the map: nearest public spot cards, rate-limited in the route, no user data
    '/api/ugc/media/(.*)',  // Spot-room and review photos; the route serves only visible photos
    '/api/spots/social-submissions(.*)',  // Public intake/status; server routes handle validation and rate limits
    '/api/cron/cleanup-stories',  // Cron; route enforces CRON_SECRET
    '/api/cron/process-social-submissions',  // Cron; route enforces CRON_SECRET
    '/api/cron/discover-spots-with-apify',  // Cron; route enforces CRON_SECRET
    '/api/cron/refresh-weekly-social-trends',  // Cron; route enforces CRON_SECRET
    '/api/cron/ai-provider-probe',  // Cron; route enforces CRON_SECRET
    '/api/cron/billing-reconcile',  // Cron; route enforces CRON_SECRET
    '/spots(.*)',  // Allow browsing spots without login
    '/og/pages/:key',  // Share cards for home, pricing, templates and help pages (fixed registry, no account data)
    '/templates(.*)',  // Allow browsing templates
    '/itineraries/:id/stories',  // Public stories download page
    '/og/shared/:code',  // Shared trip share card: text from a shared = true row only (404 otherwise), edge-cached
    '/shared/:code',  // Shared trip link: the page reads only rows with shared = true (404 otherwise); friends see it without an account
    '/api/itineraries/:id/export',  // Download on the shared page: GET only; the route enforces owner or shared = true
    '/api/itineraries/:id/story',  // The route enforces owner/public access before rendering.
    '/media/activity/:file',  // Public AI activity thumbnails (R2, hash names only)
    '/media/spot/:spotId/:file',  // Public own spot photos (R2, rows in spot_photos only)
    '/media/trip-story/:file',  // Public trip-story illustrations (R2, sha names only)
];

// Top-level sections with signed-in pages. A signed-out request there goes to sign-up/sign-in; any other unknown path
// falls through to Next.js, which answers 404 with app/not-found.tsx (a dead link must not show a sign-up wall, and
// crawlers must see 404, not a redirect). __tests__/middleware-sections.test.ts fails when a page outside the public
// routes is not covered here.
export const PRIVATE_SECTIONS = new Set([
    'admin', 'challenges', 'chat', 'community', 'dashboard', 'explore', 'guide', 'itineraries', 'leaderboard',
    'profile', 'settings', 'shared', 'spots', 'users', 'trpc', 'api',
]);

export const isPrivateSection = (pathname: string) => PRIVATE_SECTIONS.has(pathname.split('/')[1] ?? '');

const toRegExp = (pattern: string) =>
    new RegExp(`^${pattern
        .split("(.*)")
        .map((part) => part.replace(/[.+?^${}()|[\]\\*]/g, "\\$&").replace(/:[A-Za-z]+/g, "[^/]+"))
        .join(".*")}/?$`);

const PUBLIC_MATCHERS = PUBLIC_ROUTES.map(toRegExp);

export const isPublicRoute = (request: NextRequest) =>
    PUBLIC_MATCHERS.some((matcher) => matcher.test(request.nextUrl.pathname)) ||
    (request.method === 'POST' && /^\/api\/affiliates\/track\/?$/.test(request.nextUrl.pathname)) ||
    (request.method === 'GET' && request.nextUrl.hostname === 'localley-next-preview.nkopp.workers.dev' &&
        request.nextUrl.searchParams.get('data_candidate') === 'd1' &&
        process.env.AUTH_MAIL_MODE === 'outbox' && process.env.SUPABASE_READ_ONLY === 'true' &&
        /^\/shared\/[a-z0-9]{8}\/?$/.test(request.nextUrl.pathname)) ||
    (request.method === 'GET' && request.nextUrl.hostname === 'localley-next-preview.nkopp.workers.dev' &&
        /^\/api\/itineraries\/[^/]+\/story\/media\/[^/]+\/[^/]+\/?$/.test(request.nextUrl.pathname)) ||
    (request.method === 'GET' && /^\/api\/spots\/[^/]+\/(?:reviews|photos)\/?$/.test(request.nextUrl.pathname));

// Vercel redirected the apex to www; keep that on Cloudflare so there is one canonical
// host and one Better Auth cookie. Only the exact apex host is redirected (not
// next.localley.io or the cron self-reference host).
export const apexRedirect = (request: NextRequest) => {
    if (request.nextUrl.hostname !== 'localley.io') return null;
    const target = new URL(request.nextUrl.pathname + request.nextUrl.search, 'https://www.localley.io');
    return NextResponse.redirect(target, 301);
};

// Push FF1: city hubs moved from /spots?city=<slug> to /spots/city/<slug> (Google left the query hubs unindexed).
// The old URL, with any other filters, 301s to the path; an unknown city keeps the plain /spots answer.
export const spotsCityRedirect = (request: NextRequest) => {
    const { pathname, searchParams } = request.nextUrl;
    if (!['GET', 'HEAD'].includes(request.method) || (pathname !== '/spots' && pathname !== '/spots/')) return null;
    const city = searchParams.getAll('city');
    if (city.length !== 1 || !getCityBySlug(city[0])) return null;
    return NextResponse.redirect(new URL(spotsListingHref(searchParams), request.url), 301);
};

// Supabase exit gate 3 (shared/plans/localley-decisions.md 2026-10-24): during the final import every mutating request
// (API, Server Actions, webhooks) gets 503 + Retry-After, so nothing is written to either store and Stripe retries.
// Sign-in stays open: Better Auth lives in AUTH_DB, outside the move.
export const writeFreeze = (request: NextRequest) => {
    if (process.env.DATA_WRITE_FREEZE !== 'true' || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return null;
    if (/^\/api\/auth(?:\/|$)/.test(request.nextUrl.pathname)) return null;
    return NextResponse.json({ error: "Localley is moving to a new database. Please try again in a few minutes.", code: "write_freeze" }, {
        status: 503, headers: { 'Retry-After': '600', 'Cache-Control': 'no-store' },
    });
};

// Better Auth's /api/auth/verify-email has no errorCallbackURL: an expired or used link lands on the
// callbackURL page with ?error=<code>, which no page reads. Send it to sign-in, which explains the
// expired link, offers a new one and keeps the page to return to.
const VERIFY_LINK_ERRORS = new Set(['TOKEN_EXPIRED', 'INVALID_TOKEN', 'USER_NOT_FOUND', 'INVALID_USER']);
export const verifyLinkErrorRedirect = (request: NextRequest) => {
    const { pathname, searchParams } = request.nextUrl;
    if (!['GET', 'HEAD'].includes(request.method) || /^\/(?:api|trpc|sign-in|reset-password)(?:\/|$)/.test(pathname)) return null;
    // /reset-password reads its own ?error=INVALID_TOKEN (Better Auth reset link) and offers a new link.
    if (!VERIFY_LINK_ERRORS.has(searchParams.get('error') ?? '')) return null;
    const rest = new URLSearchParams(searchParams);
    rest.delete('error');
    const page = pathname.replace(/\/$/, '') === VERIFIED_PATH
        ? safeRedirect(rest.get('to'))
        : pathname + (rest.size ? `?${rest}` : '');
    const target = new URL('/sign-in', request.url);
    target.searchParams.set('error', 'link');
    if (page !== '/dashboard') target.searchParams.set('redirect_url', page);
    return NextResponse.redirect(target, 307);
};

export default async function middleware(request: NextRequest) {
    const redirect = apexRedirect(request);
    if (redirect) return redirect;
    const hubMove = spotsCityRedirect(request);
    if (hubMove) return hubMove;
    const frozen = writeFreeze(request);
    if (frozen) return frozen;
    const verifyError = verifyLinkErrorRedirect(request);
    if (verifyError) return verifyError;
    // The landing page has no Server Actions or mutation contract. Refuse before
    // Next.js can decode an unsolicited action/form body or enter its renderer.
    if (request.nextUrl.pathname === '/' && !['GET', 'HEAD'].includes(request.method)) {
        return NextResponse.json({ error: "Method not allowed" }, {
            status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
        });
    }
    if (isPublicRoute(request)) return NextResponse.next();
    if (await hasValidSessionCookie(request.headers, process.env.BETTER_AUTH_SECRET)) {
        const next = NextResponse.next();
        // The hint outlives sign-out (Better Auth clears its own cookies), so a returning visitor still gets the sign-in form.
        if (!request.cookies.has(ACCOUNT_HINT_COOKIE)) next.cookies.set(ACCOUNT_HINT_COOKIE, "1", ACCOUNT_HINT_OPTIONS);
        return next;
    }

    // Unknown paths: Next.js renders the 404 page (no session needed, nothing private to protect).
    if (!isPrivateSection(request.nextUrl.pathname)) return NextResponse.next();
    if (/^\/(?:api|trpc)(?:\/|$)/.test(request.nextUrl.pathname)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    // First-time visitors get the form that creates an account; browsers that signed in before get sign-in.
    const form = new URL(hasAccountHint(request.headers) ? '/sign-in' : '/sign-up', request.url);
    form.searchParams.set('redirect_url', request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.redirect(form, 307);
}

export const config = {
    matcher: [
        // Skip Next.js internals and all static files, unless found in search params
        '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|json|txt|xml|jpe?g|webp|avif|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
        // Always run for API routes
        '/(api|trpc)(.*)',
    ],
};
