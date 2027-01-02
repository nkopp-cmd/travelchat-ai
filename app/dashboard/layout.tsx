import { QueryProvider } from "@/lib/query-client";
import { FirstLoad } from "@/components/layout/first-load";
import Skeleton from "./skeleton";
import { AppBackground } from "@/components/layout/app-background";

export default function DashboardLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <AppBackground ambient fitParent contentClassName="flex">
            <div className="min-w-0 flex-1 bg-transparent p-3 pb-4 sm:p-4 md:p-8 md:pb-8">
                <QueryProvider><FirstLoad fallback={<Skeleton />}>{children}</FirstLoad></QueryProvider>
            </div>
        </AppBackground>
    );
}
