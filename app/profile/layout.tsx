import { FirstLoad } from "@/components/layout/first-load";
import Skeleton from "./skeleton";

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
    return <FirstLoad fallback={<Skeleton />}>{children}</FirstLoad>;
}
