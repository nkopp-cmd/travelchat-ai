import { QueryProvider } from "@/lib/query-client";
import { FirstLoad } from "@/components/layout/first-load";
import Skeleton from "./skeleton";

export default function ItinerariesQueryLayout({ children }: { children: React.ReactNode }) {
    return <QueryProvider><FirstLoad fallback={<Skeleton />}>{children}</FirstLoad></QueryProvider>;
}
