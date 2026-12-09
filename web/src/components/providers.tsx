"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/auth-store";

type ThemeMode = "light" | "dark" | "system";

interface ThemeContextVal {
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextVal>({ theme: "light", setTheme: () => {} });

export function useTheme() {
  return useContext(ThemeContext);
}

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastItem {
  id: string;
  title: string;
  variant: "success" | "error" | "info";
  action?: ToastAction;
}

const ToastContext = createContext<{
  pushToast: (title: string, variant?: ToastItem["variant"], action?: ToastAction) => void;
}>({
  pushToast: () => {},
});

const WorkspaceUiContext = createContext<{
  workspaceOpen: boolean;
  setWorkspaceOpen: (open: boolean) => void;
}>({
  workspaceOpen: false,
  setWorkspaceOpen: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function useWorkspaceUi() {
  return useContext(WorkspaceUiContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 15_000, retry: 1 },
        },
      })
  );
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const fetchMe = useAuthStore((s) => s.fetchMe);

  useEffect(() => {
    fetchMe();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, [fetchMe]);

  useEffect(() => {
    const root = document.documentElement;
    const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    const isDark = theme === "dark" || (theme === "system" && prefersDark);
    root.classList.toggle("dark", isDark);
  }, [theme]);

  const setTheme = (t: ThemeMode) => {
    setThemeState(t);
  };

  const pushToast = (title: string, variant: ToastItem["variant"] = "info", action?: ToastAction) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, title, variant, action }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, action ? 5500 : 3500);
  };

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeContext.Provider value={{ theme, setTheme }}>
        <WorkspaceUiContext.Provider value={{ workspaceOpen, setWorkspaceOpen }}>
          <ToastContext.Provider value={{ pushToast }}>
            {children}
            <div
              aria-live="polite"
              className="fixed bottom-20 md:bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
            >
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className={`pointer-events-auto rounded-lg border px-4 py-3 text-sm font-medium shadow-lg transition-all flex items-center justify-between gap-3 ${
                    t.variant === "error"
                      ? "bg-red-600 text-white border-red-700"
                      : t.variant === "success"
                      ? "bg-emerald-600 text-white border-emerald-700"
                      : "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                  }`}
                >
                  <span>{t.title}</span>
                  {t.action && (
                    <button
                      type="button"
                      onClick={() => {
                        t.action?.onClick();
                        setToasts((prev) => prev.filter((x) => x.id !== t.id));
                      }}
                      className="px-2 py-1 rounded bg-[#4F46E5] text-white text-xs font-semibold hover:bg-[#4338CA] cursor-pointer shrink-0"
                    >
                      {t.action.label}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </ToastContext.Provider>
        </WorkspaceUiContext.Provider>
      </ThemeContext.Provider>
    </QueryClientProvider>
  );
}
