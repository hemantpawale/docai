"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileText,
  PenTool,
  Plus,
  Stamp,
  Trash2,
  Type,
  UploadCloud,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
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
  const { user, initialized, loading, guestAttempted, authError, ensureGuestSession } = useAuthStore();
  const [fabOpen, setFabOpen] = useState(false);

  React.useEffect(() => {
    if (initialized && !loading && !user && !guestAttempted) {
      ensureGuestSession();
    }
  }, [initialized, loading, user, guestAttempted, ensureGuestSession]);

  const isDocumentHome = pathname === "/" || pathname === "/documents" || pathname === "/upload";

  const isNavActive = (href: string) =>
    pathname === href ||
    (href === "/documents" && (pathname === "/" || pathname === "/upload")) ||
    pathname?.startsWith(`${href}/`);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Compact Top Navigation Bar (Desktop & Mobile Header) */}
      <header className="sticky top-0 z-30 h-13 border-b border-[var(--border-subtle)] bg-white/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-5 flex items-center justify-between gap-3">
          <Link href="/documents" className="flex items-center gap-2 shrink-0">
            <div className="h-8 w-8 rounded-xl bg-[#4F46E5] text-white flex items-center justify-center font-bold text-xs shadow-sm">
              DS
            </div>
            <span className="font-bold text-sm tracking-tight">DocSeal AI</span>
          </Link>

          {/* Desktop Compact Inline Tabs */}
          <nav className="hidden lg:flex items-center gap-1 bg-slate-100/80 p-1 rounded-full" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all",
                    active
                      ? "bg-white text-[#4F46E5] shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Status indicator while waking free backend */}
          <div className="flex items-center gap-2">
            {!user && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 text-[#4F46E5] px-2.5 py-1 text-[11px] font-medium">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4F46E5] animate-ping" />
                Connecting...
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content — Full Width, Space-Optimized */}
      <main className="flex-1 px-3 py-3 sm:px-5 sm:py-4 max-w-7xl w-full mx-auto pb-24 lg:pb-6">
        {initialized && !loading && !user && guestAttempted && authError ? (
          <div className="max-w-md mx-auto mt-10 rounded-2xl border border-[var(--border-subtle)] bg-white p-6 text-center space-y-4 shadow-sm">
            <h2 className="text-lg font-bold">Workspace Server Unavailable</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {authError}. Free backend servers can take ~40s to wake up on first visit.
            </p>
            <Button onClick={() => ensureGuestSession()}>Retry</Button>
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

      {/* Mobile Floating Frosted-Glass Quick Action Grid (Reference Video Style) */}
      {fabOpen && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="fixed inset-0 bg-black/15 backdrop-blur-[2px]" onClick={() => setFabOpen(false)} />
          <div className="fixed bottom-20 left-3 right-16 z-50 rounded-3xl border border-white/80 bg-white/85 backdrop-blur-2xl shadow-[0_12px_40px_rgba(15,23,42,0.14)] p-3.5">
            <div className="grid grid-cols-4 gap-2.5">
              {[
                { label: "Upload", icon: UploadCloud, href: "/documents" },
                { label: "Draw Sign", icon: PenTool, href: "/signatures" },
                { label: "Type Sign", icon: Type, href: "/signatures" },
                { label: "Stamp", icon: Stamp, href: "/stamps" },
                { label: "Docs", icon: FileText, href: "/documents" },
                { label: "Trash", icon: Trash2, href: "/trash" },
              ].map((act) => {
                const Icon = act.icon;
                return (
                  <button
                    key={act.label}
                    type="button"
                    onClick={() => {
                      setFabOpen(false);
                      router.push(act.href);
                    }}
                    className="flex flex-col items-center gap-1.5 group cursor-pointer"
                  >
                    <div className="h-13 w-13 rounded-2xl bg-slate-100/90 group-active:scale-95 transition-transform flex items-center justify-center text-[#0F172A]">
                      <Icon className="h-5 w-5 stroke-[1.75]" />
                    </div>
                    <span className="text-[11px] font-medium text-slate-700 leading-none">{act.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Floating Frosted-Glass Pill Bar + Circular + FAB */}
      <div className="lg:hidden fixed bottom-3 inset-x-3 z-50 flex items-center gap-2.5 pb-[env(safe-area-inset-bottom)] pointer-events-none">
        <nav
          aria-label="Mobile navigation"
          className="pointer-events-auto flex-1 h-14 rounded-full border border-white/80 bg-white/85 backdrop-blur-2xl shadow-[0_8px_30px_rgba(15,23,42,0.12)] px-1.5 grid grid-cols-4 items-center"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setFabOpen(false)}
                className={cn(
                  "flex flex-col items-center justify-center gap-0.5 h-11 rounded-full transition-all",
                  active
                    ? "bg-slate-100 text-[#4F46E5]"
                    : "text-slate-600 active:scale-95"
                )}
              >
                <Icon className="h-4.5 w-4.5 stroke-[1.9] shrink-0" />
                <span className="text-[10px] font-semibold leading-none">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <button
          type="button"
          aria-label={fabOpen ? "Close quick actions" : "Open quick actions"}
          onClick={() => setFabOpen((v) => !v)}
          className="pointer-events-auto h-14 w-14 rounded-full border border-white/80 bg-white/90 backdrop-blur-2xl shadow-[0_8px_30px_rgba(15,23,42,0.14)] flex items-center justify-center text-[#0F172A] active:scale-95 transition-transform shrink-0 cursor-pointer"
        >
          {fabOpen ? <X className="h-5 w-5 stroke-[2]" /> : <Plus className="h-5 w-5 stroke-[2]" />}
        </button>
      </div>
    </div>
  );
}
