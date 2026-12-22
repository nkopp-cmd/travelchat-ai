/**
 * R2b-4: source links that answered 404 (or whose host no longer resolves) in two checks on 2026-12-22. The spot page
 * leaves them out of its sources list. Matched on host + path, so a query or #page does not matter.
 */
const DEAD_SOURCES: readonly string[] = [
  "maana-kyoto-guide.netlify.app/",
  "y-osohshiki.com/obousan/hokkaido/temple/40985",
  "pavilion-bukitjalil.com/stores/khiang",
  "www.osakacastlepark.jp/cms/public/admin/uploads/articles/pdf/455dee6c703d5be41d26e06683db5a07.pdf",
  "narashikanko.or.jp/wp-content/uploads/2024/12/7fef9e4a30564516e26ed482b4be779b.pdf",
  "www.gotokyo.org/en/spot/113/index.html",
  "www.rmp.gov.my/news-detail/2020/09/19/keratan-akhbar-pilihan-right-side-of-the-law",
];
const DEAD_HOSTS: readonly string[] = [
  "kpmn-ticket.kos.co.th", "kaigaijin.jp", "museumofillusions.my",
  "guava.failover.uber.com", "airbnb.failover.uber.com",
];
/** Delivery listing ids: the shop name before the id is percent-encoded in several ways. */
const DEAD_PATH_ENDS: readonly string[] = ["/QQAzFTOwV5-RDUuyz3Rtfg"];

export function isDeadSource(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  const path = parsed.pathname.replace(/\/$/, "");
  return DEAD_HOSTS.includes(parsed.hostname)
    || DEAD_SOURCES.some((entry) => entry.replace(/\/$/, "") === parsed.hostname + path)
    || DEAD_PATH_ENDS.some((end) => path.endsWith(end));
}
