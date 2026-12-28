// B17: view / click / form start of the USD 15 link on phone-only results (?s=view|click|form&v=<slug>).
// No storage and no reply body: the Worker log is the record, read by scripts/business-metrics.mjs phoneOnlySteps().
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
