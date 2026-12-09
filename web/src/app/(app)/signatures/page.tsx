"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, PenTool, Plus, Sliders, Star, Trash2 } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Badge, Button, Card, EmptyState, ErrorState, PageSkeleton } from "@/components/ui/primitives";
import { SignatureCreatorModal } from "@/components/assets/SignatureCreatorModal";
import { TransparencyWorkbench, type TransparentAsset } from "@/components/assets/TransparencyWorkbench";
import { useToast } from "@/components/providers";

export default function SignaturesPage() {
  const { pushToast } = useToast();
  const [showCreate, setShowCreate] = useState(false);
  const [inspectAsset, setInspectAsset] = useState<TransparentAsset | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["signatures"],
    queryFn: () => apiRequest<{ items: TransparentAsset[] }>("/signatures"),
  });

  const handleRename = async (sig: TransparentAsset) => {
    const next = window.prompt("Rename signature", sig.name);
    if (!next || !next.trim()) return;
    await apiRequest(`/signatures/${sig.id}`, { method: "PATCH", body: JSON.stringify({ name: next.trim() }) });
    pushToast("Signature renamed", "success");
    refetch();
  };

  const handleSetDefault = async (sig: TransparentAsset) => {
    await apiRequest(`/signatures/${sig.id}`, { method: "PATCH", body: JSON.stringify({ name: sig.name, is_default: true }) });
    pushToast("Default signature updated", "success");
    refetch();
  };

  const handleDelete = async (id: string) => {
    await apiRequest(`/signatures/${id}`, { method: "DELETE" });
    pushToast("Signature deleted", "info");
    refetch();
  };

  if (isLoading) return <PageSkeleton />;
  if (error) return <ErrorState message={error instanceof Error ? error.message : "Failed to load signatures"} onRetry={() => refetch()} />;

  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Signatures</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Draw, type, upload, or camera-capture signatures. Every signature undergoes automatic transparent PNG verification.
          </p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4" /> Create Signature
        </Button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No saved signatures"
          description="Create your first signature by drawing, typing, uploading an image, or scanning from paper."
          icon={<PenTool className="h-6 w-6" />}
          action={<Button onClick={() => setShowCreate(true)}>Create Signature</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((sig) => (
            <Card key={sig.id} className="p-4 space-y-3">
              <div className="h-32 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-3 overflow-hidden">
                <img src={sig.processed_url} alt={sig.name} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <button type="button" onClick={() => handleRename(sig)} className="font-semibold text-sm hover:underline truncate block cursor-pointer">
                    {sig.name}
                  </button>
                  <p className="text-xs text-[var(--text-muted)] capitalize">{sig.creation_method} · {sig.width_px}×{sig.height_px}px</p>
                </div>
                <Badge variant={sig.alpha_verified ? "success" : "warning"}>
                  {sig.alpha_verified ? "RGBA Verified" : "Needs Review"}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Button variant="outline" size="sm" onClick={() => setInspectAsset(sig)}>
                  <Sliders className="h-3.5 w-3.5" /> Inspect BG
                </Button>
                <Button variant="outline" size="sm" onClick={() => handleSetDefault(sig)}>
                  <Star className={`h-3.5 w-3.5 ${sig.is_default ? "fill-amber-400 text-amber-500" : ""}`} /> Default
                </Button>
                <a href={sig.processed_url} download={`${sig.name}.png`} className="inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] h-9 px-2.5 hover:bg-[var(--bg-subtle)]" aria-label="Download transparent PNG">
                  <Download className="h-3.5 w-3.5" />
                </a>
                <Button variant="ghost" size="sm" onClick={() => handleDelete(sig.id)} aria-label={`Delete ${sig.name}`}>
                  <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {showCreate && (
        <SignatureCreatorModal
          onClose={() => setShowCreate(false)}
          onCreated={(asset) => {
            setShowCreate(false);
            refetch();
            if (asset.processing_status === "needs_review") {
              setInspectAsset(asset);
            }
          }}
        />
      )}

      {inspectAsset && (
        <TransparencyWorkbench
          asset={inspectAsset}
          kind="signatures"
          onUpdated={(updated) => {
            setInspectAsset(updated);
            refetch();
          }}
          onClose={() => setInspectAsset(null)}
        />
      )}
    </div>
  );
}
