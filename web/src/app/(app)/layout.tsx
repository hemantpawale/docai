"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { useAuthStore } from "@/stores/auth-store";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, initialized, loading, guestAttempted, authError, ensureGuestSession } = useAuthStore();

  React.useEffect(() => {
    if (initialized && !loading && !user && !guestAttempted) {
      ensureGuestSession();
    }
  }, [initialized, loading, user, guestAttempted, ensureGuestSession]);

  // Editor has its own dedicated 3-pane full-viewport workspace toolbar
  if (pathname?.startsWith("/editor/")) {
    if (initialized && !loading && !user && guestAttempted && authError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-4">
          <div className="max-w-md w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4">
            <h1 className="text-lg font-bold">Workspace Server Unavailable</h1>
            <p className="text-sm text-[var(--text-secondary)]">{authError}</p>
            <button
              type="button"
              onClick={() => ensureGuestSession()}
              className="px-4 py-2 rounded-lg bg-[#4F46E5] text-white text-sm font-medium cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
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
