// Wait until the public site serves the promoted build before the lane's smoke check runs.
// Release 7a3496d (2026-12-01): wrangler promoted Worker 5724b970 at 100 % and the deployments API confirmed it,
// but www.localley.io/api/version still returned the previous sha on some edges. The lane checks 3 x 10 s, saw
// the old sha, and rolled back a good release; minutes later edges still served 7a3496d. 18 x 10 s = 3 minutes.
// Never fails: if the sha does not appear, the lane's own smoke check decides (and rolls back).
export const LIVE_SHA_TRIES = 18;
export const LIVE_SHA_DELAY_MS = 10_000;
// Consecutive matching reads before the sha counts as live everywhere we can see.
export const LIVE_SHA_STREAK = 3;

export async function waitForLiveSha(url, sha, { tries = LIVE_SHA_TRIES, delayMs = LIVE_SHA_DELAY_MS, streak = LIVE_SHA_STREAK, fetcher = fetch, wait } = {}) {
  const pause = wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let seen = 0;
  let last = null;
  for (let attempt = 1; attempt <= tries; attempt++) {
    const bust = `${url}${url.includes("?") ? "&" : "?"}r=${attempt}-${Date.now()}`;
    last = await fetcher(bust, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(10_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => body?.sha ?? null)
      .catch(() => null);
    seen = last === sha ? seen + 1 : 0;
    if (seen >= streak) return { live: true, attempts: attempt, last };
    if (attempt < tries) await pause(last === sha ? 1_000 : delayMs);
  }
  return { live: false, attempts: tries, last };
}
