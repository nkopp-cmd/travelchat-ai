import { METHOD_LABEL, methodTone, type BookingMethod } from "@/lib/seoul-book/venues";

// Design tokens only (borderless/palette guard): easy = success, effort = raised, needs Korean = destructive tint.
const TONE = {
  easy: "bg-success/15 text-success",
  effort: "bg-raised text-foreground",
  hard: "bg-destructive/15 text-foreground",
} as const;

/** Server-only badge (0 KB JS): how a foreigner gets in, coloured easy / effort / needs Korean. */
export function MethodBadge({ method, className }: { method: BookingMethod; className?: string }) {
  return (
    <span data-method={method} className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-medium ${TONE[methodTone(method)]} ${className ?? ""}`}>
      {METHOD_LABEL[method]}
    </span>
  );
}
