"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { apiRequest } from "@/lib/api";
import { Button, Card, Input } from "@/components/ui/primitives";

function VerifyBox() {
  const params = useSearchParams();
  const [token, setToken] = useState(params.get("token") || "");
  const [status, setStatus] = useState<string | null>(null);

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) });
      setStatus("verified");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Verification failed");
    }
  };

  return (
    <Card className="w-full max-w-md p-6 sm:p-8 space-y-4">
      <h1 className="text-xl font-bold">Verify Email Address</h1>
      <form onSubmit={verify} className="space-y-4">
        <Input label="Verification token" required value={token} onChange={(e) => setToken(e.target.value)} />
        <Button type="submit" className="w-full">
          Verify Email
        </Button>
      </form>
      {status === "verified" ? (
        <p className="text-sm text-[#16A34A] font-medium">
          Email verified! <Link href="/documents" className="underline">Return to documents</Link>
        </p>
      ) : status ? (
        <p className="text-xs text-[#DC2626]">{status}</p>
      ) : null}
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <Suspense fallback={<div>Loading...</div>}>
        <VerifyBox />
      </Suspense>
    </div>
  );
}
