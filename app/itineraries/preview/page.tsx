import { cookies } from "next/headers";
import PreviewClient from "./preview-client";
import { DRAFT_COOKIE, readPreviewDraft } from "@/lib/trips/preview-draft-store";

// Dynamic: the HttpOnly draft cookie names the server copy, so a cold return from sign-up or checkout paints the trip
// in the first HTML instead of after hydration (shared/plans/localley-preview-server-draft.md). Without the cookie
// (verify link opened in another browser) the `draft` query names it (Push GB1).
export default async function GeneratedItineraryPreview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = (await searchParams).draft;
  const initialDraft = await readPreviewDraft((await cookies()).get(DRAFT_COOKIE)?.value, typeof query === "string" ? query : undefined);
  return <PreviewClient initialDraft={initialDraft} />;
}
