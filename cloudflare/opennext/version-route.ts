/**
 * Production serves /api/version from the selected Worker version's static assets.
 * The release warms actual isolates through /_localley/runtime-version. For
 * builds without the static asset, this also answers /api/version.
 */
export function versionResponse(request: Request, buildSha: string | undefined): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const pathname = new URL(request.url).pathname;
  if (pathname !== "/api/version" && pathname !== "/_localley/runtime-version") return null;
  const body = request.method === "HEAD" ? null : JSON.stringify({ sha: buildSha ?? null });
  return new Response(body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
