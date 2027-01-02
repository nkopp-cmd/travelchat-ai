"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { markStarted } from "@/components/layout/first-load";
import { isMobileBottomNavHidden } from "@/lib/layout/mobile-chrome";
import { watchPageWait } from "@/lib/page-wait";

interface MainContentShellProps {
  children: React.ReactNode;
}

export function MainContentShell({ children }: MainContentShellProps) {
  const pathname = usePathname();
  useEffect(() => {
    markStarted();
    watchPageWait();
  }, []);
  const reserveBottomNavSpace = !isMobileBottomNavHidden(pathname);

  return (
    <main
      id="main-content"
      className={reserveBottomNavSpace ? "flex-1 min-w-0 pb-[var(--ll-nav-clearance)]" : "flex-1 min-w-0"}
      tabIndex={-1}
    >
      {children}
    </main>
  );
}
