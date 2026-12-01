import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignUpForm } from "@/components/auth/auth-forms";
import { redirect } from "next/navigation";
import { auth, isGoogleSignInEnabled } from "@/lib/auth/server";
import { safeRedirect } from "@/lib/auth/redirect";
import { authBackLink, authCopy, authEntryLinks, authLeadLink } from "@/lib/auth/auth-copy";
import { KeptTripLine } from "@/components/auth/kept-trip-line";
import { GENERATED_PREVIEW_PATH } from "@/lib/trips/generated-preview";

export const dynamic = "force-dynamic";

// Auth pages are not search results (indexing diagnosis F6).
// Push BS3: the tab named the site, not the form ("Localley - Your Local Friend in Asia").
// Push GA1: one canonical for every ?redirect_url= variant (seo-check: canonical missing).
export const metadata: Metadata = { title: "Join Localley free", robots: { index: false, follow: true }, alternates: { canonical: "/sign-up" } };

type Props = { searchParams: Promise<{ redirect_url?: string | string[] }> };

export default async function SignUpPage({ searchParams }: Props) {
    const param = (await searchParams).redirect_url;
    const target = Array.isArray(param) ? param[0] : param;
    // A visitor who is already signed in (an account link from an email, an old tab) goes straight on. The 307 is
    // never stored by the edge HTML cache (200 only), and auth() reads the real session, so /dashboard agrees.
    if ((await auth()).userId) redirect(safeRedirect(target));
    const copy = authCopy("sign-up", target);
    return (
        <AuthShell title={copy.title} subtitle={copy.subtitle} back={authBackLink(target)} entry={authEntryLinks(target)} lead={authLeadLink("sign-up", target)}>
            {target?.split(/[?#]/)[0] === GENERATED_PREVIEW_PATH && <KeptTripLine />}
            <Suspense>
                <SignUpForm googleEnabled={isGoogleSignInEnabled()} />
            </Suspense>
        </AuthShell>
    );
}
