"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MethodBadge } from "@/components/seoul-book/method-badge";
import type { BookingMethod } from "@/lib/seoul-book/methods";

export type BookFilterItem = {
  slug: string; nameEn: string; nameKo: string; district: string; category: string; method: BookingMethod; q: string;
};

const noSubscribe = () => () => {};
const urlQuery = () => (new URLSearchParams(window.location.search).get("q") ?? "").slice(0, 80);

/**
 * Seoul booking checker list (localley-seoul-book B1). React owns the filter state: an inline DOM script changed the
 * server HTML before hydration, React error #418 rebuilt the subtree and the listener was lost (live 37ff2add).
 * The full list is server HTML, so search engines and no-JS visitors see every venue. ?q= fills the box after hydration.
 */
export function BookFilter({ items, priceUsd }: { items: BookFilterItem[]; priceUsd: number }) {
  // Server and hydration render use "" (no mismatch); the client snapshot then applies ?q= until the visitor types.
  const fromUrl = useSyncExternalStore(noSubscribe, urlQuery, () => "");
  const [typed, setQuery] = useState<string | null>(null);
  const query = typed ?? fromUrl;
  const needle = query.toLowerCase().trim();
  const shown = needle ? items.filter((item) => item.q.includes(needle)) : items;
  const sent = useRef(new Set<string>());
  const miss = needle.length >= 2 && shown.length === 0 ? needle : "";
  useEffect(() => {
    // B6: a name we have not checked yet. One beacon per name, after typing stops; the Worker log is the record.
    if (!miss || sent.current.has(miss)) return;
    const timer = window.setTimeout(() => {
      sent.current.add(miss);
      void fetch(`/api/seoul/book/miss?q=${encodeURIComponent(miss.slice(0, 60))}`, { keepalive: true }).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [miss]);
  return (
    <>
      <label htmlFor="book-q" className="mt-6 block text-sm font-medium text-foreground">Restaurant name (English or Korean)</label>
      <input id="book-q" type="search" autoComplete="off" enterKeyHint="search" maxLength={80} value={query}
        onChange={(event) => setQuery(event.target.value)} placeholder="e.g. Mingles, 진옥화, London Bagel"
        className="mt-2 min-h-12 w-full rounded-md bg-field px-3 text-base text-field-foreground outline-none placeholder:text-field-foreground/80 focus-visible:ring-[3px] focus-visible:ring-ring/50" />
      <p className="mt-2 text-xs text-muted-foreground" aria-live="polite" data-testid="book-count">
        {`${shown.length} of ${items.length} restaurants checked by hand`}
      </p>

      {shown.length === 0 && (
        <div className="mt-4 rounded-2xl bg-surface p-4 shadow-surface" data-testid="book-none">
          <p className="font-semibold text-foreground">Not in our list yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            We can find out and book it for you in Korean for USD {priceUsd}, refunded if we cannot confirm.{" "}
            <Link prefetch={false} href={`/seoul/reservations?venue=${encodeURIComponent(query.slice(0, 300))}`} data-testid="book-none-ask"
              className="font-semibold text-foreground underline underline-offset-2">Ask us to book it</Link>
          </p>
        </div>
      )}

      <ul className="mt-4 space-y-2" data-testid="book-list">
        {shown.map((v) => (
          <li key={v.slug}>
            <Link prefetch={false} href={`/seoul/book/${v.slug}`} className="block rounded-2xl bg-surface p-4 shadow-surface transition-colors hover:bg-surface/80">
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-foreground">{v.nameEn} <span className="font-normal text-muted-foreground">{v.nameKo}</span></span>
                <span className="text-xs text-muted-foreground">{v.district} · {v.category}</span>
              </span>
              <MethodBadge method={v.method} className="mt-2" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
