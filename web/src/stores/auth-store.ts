import { create } from "zustand";
import { apiRequest, setAccessToken } from "@/lib/api";

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  email_verified: boolean;
  two_factor_enabled: boolean;
  auth_provider?: string;
  profile?: {
    phone?: string | null;
    job_title?: string | null;
    company_name?: string | null;
    country?: string;
    timezone?: string;
  };
  settings?: {
    theme: "light" | "dark" | "system";
    locale: string;
    default_ink_color: string;
    auto_save_interval_sec: number;
    snap_to_guides: boolean;
    ai_external_consent: boolean;
    email_notifications: boolean;
  };
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  initialized: boolean;
  guestAttempted: boolean;
  authError: string | null;
  fetchMe: () => Promise<AuthUser | null>;
  ensureGuestSession: () => Promise<AuthUser | null>;
  setAuth: (user: AuthUser, accessToken?: string) => void;
  logout: () => Promise<void>;
}

let pendingGuestPromise: Promise<AuthUser | null> | null = null;

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: false,
  initialized: false,
  guestAttempted: false,
  authError: null,

  fetchMe: async () => {
    set({ loading: true });
    try {
      const res = await apiRequest<{ authenticated: boolean; user: AuthUser | null }>("/auth/session", {
        skipAuthRetry: true,
      });
      set({ user: res.user, loading: false, initialized: true, authError: null });
      return res.user;
    } catch {
      set({ user: null, loading: false, initialized: true });
      return null;
    }
  },

  ensureGuestSession: async () => {
    if (pendingGuestPromise) return pendingGuestPromise;
    pendingGuestPromise = (async () => {
      set({ loading: true, guestAttempted: true, authError: null });
      try {
        const res = await apiRequest<{ user: AuthUser; access_token?: string }>("/auth/guest", {
          method: "POST",
          body: JSON.stringify({}),
        });
        if (res.access_token) setAccessToken(res.access_token);
        set({ user: res.user, loading: false, initialized: true, authError: null });
        return res.user;
      } catch (err) {
        set({
          loading: false,
          initialized: true,
          authError: err instanceof Error ? err.message : "Could not connect to DocSeal backend",
        });
        return null;
      } finally {
        pendingGuestPromise = null;
      }
    })();
    return pendingGuestPromise;
  },

  setAuth: (user, accessToken) => {
    if (accessToken) setAccessToken(accessToken);
    set({ user, initialized: true, loading: false, authError: null });
  },

  logout: async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST", body: JSON.stringify({}) });
    } catch {
      // ignore network issues during logout
    }
    setAccessToken(null);
    set({ user: null, initialized: true });
  },
}));
