/** One bounded dependency probe of the production D1 database (Supabase is retired since 2026-10-25).
 * Never retain credentials, rows, or provider error text. */
const account = '664f242340bcec2f32daaeee15f58bde';
const database = 'f1cc916b-5606-443f-9c4f-695c4ccc4a63'; // localley-app, binding APP_DB
const queryUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;
// Production reads "subscriptions" from this table (lib/app-data/d1-postgrest.ts).
const sql = 'SELECT 1 FROM legacy_subscriptions LIMIT 0';
const scope = 'one_read_only_billing_query_not_checkout_or_data_parity';

export async function checkSourceDatabase(token, fetcher = fetch) {
  const result = { checked: true, usable: false, status: null, scope, source: 'd1' };
  if (typeof token !== 'string' || !token.trim()) return { ...result, reason: 'source_configuration_unavailable' };
  try {
    const response = await fetcher(queryUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql }),
    });
    const status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
      ? response.status : null;
    let ok = false;
    if (status === 200) {
      // Zero rows by design; keep only the success flags, never the body text.
      const payload = await response.json().catch(() => null);
      ok = payload?.success === true && Array.isArray(payload.result) && payload.result[0]?.success === true;
    } else {
      await response.body?.cancel();
    }
    return { ...result, status, usable: ok,
      reason: ok ? 'billing_query_available' : status === 200 ? 'billing_query_rejected' : 'billing_query_failed' };
  } catch {
    return { ...result, reason: 'billing_query_failed_or_timed_out' };
  }
}
