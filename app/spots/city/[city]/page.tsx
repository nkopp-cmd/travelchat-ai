import { notFound } from "next/navigation";
import type { Metadata } from "next";
import SpotsPage, { generateMetadata as spotsMetadata, type SpotsPageProps } from "@/app/spots/page";
import { getCityBySlug } from "@/lib/cities";
import type { SpotsFilterParams } from "@/lib/spots";

// Push FF1: the city hub at a path. Same page as /spots, with the city taken from the path (a ?city= in the query
// never overrides it). /spots?city=<slug> 301s here (middleware.ts spotsCityRedirect).
export const dynamic = "force-dynamic";

interface CityHubProps {
    params: Promise<{ city: string }>;
    searchParams: Promise<SpotsFilterParams>;
}

async function hubParams({ params, searchParams }: CityHubProps): Promise<SpotsFilterParams> {
    const [{ city }, query] = await Promise.all([params, searchParams]);
    if (!getCityBySlug(city)) notFound();
    return { ...query, city };
}

export async function generateMetadata(props: CityHubProps): Promise<Metadata> {
    return spotsMetadata({ searchParams: hubParams(props) } satisfies SpotsPageProps);
}

export default function CityHubPage(props: CityHubProps) {
    return SpotsPage({ searchParams: hubParams(props) });
}
