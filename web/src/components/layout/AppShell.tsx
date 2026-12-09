"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileText,
  LogIn,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { useTheme, useWorkspaceUi } from "@/components/providers";
import { Button } from "@/components/ui/primitives";
import { DocSignLogo } from "@/components/layout/DocSignLogo";

const NAV_ITEMS = [
  { href: "/documents", label: "Documents", icon: FileText },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, initialized, loading, guestAttempted, authError, logout, ensureGuestSession } = useAuthStore();
  const { theme, setTheme } = useTheme();
  const { workspaceOpen } = useWorkspaceUi();
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  React.useEffect(() => {
    if (initialized && !loading && !user && !guestAttempted) {
      ensureGuestSession();
    }
  }, [initialized, loading, user, guestAttempted, ensureGuestSession]);

  const isDocumentHome = pathname === "/" || pathname === "/documents" || pathname === "/upload";

  const isNavActive = (href: string) =>
    pathname === href ||
    (href === "/documents" && (pathname === "/" || pathname === "/upload" || pathname?.startsWith("/editor/"))) ||
    pathname?.startsWith(`${href}/`);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Slim Fixed Top Navigation Bar (max 56px = h-14) */}
      <header className="sticky top-0 z-40 h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-5 flex items-center justify-between gap-3">
          {/* Left: DocSign Logo */}
          <Link href="/documents" className="flex items-center shrink-0">
            <DocSignLogo size="sm" />
          </Link>

          {/* Center: Navigation Tabs (Desktop & Tablet >= 768px) */}
          <nav className="hidden md:flex items-center gap-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors",
                    active
                      ? "bg-[#4F46E5] text-white shadow-xs"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right: Theme Toggle + User Menu */}
          <div className="flex items-center gap-1.5 relative shrink-0">
            {!user && (
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] px-2 py-0.5 text-[11px] font-medium">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4F46E5] animate-ping" />
                Connecting
              </span>
            )}
            <button
              type="button"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle color theme"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="h-9 w-9 rounded-lg border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              title="User menu"
              aria-label="User menu"
              onClick={() => setUserMenuOpen((v) => !v)}
              className="h-9 w-9 rounded-lg border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <User className="h-4 w-4" />
            </button>

            {userMenuOpen && (
              <div className="absolute right-0 top-11 w-56 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg p-3 space-y-2 z-50">
                <div className="pb-2 border-b border-[var(--border-subtle)]">
                  <p className="text-xs font-semibold truncate">
                    {!user ? "Guest Session" : user.auth_provider === "guest" ? "Instant Workspace" : user.full_name}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)] truncate">
                    {!user ? "Connecting..." : user.auth_provider === "guest" ? "No sign-in required" : user.email}
                  </p>
                </div>
                <Link
                  href="/trash"
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" /> Trash
                </Link>
                <Link
                  href="/verify"
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#4F46E5]" /> Verify Sealed PDF
                </Link>
                {user && user.auth_provider !== "guest" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-start"
                    onClick={async () => {
                      setUserMenuOpen(false);
                      await logout();
                      router.replace("/login");
                    }}
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </Button>
                ) : (
                  <Link
                    href="/login"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-subtle)]"
                  >
                    <LogIn className="h-3.5 w-3.5" /> Sign in / Switch account
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={cn(
          "flex-1 max-w-7xl w-full mx-auto",
          workspaceOpen
            ? "p-0 sm:px-4 sm:py-2"
            : "px-3 py-3 sm:px-5 sm:py-4 pb-20 md:pb-6"
        )}
      >
        {initialized && !loading && !user && guestAttempted && authError ? (
          <div className="max-w-md mx-auto mt-10 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4 shadow-sm">
            <h2 className="text-lg font-bold">Workspace Server Unavailable</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {authError}. Free backend servers can take ~40s to wake up on first visit.
            </p>
            <Button onClick={() => ensureGuestSession()}>Retry</Button>
          </div>
        ) : !user && !isDocumentHome ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <div className="h-9 w-9 rounded-xl bg-[#4F46E5] animate-pulse" />
            <p className="text-sm text-[var(--text-secondary)]">Waking DocSign server...</p>
          </div>
        ) : (
          children
        )}
      </main>

      {/* Mobile Bottom Bar (< 768px) only when outside Workspace */}
      {!workspaceOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 min-h-[56px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur flex items-center justify-around px-2 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))]"
        >
          <Link
            href="/documents"
            className={cn(
              "flex items-center gap-1.5 min-h-[44px] rounded-xl px-4 py-1 text-xs transition-colors",
              isNavActive("/documents")
                ? "bg-[#4F46E5] text-white font-bold shadow-xs"
                : "text-[var(--text-secondary)] font-medium"
            )}
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span>Documents</span>
          </Link>
          <Link
            href="/verify"
            className={cn(
              "flex items-center gap-1.5 min-h-[44px] rounded-xl px-4 py-1 text-xs transition-colors",
              isNavActive("/verify")
                ? "bg-[#4F46E5] text-white font-bold shadow-xs"
                : "text-[var(--text-secondary)] font-medium"
            )}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Verify</span>
          </Link>
        </nav>
      )}
    </div>
  );
}
