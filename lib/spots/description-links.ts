// No imports: the spot card uses this in client chunks (map view) too.
/** Venue domains that lapsed and now serve unrelated sites (Telekom Museum: an online casino, checked 2026-12-22). */
const HIJACKED_HOSTS = /^https?:\/\/(?:[^/]+\.)?muziumtelekom\.com\.my(?=[/:?#]|$)/i;

/** Markdown links in imported descriptions ("[Venue guide](url)") move to the page-end sources list. */
export function splitDescriptionLinks(description: string): { text: string; links: { title: string; url: string }[] } {
  const links: { title: string; url: string }[] = [];
  const text = description
    .replace(/\[([^\]]{1,120})\]\((https?:\/\/[^\s)]+)\)/g, (_match, title: string, url: string) => {
      if (!HIJACKED_HOSTS.test(url)) links.push({ title: title.trim(), url });
      return "";
    })
    .replace(/\s{2,}/g, " ")
    .trim();
  return { text, links };
}
