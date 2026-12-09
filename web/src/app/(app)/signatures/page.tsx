"use client";

import React, { useState } from "react";
import { PenTool, Plus } from "lucide-react";
import { Button, Card } from "@/components/ui/primitives";
import { SessionSignatureModal, type SessionAssetResult } from "@/components/workspace/SessionAssetModals";

export default function SignaturesPage() {
  const [showCreate, setShowCreate] = useState(false);
  const [sessionPreview, setSessionPreview] = useState<SessionAssetResult | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-xl font-bold tracking-tight">Signatures</h1>
          <span className="text-xs text-[var(--text-secondary)]">
            Session-only creation tool (not persisted across documents)
          </span>
        </div>
        <Button size="sm" onClick={() => setShowCreate(true)} title="Create new signature">
          <Plus className="h-4 w-4" /> Create new
        </Button>
      </div>

      {sessionPreview ? (
        <Card className="p-4 max-w-md space-y-2">
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            Current Session Preview (open a document in Documents to place)
          </p>
          <div className="h-28 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-2">
            <img src={sessionPreview.data_url} alt={sessionPreview.name} className="max-h-full max-w-full object-contain" />
          </div>
        </Card>
      ) : (
        <Card className="p-8 text-center space-y-3">
          <div className="h-11 w-11 rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] flex items-center justify-center mx-auto">
            <PenTool className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text-secondary)]">
            Signatures are created per editing session and never stored in a library.
          </p>
          <Button size="sm" onClick={() => setShowCreate(true)}>
            <Plus className="h-4 w-4" /> Create new
          </Button>
        </Card>
      )}

      {showCreate && (
        <SessionSignatureModal
          onSelect={(asset) => {
            setSessionPreview(asset);
            setShowCreate(false);
          }}
          onClose={() => setShowCreate(false)}
        />
      )}
    </div>
  );
}
