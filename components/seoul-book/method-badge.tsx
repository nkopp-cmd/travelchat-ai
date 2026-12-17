import { METHOD_LABEL, methodTone, type BookingMethod } from "@/lib/seoul-book/methods";

// Design tokens only (borderless/palette guard): easy = success, effort = warning, needs Korean = error (--ll-* tokens).
const TONE = {
  easy: "bg-[rgb(var(--ll-success)/0.14)] text-[rgb(var(--ll-success))]",
  effort: "bg-[rgb(var(--ll-warning)/0.14)] text-[rgb(var(--ll-warning))]",
  hard: "bg-[rgb(var(--ll-error)/0.14)] text-[rgb(var(--ll-error))]",
} as const;

/** Server-only badge (0 KB JS): how a foreigner gets in, coloured easy / effort / needs Korean. */
export function MethodBadge({ method, className }: { method: BookingMethod; className?: string }) {
  return (
    <span data-method={method} className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-medium ${TONE[methodTone(method)]} ${className ?? ""}`}>
      {METHOD_LABEL[method]}
    </span>
  );
}
