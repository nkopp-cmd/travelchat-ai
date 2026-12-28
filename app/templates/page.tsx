import { templates } from "@/lib/templates";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { TemplatePicker } from "@/components/templates/template-picker";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sparkles } from "@/components/ui/icons";
import Link from "next/link";
import { AppBackground } from "@/components/layout/app-background";
import { StarterGuideLinks } from "@/components/blog/starter-guide-links";
import { LocalleySignup } from "@/components/newsletter/localley-signup";

import type { Metadata } from "next";
import { BreadcrumbJsonLd } from "@/components/seo/json-ld";
import { pageMeta, SITE_URL } from "@/lib/seo/meta";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Itinerary templates",
    description: "Ready-made trip plans for Asian cities at a relaxed, moderate or active pace. Pick one and change it to fit your days.",
    path: "/templates",
    image: `${SITE_URL}/share/photo-v2-templates.webp`,
    imageAlt: "Itinerary slips on a train windowsill with a sunlit town beyond",
  }),
  keywords: "itinerary templates, travel planning, trip templates, vacation planner, AI travel, trip itinerary",
};

export default function TemplatesPage() {
  const paceCounts = {
    relaxed: templates.filter((template) => template.pace === "relaxed").length,
    moderate: templates.filter((template) => template.pace === "moderate").length,
    active: templates.filter((template) => template.pace === "active").length,
  };

  return (
    <AppBackground ambient className="min-h-screen">
      <PageShell>
        <BreadcrumbJsonLd items={[{ name: "Home", url: "/" }, { name: "Templates", url: "/templates" }]} />
        <PageHeader
          eyebrow="Start with a template"
          eyebrowIcon={Sparkles}
          title="Itinerary Templates"
          lede="Pick a travel style, choose a city, and let Alley build the full route."
        />
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{templates.length} templates</Badge>
          <Badge variant="secondary">Relaxed {paceCounts.relaxed}</Badge>
          <Badge variant="secondary">Moderate {paceCounts.moderate}</Badge>
          <Badge variant="secondary">Active {paceCounts.active}</Badge>
        </div>

        <TemplatePicker templates={templates} />

        {/* Custom Option CTA: the free planner, open to signed-out visitors */}
        <div className="mt-3 pt-3 text-center sm:mt-4 sm:pt-4 lg:max-w-[calc(100%-22rem)]">
          <h2 className="mb-1.5 text-base font-bold sm:text-lg">
            Don&apos;t see what you&apos;re looking for?
          </h2>
          <p className="mb-2.5 text-sm text-muted-foreground">
            Plan your own trip from scratch. First plan free, no sign-up.
          </p>
          <Button asChild>
            <Link href="/itineraries/new" prefetch={false}>
              Plan a free trip
            </Link>
          </Button>
        </div>
        <StarterGuideLinks className="mt-10 lg:max-w-[calc(100%-22rem)]" />
        <LocalleySignup source="templates" className="mt-10 lg:max-w-[calc(100%-22rem)]" />
      </PageShell>
    </AppBackground>
  );
}
