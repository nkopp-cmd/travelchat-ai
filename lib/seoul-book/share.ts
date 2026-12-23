import { absoluteUrl } from "@/lib/seo/meta";
import { type SeoulBookVenue, venuePath, verdict } from "@/lib/seoul-book/venues";

export type ShareChannel = "whatsapp" | "line" | "email";

/** The utm tags reach the landing beacon (lib/referral-point.ts), so partner shares show up in the daily report. */
export function shareUrl(v: SeoulBookVenue, channel: ShareChannel): string {
  return `${absoluteUrl(venuePath(v.slug))}?utm_source=share&utm_medium=${channel}&utm_campaign=seoul-book`;
}

const inSeoul = (name: string) => (/\bSeoul$/.test(name) ? "" : " in Seoul");

/** Plain links, so the static venue page needs no client JS. */
export function shareLinks(v: SeoulBookVenue): { channel: ShareChannel; label: string; href: string }[] {
  const text = (channel: ShareChannel) => encodeURIComponent(`${v.nameEn} (${v.nameKo})${inSeoul(v.nameEn)}: ${verdict(v)}\n${shareUrl(v, channel)}`);
  return [
    { channel: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${text("whatsapp")}` },
    { channel: "line", label: "LINE", href: `https://line.me/R/share?text=${text("line")}` },
    { channel: "email", label: "Email", href: `mailto:?subject=${encodeURIComponent(`How to book ${v.nameEn}${inSeoul(v.nameEn)}`)}&body=${text("email")}` },
  ];
}
