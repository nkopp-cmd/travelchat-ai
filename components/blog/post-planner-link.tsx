import Link from "next/link";
import { plannerHref, type postPlan } from "@/lib/blog/posts";

/**
 * Push FD1: a short planner link right after a post's lead, so a reader reaches the free planner without
 * scrolling ~1,500 words to the end box. Text only: the phone LCP stays the lead paragraph.
 */
export function PostPlannerLink({ city, plan }: { city?: string; plan?: ReturnType<typeof postPlan> }) {
  if (!city) return null;
  return (
    <p className="mt-4 text-base text-foreground">
      <Link
        href={plan?.href ?? plannerHref(city)}
        prefetch={false}
        className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {plan?.days
          ? `Plan ${plan.days} ${plan.days === 1 ? "day" : "days"} in ${city}${plan.pace === "relaxed" ? " at an easy pace" : ""} →`
          : `Plan a free ${city} trip with these spots →`}
      </Link>
      <span className="ml-1 text-muted-foreground">{plan?.days ? "First plan free. No account needed." : "No account needed for your first plan."}</span>
    </p>
  );
}
