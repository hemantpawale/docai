"use client";

import React, { useState } from "react";
import Link from "next/link";
import { apiRequest } from "@/lib/api";
import { Button, Card, Input } from "@/components/ui/primitives";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; dev_reset_token?: string }>("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setMessage(res.message);
      if (res.dev_reset_token) setDevToken(res.dev_reset_token);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <Card className="w-full max-w-md p-6 sm:p-8 space-y-5">
        <h1 className="text-xl font-bold">Reset your password</h1>
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input label="Account email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? "Sending..." : "Request Reset Token"}
          </Button>
        </form>
        {message && (
          <div className="rounded-lg bg-[var(--accent-soft)] p-3 text-xs space-y-1">
            <p>{message}</p>
            {devToken && (
              <Link href={`/reset-password?token=${encodeURIComponent(devToken)}`} className="text-[#4F46E5] font-semibold underline block">
                Continue to reset password →
              </Link>
            )}
          </div>
        )}
        <Link href="/login" className="block text-xs text-center text-[#4F46E5] hover:underline">
          Back to Sign in
        </Link>
      </Card>
    </div>
  );
}
