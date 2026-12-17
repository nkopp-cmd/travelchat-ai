# Claude Code Configuration

## Project
- **Domain**: `localley.io`
- **Platform**: Next.js on Cloudflare Workers (OpenNext) + Cloudflare D1 (data, `APP_DB` = `localley-app`) + Better Auth on D1 (`AUTH_DB`) (Clerk removed 2026-09-23, see `docs/AUTH_BETTER_AUTH.md`)
- **All fallback URLs must use `https://localley.io`** (NOT localley.app)

## Important Notes for Claude

### Environment Variables
Production config lives on the Cloudflare Worker (wrangler.jsonc vars + Worker secrets; bindings in `config/production-bindings.json`). Vercel is retired. **DO NOT add duplicate environment variables via CLI.**

#### Currently Configured in Vercel (as of Mar 2026):

| Variable | Purpose | Status |
|----------|---------|--------|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Retired Supabase project (D1 serves all data since 2026-10-25) | Not set on production; do not use |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk — used only by the old Vercel deployment; the code no longer reads them | Legacy |
| `BETTER_AUTH_SECRET` | Better Auth session signing | Cloudflare Worker secret |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Google Maps JavaScript API | Active |
| `NEXT_PUBLIC_KAKAO_MAPS_APP_KEY` | Kakao Maps for Korea | Active |
| `NEXT_PUBLIC_KAKAO_REST_API_KEY` | Kakao REST API for Korea | Active |
| `GLM_API_KEY` | GLM 5.2 primary chat and itinerary generation | Required for GLM-first runtime |
| `GLM_MODEL` | GLM model override, defaults to `glm-5.2` | Optional |
| `GLM_BASE_URL` | Z.AI OpenAI-compatible endpoint, defaults to `https://api.z.ai/api/paas/v4/` | Optional |
| `ANTHROPIC_API_KEY` | Claude fallback for chat and validation | Active |
| `OPENAI_API_KEY` | OpenAI itinerary fallback | Active |
| `GEMINI_API_KEY` | Google Gemini for image generation | Active |
| `FAL_KEY` | FAL AI for FLUX image generation (story backgrounds) | Active |
| `ARK_API_KEY` | Bytedance ARK API for Seedream 4.5 image generation | Active |
| `VIATOR_API_KEY` | Viator tours/experiences API | Active |
| `TRIPADVISOR_API_KEY` | TripAdvisor API | Active |
| `PEXELS_API_KEY` | Stock photos | Active |
| `RESEND_API_KEY` | Email sending | Active |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | Mapbox maps | Active |
| `UPSTASH_REDIS_REST_URL` | Redis caching | Active |
| `UPSTASH_REDIS_REST_TOKEN` | Redis authentication | Active |
| `CRON_SECRET` | Cron job authentication | Active |
| `ADMIN_USER_IDS` | User ID allowlist for admin-only routes (migrated users keep their Clerk ids) | Required for Stripe Connect admin approval/payout flow |

#### Stripe Payment Keys (added Feb 13, 2026):
| Variable | Purpose | Status |
|----------|---------|--------|
| `STRIPE_SECRET_KEY` | Stripe server-side API key (Subscriptions + Connect) | Active |
| `STRIPE_WEBHOOK_SECRET` | Stripe Subscriptions webhook signature verification | Active |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe client-side publishable key | Active |
| `STRIPE_PRO_MONTHLY_PRICE_ID` | Pro monthly plan price ID | Active |
| `STRIPE_PRO_YEARLY_PRICE_ID` | Pro yearly plan price ID | Active |
| `STRIPE_PREMIUM_MONTHLY_PRICE_ID` | Premium monthly plan price ID | Active |
| `STRIPE_PREMIUM_YEARLY_PRICE_ID` | Premium yearly plan price ID | Active |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Stripe Connect webhook signature verification | Active |

#### Feature Flags:
| Variable | Purpose |
|----------|---------|
| `BETA_MODE` | Enable beta features |
| `ENABLE_MULTI_LLM` | Enable multi-LLM support |
| `MULTI_LLM_PRO_TIER` | Pro tier LLM config |
| `MULTI_LLM_PREMIUM_TIER` | Premium tier LLM config |
| `BYPASS_IMAGE_TIER_CHECK` | Skip image tier restrictions |
| `LLM_CACHE_TTL` | LLM response cache duration |
| `LLM_CACHE_LOCATIONS_TTL` | Location cache duration |
| `CIRCUIT_BREAKER_THRESHOLD` | Error threshold for circuit breaker |
| `CIRCUIT_BREAKER_RESET_MS` | Circuit breaker reset time |

### Database — D1 ONLY (Supabase is retired)
- **Production reads and writes Cloudflare D1 only**: `DATA_BACKEND=d1` (wrangler.jsonc), binding `APP_DB` (D1 `localley-app`,
  id f1cc916b-5606-443f-9c4f-695c4ccc4a63) for app data and `AUTH_DB` for Better Auth. Since Supabase exit 8b (2026-11-09) the
  production Worker has NO `SUPABASE_*` var or secret. See `shared/plans/localley-supabase-exit.md` (CyberLink).
- **Never use Supabase** for Localley work: no Supabase MCP/plugin/skill, no `.env.local` Supabase keys, no supabase.co calls.
  Read or check data with the D1 REST API / `wrangler d1 execute localley-app --remote` (SELECT only without approval) or
  scripts with a `--d1` flag. Production writes and migrations follow the D1 checklist (CyberLink CLAUDE.md).
- **Why the code still says "supabase"**: `createSupabaseAdmin()` / `createSupabaseClient()` / `createSupabaseServerClient()`
  return a D1 adapter with the supabase-js query-builder API when `DATA_BACKEND=d1` (`lib/app-data/hybrid-client.ts`).
  The `@supabase/supabase-js` package stays only for that API and its types. The Supabase branches are dead in production.
- Spots table has no `city` column - city is inferred from address field (`address->>'en'`).
- **Auth**: import `auth`/`currentUser`/`requireUser` from `@/lib/auth/server` and `useUser`/`useAuth` from `@/lib/auth/client`. Never import `better-auth` or Clerk directly in app code.

### Maps
- **OpenStreetMap/Leaflet**: Default for most cities
- **Kakao Maps**: Auto-switches for Korean cities (Seoul, Busan, Jeju, Gyeongju)
- Detection via `countryCode: "KR"` in `lib/cities.ts`

### Import Scripts
- `scripts/import-curated-spots.ts` - Import from Google Sheets with Places API enrichment
- `scripts/import-spots.ts` - legacy Supabase import (retired; new spots come through the D1 promoter `scripts/promote-candidates.mjs`)
- Cache file at `data/.enrichment-cache.json` saves API quota

### Story Image Pipeline — STABLE, DO NOT MODIFY WITHOUT EXPLICIT REQUEST

> **Current state (Nils 2026-11-14, APPROVALS.md "SCOPE FIX"):** the app story uses its own per-day Gemini images
> (`lib/image-provider.ts` -> `lib/imagen.ts` generateStoryBackground / generateDayBackground). The "no paid image
> API" rule covers OUR content (social posts, SEO pages), not this app feature. The painted library
> (`lib/image-library.json`) stays `"live": false`: lookups return null, so every slide reaches Gemini. Our TikTok
> carousel (CyberLink shared/services/localley-tiktok-carousel) never uses Gemini: it uses the ChatGPT plan
> (shared/scripts/codex-image.py) with the same prompt text, filled with the city and that day's real spot names.

> **WARNING**: This pipeline is production-stable after extensive debugging.
> Every constraint below exists because of a real bug that was encountered and fixed.
> **DO NOT refactor, "improve", or change ANY image generation code unless the user explicitly requests it.**

#### Architecture Overview
```
User triggers story → POST /api/images/story-background (generate + store)
                    → PATCH /api/itineraries/[id]/ai-backgrounds (save URLs to DB)
                    → GET /api/itineraries/[id]/story?slide=X (render PNG via Satori)
```

#### File Map (do not reorganize)
| File | Purpose |
|------|---------|
| `app/api/images/story-background/route.ts` | Background generation API (AI + stock fallback) |
| `app/api/itineraries/[id]/story/route.tsx` | Satori PNG rendering (Node.js runtime) |
| `app/api/itineraries/[id]/ai-backgrounds/route.ts` | Save/retrieve background URLs in DB |
| `lib/image-provider.ts` | Provider router — dispatches to correct AI provider |
| `lib/flux.ts` | FLUX via FAL AI (`fal-ai/flux-2-flex`) |
| `lib/seedream.ts` | Seedream 4.5 via Bytedance ARK (OpenAI-compatible API) |
| `lib/imagen.ts` | Gemini 2.5 Flash Image via `@google/genai` |
| `lib/model-credits.ts` | Per-provider credit costs + tier access rules |
| `lib/story-backgrounds.ts` | Stock photo fallbacks (TripAdvisor + Pexels) |
| `components/itineraries/story-dialog.tsx` | Client-side orchestration UI |

#### AI Provider Priority (cascading fallback)
1. **FLUX** (`FAL_KEY`, `lib/flux.ts`) — 1 credit/image, Pro+ tiers
2. **Seedream** (`ARK_API_KEY`, `lib/seedream.ts`) — 2 credits/image, Premium tier
3. **Gemini** (`GEMINI_API_KEY`, `lib/imagen.ts`) — 3 credits/image, Premium tier
- If one provider fails, tries next in list automatically
- Provider routing in `lib/image-provider.ts`

#### Stock Photo Fallback (when AI unavailable or fails)
1. **TripAdvisor** (`TRIPADVISOR_API_KEY`) — paid tiers only, real location photos
2. **Pexels** (`PEXELS_API_KEY`) — all tiers, curated travel photos
- Unsplash has been **REMOVED** (was masking AI failures with hardcoded images)
- `excludeUrls` parameter prevents duplicate images across slides

#### Credit & Tier System (`lib/model-credits.ts`)
- Free: no AI images
- Pro: FLUX only (1 credit each)
- Premium: all providers (1/2/3 credits)
- `BYPASS_IMAGE_TIER_CHECK=true` skips tier restrictions
- Usage tracked via `checkAndIncrementUsageWeighted()` with advisory locks

#### CRITICAL CONSTRAINTS — Each one prevents a real production bug

1. **Satori does NOT support WebP** — reject WebP at every stage (prefetch, upload, detection). Silent corruption otherwise.
2. **Magic byte detection is mandatory** — never trust HTTP Content-Type headers. Providers may return JPEG when PNG was requested. `detectImageContentType()` checks buffer header bytes (`89 50 4E 47` = PNG, `FF D8 FF` = JPEG, `RIFF...WEBP` = WebP). Storage file extension must match detected format.
3. **`ImageResponse` uses a lazy ReadableStream** — must `await response.arrayBuffer()` to force-consume and catch render errors. Returning the Response object directly produces corrupt/partial PNGs on failure.
4. **Satori's built-in fetch is unreliable on Node.js** — `prefetchImage()` and `prefetchFromSupabase()` convert URLs to base64 data URIs BEFORE passing to Satori `<img src>`. Do NOT pass raw URLs to Satori.
5. **Story route must use `runtime = "nodejs"`** — required for `next/og` ImageResponse + Satori.
6. **Use `select("*")` for itinerary queries** — safely handles missing columns (e.g., `ai_backgrounds` before migration). Do NOT use named column selects.
7. **No base64 in the database** — `ai_backgrounds` stores Supabase Storage URLs only. Base64 data URLs cause 413 Payload Too Large.
8. **Seedream uses `response_format: "b64_json"`** — avoids extra fetch round-trip to SE Asia BytePlus servers. Critical for latency.
9. **Slide deduplication** — `slotIndex` (cover=0, day1=1, ..., summary=N+1) + `excludeUrls` guarantee unique images per slide.

#### Database Schema
- `itineraries.ai_backgrounds` (jsonb): `{ cover?: URL, day1?: URL, day2?: URL, ..., summary?: URL }`
- PATCH merges new backgrounds with existing (preserves other days)
- Story route reads from this column at render time

#### Story Slide Rendering (`/api/itineraries/[id]/story`)
- Dimensions: 1080x1920 (Instagram/TikTok story format)
- Three slide types: cover, day (1-N), summary
- Safe zones for social platform UI overlays (top: 180px, bottom: 320px)
- Gradient fallback if background image fails to load
- `?debug=true` query param returns JSON diagnostics instead of PNG

#### End-to-End Flow
1. Client fetches available sources + models → auto-selects provider
2. Phase 1: generate cover background (POST story-background)
3. Phase 2: generate day + summary backgrounds in parallel (with excludeUrls)
4. Save all URLs to DB (PATCH ai-backgrounds)
5. Render each slide as PNG via Satori (GET story?slide=X)
6. Prefetch background → base64 data URI → Satori `<img>` → ImageResponse → `arrayBuffer()` → Response
7. Optionally persist rendered PNGs via POST story/save

### Stripe Payments & Subscriptions
- **Stripe SDK**: `lib/stripe.ts` — client, customer CRUD, checkout sessions, billing portal, webhook verification
- **API routes** in `app/api/subscription/`: checkout, portal, status, webhook
- **Tiers**: Free ($0), Pro ($9/mo or $79/yr with 7-day trial), Premium ($19/mo or $159/yr)
- **Tier config**: `lib/subscription.ts` — limits, features, pricing per tier
- **DB schema**: `supabase/subscriptions-schema.sql` — `subscriptions`, `usage_tracking`, `affiliate_clicks` tables
- **Usage tracking**: `lib/usage-tracking.ts` — atomic check-and-increment with advisory locks
- **Client hook**: `hooks/use-subscription.ts` — `useSubscription()` with checkout/portal/tier helpers
- **Context**: `providers/subscription-provider.tsx` — app-wide subscription context
- **UI**: `app/pricing/page.tsx` (tier cards + FAQ), `app/settings/page.tsx` (subscription card + usage bars)
- **Webhook events**: checkout.session.completed, subscription.created/updated/deleted, invoice.payment_succeeded/failed
- **Post-checkout**: Redirects to `/settings?subscription=success`, `SubscriptionSuccessHandler` invalidates cache
- **Emails**: `emails/subscription-email.tsx` — 6 event types (upgrade, downgrade, cancel, renew, trial_ending, payment_failed)
- **Lifetime premium**: only `nkopp@my-goodlife.com` and `hello@localley.io` get unpaid Premium access; the old first-100 early adopter program is closed
- **CRITICAL**: Webhook route at `/api/subscription/webhook` must be in middleware public routes (middleware blocks requests without a session)
- **Status (as of Mar 2026)**: Subscription code is merged and TypeScript-clean; dashboard/env verification still required outside this repo audit

### Stripe Connect — Guide/Creator Revenue Sharing
- **Purpose**: Pay local guides/creators a revenue share from subscription income
- **Model**: Revenue share — 20% of monthly subscription revenue distributed proportionally by content engagement
- **Connect type**: Express accounts (Stripe-hosted onboarding)
- **Stripe SDK**: `lib/stripe-connect.ts` — account creation, onboarding links, dashboard links, transfers
- **Engagement tracking**: `lib/engagement-tracking.ts` — tracks paid subscriber interactions with guide content
- **DB schema**: `supabase/connect-schema.sql` — `guide_profiles`, `content_engagement`, `guide_earnings` tables
- **API routes**:
  - `app/api/connect/onboard/route.ts` — Guide application + Stripe Express onboarding
  - `app/api/connect/status/route.ts` — Guide account status
  - `app/api/connect/earnings/route.ts` — Guide earnings history
  - `app/api/connect/dashboard/route.ts` — Stripe Express dashboard link
  - `app/api/connect/webhook/route.ts` — Connect webhook (account.updated, transfer.created, transfer.reversed)
- **Admin routes**:
  - `app/api/admin/guides/route.ts` — List/approve/reject guide applications
  - `app/api/admin/payouts/calculate/route.ts` — Calculate monthly earnings from Stripe invoices
  - `app/api/admin/payouts/approve/route.ts` — Approve calculated earnings for payout
  - `app/api/admin/payouts/execute/route.ts` — Execute approved payouts via Stripe transfers
- **UI**: `app/guide/apply/page.tsx` (application form), `app/guide/dashboard/page.tsx` (earnings dashboard)
- **Engagement points**: itinerary_view=1, itinerary_save=3, spot_view=1, spot_save=2 (only from Pro/Premium subscribers)
- **Payout flow**: Admin calculates → reviews → approves → executes (Stripe transfers)
- **Minimum payout**: $10 (below-minimum amounts roll over to next month)
- **CRITICAL**: Webhook route at `/api/connect/webhook` must be in middleware public routes
- **CRITICAL**: Connect uses the same `STRIPE_SECRET_KEY` as Subscriptions (one Stripe account, two products)
- **Admin dependency**: `ADMIN_USER_IDS` must be configured or guide approval/payout routes reject everyone
- **Current implementation status**: Partially implemented — onboarding/admin routes exist, but engagement tracking and payout accounting must be verified end to end before calling Connect live

### Generated images — super photorealistic, vivid grade, saved lenses (Nils 2026-11-30, strict)
- Every generated image we publish (share/og cards, blog and journal images, social posts, mood images) must be a super photorealistic photo with a vivid, nice colour grade and one of the saved lenses. Never painted, watercolor, flat illustration, 3D render or cartoon (Nils rejected the painted share art on 2026-11-30).
- Look (start of every prompt): real photo by a skilled travel photographer; vivid, poppy but believable colours; golden-hour, blue-hour or clear sunny light; strong contrast and depth. No grey sky, flat light or muted colours.
- Lenses (end every prompt with exactly one; Nils' list of 2026-11-17, same as CyberLink shared/services/tripguide-social/news.mjs NEWS_LENSES):
  - `35mm f/2 prime lens, authentic environmental portrait, candid editorial framing`
  - `50mm f/1.8 lens, natural field of view, zero distortion, soft background separation`
  - `135mm f/2 telephoto lens, extreme subject separation, compressed background layers`
  - `200mm f/4 lens, heavy telephoto lens compression, stacked visual layers`
- Generate with `shared/scripts/codex-image.py` (ChatGPT plan). Example jobs: CyberLink `claude-work/localley-share-photoreal/jobs-v3.json`. No real brands, readable signs or faces in focus; never caption one as a photo of a named spot.
- Look at every image before it ships. If it reads as an illustration or looks dull, generate it again.

### Social posts and reels — Localley design only (Nils 2026-12-01, strict)
- Nils rejected a Busan reel draft ("That's not localley design system!"): it came from a hand-made template in
  `node_modules/.cache` (cream/mint/yellow cards, serif title, small Wikimedia phone photo). Nothing checked it.
- Every Localley social still, carousel slide, reel frame and its Telegram review preview comes from an existing
  renderer only: the story slides (`/api/itineraries/[id]/story`, 1080x1920) or CyberLink
  `shared/services/localley-tiktok-carousel`. Never write a new social template, HTML card or canvas script.
- Tool (CyberLink PR #515): `node shared/services/localley-tiktok-carousel/social.mjs render --city <City> [--days N] [--reel]`,
  then `social.mjs preview --dir <dir>` (MCP: `localley_social_render` / `localley_social_preview`). `notify-media.sh`
  exits 3 for a Localley social caption with files this renderer did not make.
- Look: full-bleed super photorealistic vivid background (rule above), Localley colours from `docs/DESIGN.md`
  (canvas `#0d0f16`, brand `#7c3aed`, text `#f4f4fa`), native sans. No cream/pastel cards, no serif display titles,
  no small framed stock photo.
- Before a review preview goes to Telegram, put it next to the last posted Localley carousel and check it reads as the
  same brand. If no renderer fits the idea, do not send a draft: extend a renderer in a PR first.
- Who renders (Nils 2026-12-10, NEEDS 121 closed): the renderer reads ~/secrets/keys.env (house login, D1, Telegram).
  Lane 1 (service access) runs it. Lane 2 (no secrets) never writes a NEED for a render: it appends one push item to
  CyberLink `shared/plans/push-localley.md`, e.g.
  `- [ ] Rn. [wait: lane1 render] social.mjs render --city Seoul --days 2 --reel, then preview — why: <brief/page>`.
  Lane 2 skips `[wait:` items (Gravity second-lane.mjs); Lane 1 renders, sends the preview and ticks the line.

### City Configuration
- Ring 1 (enabled): Seoul, Tokyo, Bangkok, Singapore
- Ring 2-3: Other cities exist but `isEnabled: false`
- Config in `lib/cities.ts`

### Release Workflow
- Production releases run in the Gravity release lane after each merge (`.gravity/release.json` -> `scripts/release/production.mjs`: build, upload with BUILD_SHA, binding check, promote, smoke `https://www.localley.io/api/version` = new sha, rollback on failure). Do not deploy by hand while the lane is enabled; you get a message only when a release fails.
- Adding or removing a Worker binding: update `config/production-bindings.json` in the same PR, or the lane refuses to promote. Public build values (NEXT_PUBLIC_*) come from ~/secrets/keys.env through the lane (names in shared/config/gravity-releases.json); never commit them (GitHub push protection rejects them).
- Install pinned dependencies inside each OpenNext release worktree. Turbopack rejects node_modules symlinks outside its filesystem root.
- The user authorizes routine commits and production deployment after successful release checks.
- Verify the target, credentials, required migrations, and release gates before deployment.
- Keep main aligned with the verified release. Do not merge unfinished media or hosting experiments merely to clear branches.
- Preserve unmerged source and credentials during cleanup. Remove only verified obsolete metadata and rebuildable artifacts.
- Do not create release worktrees under disposable test-output directories.
- Keep new paid generation disabled until its activation gates pass. The initial shared media test ceiling is $20.
- Current release evidence is in `docs/releases/seoul-discovery.md`.
- CI runs a fixed test list: `scripts/ci/heavy-verify.sh` holds `VITEST_FILES`, `ESLINT_FILES` and the node lane (run in parallel inside one run-heavy slot); `.github/workflows/d1-preview-verification.yml` holds the paths filter. A new test file or source folder does not run in CI until you add it to both. `scripts/ci/heavy-verify.test.mjs` fails when a listed file is outside the paths filter or a Markdown file triggers CI.

- For Next.js private-page denial tests, retain status and body before assertions. Verify the denial UI and absent private content; streamed notFound may return200. Check each API handler's actual forbidden/missing contract separately.

- For root RSC checks, permit one same-origin root307 redirect with `_rsc`. Require200 after it and retain both responses.
