"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiRequest, ApiError } from "@/lib/api";
import { useAuthStore, type AuthUser } from "@/stores/auth-store";
import { Button, Card, Input } from "@/components/ui/primitives";
import { DocSignLogo } from "@/components/layout/DocSignLogo";
import { Lock } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);
  const fetchMe = useAuthStore((s) => s.fetchMe);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needs2FA, setNeeds2FA] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ access_token: string; user: AuthUser }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          totp_code: needs2FA ? totpCode : undefined,
          device_name: "Web Browser",
        }),
      });
      setAuth(res.user, res.access_token);
      await fetchMe();
      router.push(res.user.role === "super_admin" ? "/admin" : "/documents");
    } catch (err) {
      if (err instanceof ApiError && err.code === "TWO_FACTOR_REQUIRED") {
        setNeeds2FA(true);
        setError("Enter your 6-digit authenticator code to continue.");
      } else {
        setError(err instanceof Error ? err.message : "Sign in failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <Card className="w-full max-w-md p-6 sm:p-8 space-y-6">
        <div className="space-y-1 text-center">
          <div className="flex justify-center">
            <DocSignLogo size="lg" showWordmark={false} />
          </div>
          <h1 className="text-xl font-bold pt-2">Sign in to DocSign</h1>
          <p className="text-sm text-[var(--text-secondary)]">Access your documents, signatures, and seals</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Email address"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />
          <Input
            label="Password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
          {needs2FA && (
            <Input
              label="Two-Factor Authenticator Code"
              type="text"
              inputMode="numeric"
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="123456"
            />
          )}

          {error && (
            <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 p-3 text-xs text-[#DC2626]">
              {error}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            <Lock className="h-4 w-4" />
            {loading ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <Link href="/forgot-password" className="hover:underline text-[#4F46E5]">
            Forgot password?
          </Link>
          <Link href="/register" className="hover:underline text-[#4F46E5] font-medium">
            Create an account
          </Link>
        </div>
      </Card>
    </div>
  );
}
