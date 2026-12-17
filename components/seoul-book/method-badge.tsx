import { METHOD_LABEL, methodTone, type BookingMethod } from "@/lib/seoul-book/venues";

const TONE = {
  easy: "bg-emerald-400/15 text-emerald-200",
  effort: "bg-amber-400/15 text-amber-200",
  hard: "bg-rose-400/15 text-rose-200",
} as const;

/** Server-only badge (0 KB JS): how a foreigner gets in, coloured easy / effort / needs Korean. */
export function MethodBadge({ method, className }: { method: BookingMethod; className?: string }) {
  return (
    <span data-method={method} className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-medium ${TONE[methodTone(method)]} ${className ?? ""}`}>
      {METHOD_LABEL[method]}
    </span>
  );
}
