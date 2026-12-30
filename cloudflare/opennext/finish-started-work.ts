/**
 * Cloudflare cancels a request when the visitor closes or reloads the tab. A trip, picture or chat answer that was
 * already counted and paid for was then lost, and the give-back code never ran. waitUntil lets a started POST run to
 * its end (at most 30 s after the visitor left), so its result is stored or its use is given back.
 */
export function finishStartedWork(
  request: Request,
  response: Promise<Response>,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  if (request.method === "POST") waitUntil(response.then(() => undefined, () => undefined));
  return response;
}
