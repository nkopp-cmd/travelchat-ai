/**
 * B6 (localley-seoul-book.md): a /seoul/book search with no answer. The Worker request log holds the URL
 * (?q=); scripts/business-metrics.mjs counts the misses per name, so the research queue follows real demand.
 * No storage, no account data, no side effect: the handler only answers 204.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
