"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { apiRequest } from "@/lib/api";
import { Button, Card, Input } from "@/components/ui/primitives";

function ResetForm() {
  const params = useSearchParams();
  const [token, setToken] = useState(params.get("token") || "");
  const [newPassword, setNewPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, new_password: newPassword }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed");
    }
  };

  return (
    <Card className="w-full max-w-md p-6 sm:p-8 space-y-5">
      <h1 className="text-xl font-bold">Set new password</h1>
      {done ? (
        <div className="space-y-3 text-sm">
          <p className="text-[#16A34A] font-medium">Password updated successfully.</p>
          <Link href="/login" className="inline-block text-[#4F46E5] underline">
            Sign in with new password →
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Input label="Reset token" required value={token} onChange={(e) => setToken(e.target.value)} />
          <Input label="New password" type="password" minLength={8} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          {error && <p className="text-xs text-[#DC2626]">{error}</p>}
          <Button type="submit" className="w-full">
            Update Password
          </Button>
        </form>
      )}
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <Suspense fallback={<div>Loading...</div>}>
        <ResetForm />
      </Suspense>
    </div>
  );
}
