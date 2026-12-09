"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileText,
  LogOut,
  Menu,
  Moon,
  PenTool,
  ShieldCheck,
  Stamp,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { useTheme } from "@/components/providers";
import { Button } from "@/components/ui/primitives";

const NAV_ITEMS = [
  { href: "/documents", label: "Document", icon: FileText },
  { href: "/signatures", label: "Signatures", icon: PenTool },
  { href: "/stamps", label: "Stamps", icon: Stamp },
  { href: "/trash", label: "Trash", icon: Trash2 },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, initialized, loading, guestAttempted, authError, logout, ensureGuestSession } = useAuthStore();
  const { theme, setTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);

  React.useEffect(() => {
    if (initialized && !loading && !user && !guestAttempted) {
      ensureGuestSession();
    }
  }, [initialized, loading, user, guestAttempted, ensureGuestSession]);

  const isDocumentHome = pathname === "/" || pathname === "/documents" || pathname === "/upload";

  const navContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <Link href="/documents" className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-[#4F46E5] text-white flex items-center justify-center font-bold">
            DS
          </div>
          <div>
            <span className="font-bold text-sm tracking-tight block">DocSeal AI</span>
            <span className="text-[11px] text-[var(--text-muted)] block">Signing & Stamps</span>
          </div>
        </Link>
        <button
          type="button"
          aria-label="Close navigation"
          className="lg:hidden p-2 rounded-lg hover:bg-[var(--bg-subtle)]"
          onClick={() => setDrawerOpen(false)}
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            pathname === item.href ||
            (item.href === "/documents" && (pathname === "/" || pathname === "/upload")) ||
            pathname?.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setDrawerOpen(false)}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors min-h-[42px]",
                active
                  ? "bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
        {user?.role === "super_admin" && (
          <Link
            href="/admin"
            onClick={() => setDrawerOpen(false)}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors min-h-[42px] mt-2 border border-indigo-200 dark:border-indigo-900",
              pathname?.startsWith("/admin")
                ? "bg-[#4F46E5] text-white"
                : "text-[#4F46E5] hover:bg-[var(--accent-soft)]"
            )}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Super Admin Portal</span>
          </Link>
        )}
      </nav>

      <div className="p-3 border-t border-[var(--border-subtle)] space-y-2">
        <div className="px-2 py-1">
          <p className="text-xs font-semibold truncate">
            {!user ? "Connecting..." : user.auth_provider === "guest" ? "Instant Workspace" : user.full_name}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] truncate">
            {!user ? "Waking backend server" : user.auth_provider === "guest" ? "No sign-in required" : user.email}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex-1"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label="Toggle color theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {theme === "dark" ? "Light" : "Dark"}
          </Button>
          {user && user.auth_provider !== "guest" ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await logout();
                router.replace("/login");
              }}
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          ) : (
            <Link
              href="/login"
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-subtle)]"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)]">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col sticky top-0 h-screen">
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-[var(--bg-surface)] h-full shadow-xl z-10">
            {navContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile/Tablet Header */}
        <header className="lg:hidden sticky top-0 z-30 h-14 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setDrawerOpen(true)}
            className="p-2 -ml-2 rounded-lg hover:bg-[var(--bg-subtle)] min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-bold text-sm">DocSeal AI</span>
          <Link
            href="/upload"
            className="inline-flex items-center justify-center rounded-lg bg-[#4F46E5] text-white px-3 h-9 text-xs font-medium"
          >
            Upload
          </Link>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto pb-24 lg:pb-8">
          {initialized && !loading && !user && guestAttempted && authError ? (
            <div className="max-w-md mx-auto mt-12 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4">
              <h2 className="text-lg font-bold">Workspace Server Unavailable</h2>
              <p className="text-sm text-[var(--text-secondary)]">
                {authError}. Free backend servers can take ~40s to wake up on first visit.
              </p>
              <div className="flex items-center justify-center gap-3">
                <Button onClick={() => ensureGuestSession()}>Retry</Button>
                <Link href="/login" className="text-sm font-medium text-[#4F46E5] underline">
                  Sign in
                </Link>
              </div>
            </div>
          ) : !user && !isDocumentHome ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3">
              <div className="h-9 w-9 rounded-xl bg-[#4F46E5] animate-pulse" />
              <p className="text-sm text-[var(--text-secondary)]">Waking DocSeal AI server...</p>
            </div>
          ) : (
            children
          )}
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur px-1 pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-4">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href ||
                (item.href === "/documents" && (pathname === "/" || pathname === "/upload")) ||
                pathname?.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 py-2 min-h-[54px] text-[11px] font-medium transition-colors",
                    active ? "text-[#4F46E5]" : "text-[var(--text-secondary)]"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate max-w-[60px]">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
