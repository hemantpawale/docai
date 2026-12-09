"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { useAuthStore } from "@/stores/auth-store";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, initialized, loading, ensureGuestSession } = useAuthStore();

  React.useEffect(() => {
    if (initialized && !loading && !user) {
      ensureGuestSession();
    }
  }, [initialized, loading, user, ensureGuestSession]);

  // Editor has its own dedicated 3-pane full-viewport workspace toolbar
  if (pathname?.startsWith("/editor/")) {
    if (!initialized || !user) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)]">
          <div className="flex flex-col items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#4F46E5] animate-pulse" />
            <p className="text-sm text-[var(--text-secondary)]">Preparing Document Editor...</p>
          </div>
        </div>
      );
    }
    return <>{children}</>;
  }

  return <AppShell>{children}</AppShell>;
}
