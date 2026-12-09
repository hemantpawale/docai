"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, FileCheck2, Search, ShieldAlert, ShieldCheck, UploadCloud } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatDate } from "@/lib/utils";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { DocSignLogo } from "@/components/layout/DocSignLogo";

interface VerifyResult {
  verified: boolean;
  document_id?: string;
  document_title?: string;
  status?: string;
  version_number?: number;
  sealed_at?: string;
  sha256_hash: string;
  seal_signature?: string;
  reason?: string;
  signers?: Array<{
    name: string;
    email: string;
    status: string;
    signed_at?: string | null;
  }>;
}

async function sha256HexFromFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function VerifyContent() {
  const searchParams = useSearchParams();
  const initialHash = searchParams.get("hash") || "";
  const [hashInput, setHashInput] = useState(initialHash);
  const [fileName, setFileName] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runVerify = useCallback(async (hex: string) => {
    const clean = hex.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(clean)) {
      setError("Please provide a valid 64-character SHA-256 fingerprint or drop a PDF file.");
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const res = await apiRequest<VerifyResult>("/verify", {
        method: "POST",
        body: JSON.stringify({ sha256_hash: clean }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (initialHash && /^[a-fA-F0-9]{64}$/.test(initialHash)) {
      runVerify(initialHash);
    }
  }, [initialHash, runVerify]);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    const hex = await sha256HexFromFile(file);
    setHashInput(hex);
    runVerify(hex);
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      <header className="h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 sm:px-6 flex items-center justify-between">
        <Link href="/documents">
          <DocSignLogo size="sm" />
        </Link>
        <Link
          href="/documents"
          className="text-xs font-semibold text-[#4F46E5] hover:underline flex items-center gap-1"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Documents
        </Link>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-8 space-y-5">
        <div className="text-center space-y-1.5">
          <div className="h-12 w-12 rounded-2xl bg-[#4F46E5]/10 text-[#4F46E5] flex items-center justify-center mx-auto">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Verify Sealed PDF</h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
            Drop any exported or signed PDF below. Its SHA-256 fingerprint is computed locally in your browser — your
            file never leaves your device.
          </p>
        </div>

        <Card className="p-5 space-y-4">
          <label className="rounded-xl border-2 border-dashed border-[var(--border-subtle)] hover:border-[#4F46E5] p-6 text-center flex flex-col items-center gap-2 cursor-pointer transition-colors">
            <UploadCloud className="h-7 w-7 text-[#4F46E5]" />
            <span className="text-sm font-semibold">
              {fileName ? `Checked: ${fileName}` : "Drop PDF here or tap to select"}
            </span>
            <span className="text-xs text-[var(--text-muted)]">Zero-upload local SHA-256 verification</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runVerify(hashInput);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              placeholder="Or paste 64-character SHA-256 fingerprint..."
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
              className="h-10 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-mono"
            />
            <Button type="submit" disabled={checking} className="shrink-0">
              <Search className="h-4 w-4" /> {checking ? "Verifying..." : "Verify Hash"}
            </Button>
          </form>

          {error && <p className="text-xs text-[#DC2626] font-medium">{error}</p>}
        </Card>

        {result && (
          <Card className="p-5 space-y-4">
            {result.verified ? (
              <>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-6 w-6 text-[#15803D] shrink-0" />
                    <div>
                      <h2 className="text-base font-bold text-[#15803D]">Authentic Sealed Document</h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Matches DocSign tamper-evident SHA-256 & HMAC seal
                      </p>
                    </div>
                  </div>
                  <Badge variant="success">Verified</Badge>
                </div>

                <div className="rounded-xl bg-[var(--bg-subtle)] p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Document:</span>
                    <span className="font-semibold flex items-center gap-1">
                      <FileCheck2 className="h-3.5 w-3.5 text-[#4F46E5]" /> {result.document_title}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Version:</span>
                    <span className="font-medium">v{result.version_number} ({result.status})</span>
                  </div>
                  {result.sealed_at && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Sealed At:</span>
                      <span className="font-medium">{formatDate(result.sealed_at)}</span>
                    </div>
                  )}
                  <div className="pt-1">
                    <span className="text-[var(--text-muted)] block">SHA-256 Fingerprint:</span>
                    <code className="text-[11px] font-mono break-all text-[var(--text-primary)]">
                      {result.sha256_hash}
                    </code>
                  </div>
                </div>

                {result.signers && result.signers.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Signers
                    </p>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
                      {result.signers.map((s, idx) => (
                        <div key={idx} className="px-3 py-2 flex items-center justify-between text-xs">
                          <div>
                            <p className="font-semibold">{s.name}</p>
                            <p className="text-[var(--text-muted)]">{s.email}</p>
                          </div>
                          <Badge variant={s.status === "signed" ? "success" : "warning"}>{s.status}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-6 w-6 text-[#DC2626] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-[#DC2626]">Not Verified</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {result.reason || "This file does not match any sealed document record."}
                  </p>
                  <code className="text-[11px] font-mono break-all text-[var(--text-muted)] block pt-1">
                    {result.sha256_hash}
                  </code>
                </div>
              </div>
            )}
          </Card>
        )}
      </main>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm">Loading verifier...</div>}>
      <VerifyContent />
    </Suspense>
  );
}
