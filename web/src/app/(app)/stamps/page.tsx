"use client";

import React, { useState } from "react";
import { Plus, Stamp } from "lucide-react";
import { Button, Card } from "@/components/ui/primitives";
import {
  PRESET_STAMPS,
  renderStampToTransparentPng,
  SessionStampModal,
  type SessionAssetResult,
} from "@/components/workspace/SessionAssetModals";

export default function StampsPage() {
  const [showCreate, setShowCreate] = useState(false);
  const [sessionPreview, setSessionPreview] = useState<SessionAssetResult | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-xl font-bold tracking-tight">Stamps</h1>
          <span className="text-xs text-[var(--text-secondary)]">
            Preset stamps + session-only custom stamp creator
          </span>
        </div>
        <Button size="sm" onClick={() => setShowCreate(true)} title="Create new stamp">
          <Plus className="h-4 w-4" /> Create new
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {PRESET_STAMPS.map((p) => {
          const rendered = renderStampToTransparentPng(p.label, p.shape, p.color);
          return (
            <Card key={p.id} className="p-3 space-y-2 text-center">
              <div className="h-20 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-2">
                <img src={rendered.data_url} alt={p.label} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="flex items-center justify-center gap-1.5 text-xs font-semibold">
                <Stamp className="h-3.5 w-3.5 text-[#4F46E5]" />
                <span>{p.label}</span>
              </div>
            </Card>
          );
        })}
      </div>

      {sessionPreview && (
        <Card className="p-4 max-w-md space-y-2">
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            Session Custom Stamp Preview (open a document in Documents to place)
          </p>
          <div className="h-24 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-2">
            <img src={sessionPreview.data_url} alt={sessionPreview.name} className="max-h-full max-w-full object-contain" />
          </div>
        </Card>
      )}

      {showCreate && (
        <SessionStampModal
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
