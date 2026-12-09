"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Check, CheckCircle2, FileText, PenTool, ShieldCheck, XCircle } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { DocSignLogo } from "@/components/layout/DocSignLogo";
import { useToast } from "@/components/providers";
import { SessionSignatureModal, type SessionAssetResult } from "@/components/workspace/SessionAssetModals";

interface PublicSigningSession {
  signing_request_id: string;
  title: string;
  message: string;
  signing_mode: string;
  request_status: string;
  document_id: string;
  document_title: string;
  page_count: number;
  seal_sha256?: string | null;
  pages: Array<{ page_index: number; width_pt: number; height_pt: number; thumbnail_url?: string | null }>;
  elements: Array<{
    id: string;
    page_index: number;
    element_type: string;
    x_norm: number;
    y_norm: number;
    width_norm: number;
    height_norm: number;
    payload?: Record<string, unknown>;
  }>;
  recipient: {
    id: string;
    name: string;
    email: string;
    status: string;
    signed_at?: string | null;
  };
}

export default function PublicSignPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || "";
  const { pushToast } = useToast();

  const [session, setSession] = useState<PublicSigningSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [consent, setConsent] = useState(false);
  const [sigAsset, setSigAsset] = useState<SessionAssetResult | null>(null);
  const [showSigModal, setShowSigModal] = useState(false);
  const [placement, setPlacement] = useState<{ page_index: number; x_norm: number; y_norm: number }>({
    page_index: 0,
    x_norm: 0.35,
    y_norm: 0.72,
  });
  const [submitting, setSubmitting] = useState(false);
  const [completedSeal, setCompletedSeal] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<PublicSigningSession>(`/signing/public/${token}`);
      setSession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid or expired signing link");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSignSubmit = async () => {
    if (!sigAsset || !consent) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ status: string; seal_sha256?: string | null }>(
        `/signing/public/${token}/sign`,
        {
          method: "POST",
          body: JSON.stringify({
            consent_given: true,
            signature_data_url: sigAsset.data_url,
            page_index: placement.page_index,
            x_norm: placement.x_norm,
            y_norm: placement.y_norm,
            width_norm: 0.24,
            height_norm: 0.09,
          }),
        }
      );
      setCompletedSeal(res.seal_sha256 || "SIGNED");
      pushToast("Document signed successfully", "success");
      load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Signing failed", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async () => {
    const reason = window.prompt("Optional reason for declining:", "Declined by signer");
    if (reason === null) return;
    setSubmitting(true);
    try {
      await apiRequest(`/signing/public/${token}/decline`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      pushToast("Signing request declined", "info");
      load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not decline", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      <header className="h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 sm:px-6 flex items-center justify-between">
        <DocSignLogo size="sm" />
        <Link href="/verify" className="text-xs font-semibold text-[#4F46E5] hover:underline flex items-center gap-1">
          <ShieldCheck className="h-3.5 w-3.5" /> Verify
        </Link>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-3 sm:px-6 py-6 space-y-4">
        {loading ? (
          <Card className="p-8 text-center text-sm text-[var(--text-secondary)]">Loading signing session...</Card>
        ) : error || !session ? (
          <Card className="p-8 text-center space-y-2">
            <XCircle className="h-8 w-8 text-[#DC2626] mx-auto" />
            <h1 className="text-base font-bold">Signing Link Unavailable</h1>
            <p className="text-xs text-[var(--text-secondary)]">{error || "Could not load document."}</p>
          </Card>
        ) : (
          <>
            <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <FileText className="h-4 w-4 text-[#4F46E5]" />
                  <h1 className="text-base font-bold truncate">{session.document_title}</h1>
                  <Badge variant={session.recipient.status === "signed" ? "success" : "indigo"}>
                    {session.recipient.status}
                  </Badge>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  Signer: <span className="font-semibold">{session.recipient.name}</span> ({session.recipient.email})
                </p>
                {session.message && <p className="text-xs text-[var(--text-muted)] pt-1">{session.message}</p>}
              </div>

              {session.recipient.status !== "signed" && session.recipient.status !== "declined" && (
                <div className="flex items-center gap-2 shrink-0">
                  <Button variant="outline" size="sm" onClick={handleDecline} disabled={submitting}>
                    <XCircle className="h-3.5 w-3.5" /> Decline
                  </Button>
                  <Button size="sm" onClick={() => setShowSigModal(true)}>
                    <PenTool className="h-3.5 w-3.5" /> {sigAsset ? "Change Signature" : "Draw / Type Signature"}
                  </Button>
                </div>
              )}
            </Card>

            {(session.recipient.status === "signed" || completedSeal) && (
              <Card className="p-4 border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-[#15803D] shrink-0" />
                  <div className="text-xs">
                    <p className="font-bold text-[#15803D]">Signature Recorded</p>
                    <p className="text-[var(--text-secondary)]">
                      Your electronic signature and consent have been logged in the audit trail.
                    </p>
                  </div>
                </div>
                {(completedSeal && completedSeal !== "SIGNED") || session.seal_sha256 ? (
                  <Link
                    href={`/verify?hash=${completedSeal && completedSeal !== "SIGNED" ? completedSeal : session.seal_sha256}`}
                    className="text-xs font-semibold text-[#4F46E5] hover:underline shrink-0"
                  >
                    Verify Seal →
                  </Link>
                ) : null}
              </Card>
            )}

            {/* Document Pages */}
            <div className="space-y-4">
              {session.pages.map((p) => {
                const pageEls = session.elements.filter((el) => el.page_index === p.page_index);
                const showDraftPin =
                  sigAsset &&
                  session.recipient.status !== "signed" &&
                  placement.page_index === p.page_index;

                return (
                  <div
                    key={p.page_index}
                    onClick={(e) => {
                      if (!sigAsset || session.recipient.status === "signed") return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const xNorm = Math.max(0, Math.min(0.76, (e.clientX - rect.left) / rect.width - 0.12));
                      const yNorm = Math.max(0, Math.min(0.9, (e.clientY - rect.top) / rect.height - 0.04));
                      setPlacement({ page_index: p.page_index, x_norm: xNorm, y_norm: yNorm });
                    }}
                    className={`relative mx-auto max-w-2xl bg-white rounded-xl border border-[var(--border-subtle)] shadow-sm overflow-hidden ${
                      sigAsset && session.recipient.status !== "signed" ? "cursor-crosshair" : ""
                    }`}
                  >
                    {p.thumbnail_url ? (
                      <img src={p.thumbnail_url} alt={`Page ${p.page_index + 1}`} className="w-full h-auto block" />
                    ) : (
                      <div className="h-96 flex items-center justify-center text-xs text-[var(--text-muted)]">
                        Page {p.page_index + 1}
                      </div>
                    )}

                    {pageEls.map((el) => {
                      const imgUrl = el.payload?.image_data_url as string | undefined;
                      return (
                        <div
                          key={el.id}
                          style={{
                            left: `${el.x_norm * 100}%`,
                            top: `${el.y_norm * 100}%`,
                            width: `${el.width_norm * 100}%`,
                            height: `${el.height_norm * 100}%`,
                          }}
                          className="absolute pointer-events-none"
                        >
                          {imgUrl && <img src={imgUrl} alt={el.element_type} className="w-full h-full object-contain" />}
                        </div>
                      );
                    })}

                    {showDraftPin && (
                      <div
                        style={{
                          left: `${placement.x_norm * 100}%`,
                          top: `${placement.y_norm * 100}%`,
                          width: "24%",
                          height: "9%",
                        }}
                        className="absolute border-2 border-dashed border-[#4F46E5] bg-[#4F46E5]/5 rounded p-0.5 pointer-events-none"
                      >
                        <img src={sigAsset.data_url} alt="Your signature" className="w-full h-full object-contain" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {session.recipient.status !== "signed" && session.recipient.status !== "declined" && (
              <Card className="p-4 space-y-3 sticky bottom-3 shadow-lg">
                <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#4F46E5]"
                  />
                  <span>
                    I agree to use electronic records and signatures, and confirm I am authorized to apply this
                    signature to <strong>{session.document_title}</strong>.
                  </span>
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {sigAsset ? "Tap anywhere on the page to reposition your signature." : "Step 1: Draw or type your signature."}
                  </span>
                  <Button
                    size="sm"
                    disabled={!sigAsset || !consent || submitting}
                    onClick={handleSignSubmit}
                  >
                    <Check className="h-4 w-4" /> {submitting ? "Signing..." : "Complete & Sign"}
                  </Button>
                </div>
              </Card>
            )}
          </>
        )}
      </main>

      {showSigModal && (
        <SessionSignatureModal
          onSelect={(asset) => {
            setSigAsset(asset);
            setShowSigModal(false);
          }}
          onClose={() => setShowSigModal(false)}
        />
      )}
    </div>
  );
}
