"use client";

import React, { useRef, useState } from "react";
import { AlertTriangle, Check, Eraser, Paintbrush, RotateCw, Sliders, X } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

export interface TransparentAsset {
  id: string;
  name: string;
  width_px: number;
  height_px: number;
  has_alpha_channel: boolean;
  alpha_verified: boolean;
  transparent_pixel_ratio: number;
  processing_status: string;
  confidence_score: number;
  processing_notes?: { warnings?: string[]; pipeline?: string };
  original_url: string;
  processed_url: string;
  thumbnail_url: string;
  creation_method?: string;
  ink_color?: string;
  stamp_shape?: string;
  category?: string;
  access_scope?: string;
  is_default?: boolean;
}

export function TransparencyWorkbench({
  asset,
  kind,
  onUpdated,
  onClose,
}: {
  asset: TransparentAsset;
  kind: "signatures" | "stamps";
  onUpdated: (updated: TransparentAsset) => void;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const [sensitivity, setSensitivity] = useState(0.5);
  const [bgColor, setBgColor] = useState("#FFFFFF");
  const [rotateDeg, setRotateDeg] = useState(0);
  const [brushMode, setBrushMode] = useState<"none" | "erase" | "restore">("none");
  const [busy, setBusy] = useState(false);

  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const handlePointer = (e: React.PointerEvent<HTMLCanvasElement>, isStart: boolean) => {
    if (brushMode === "none" || !maskCanvasRef.current) return;
    if (isStart) drawingRef.current = true;
    if (!drawingRef.current) return;
    const canvas = maskCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = brushMode === "erase" ? "rgba(220, 38, 38, 0.85)" : "rgba(22, 163, 74, 0.85)";
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fill();
  };

  const reprocess = async () => {
    setBusy(true);
    try {
      const maskB64 =
        brushMode !== "none" && maskCanvasRef.current
          ? maskCanvasRef.current.toDataURL("image/png")
          : undefined;
      const updated = await apiRequest<TransparentAsset>(`/${kind}/${asset.id}/reprocess`, {
        method: "POST",
        body: JSON.stringify({
          bg_color_hex: bgColor,
          sensitivity,
          rotate_deg: rotateDeg,
          manual_mask_b64: maskB64,
        }),
      });
      onUpdated(updated);
      if (maskCanvasRef.current) {
        maskCanvasRef.current.getContext("2d")?.clearRect(0, 0, maskCanvasRef.current.width, maskCanvasRef.current.height);
      }
      pushToast("Transparency re-processed", "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Reprocess failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const approve = async (approved: boolean) => {
    setBusy(true);
    try {
      const updated = await apiRequest<TransparentAsset>(`/${kind}/${asset.id}/approve?approved=${approved}`, {
        method: "POST",
      });
      onUpdated(updated);
      pushToast(approved ? "Transparent asset approved for document use" : "Asset marked rejected", approved ? "success" : "info");
      if (approved) onClose();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Approval failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const warnings = asset.processing_notes?.warnings || [];

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
      <Card className="w-full max-w-4xl p-5 sm:p-6 space-y-5 max-h-[95vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Sliders className="h-5 w-5 text-[#4F46E5]" /> Transparency Verification & Refinement: {asset.name}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              Side-by-side comparison. The checkerboard pattern is preview UI only — your saved RGBA PNG has genuine alpha transparency.
            </p>
          </div>
          <button type="button" aria-label="Close workbench" onClick={onClose} className="p-2 rounded-lg hover:bg-[var(--bg-subtle)]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={asset.alpha_verified ? "success" : "error"}>
            {asset.alpha_verified ? "Alpha Verified (RGBA)" : "Alpha Verification Failed"}
          </Badge>
          <Badge variant={asset.confidence_score >= 0.72 ? "indigo" : "warning"}>
            Confidence: {Math.round(asset.confidence_score * 100)}%
          </Badge>
          <Badge variant="neutral">
            Transparent pixels: {Math.round(asset.transparent_pixel_ratio * 100)}%
          </Badge>
          <Badge variant="neutral">
            {asset.width_px} × {asset.height_px}px
          </Badge>
        </div>

        {(asset.processing_status === "needs_review" || warnings.length > 0) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Low confidence or manual review recommended</p>
              <ul className="list-disc pl-4 mt-1 space-y-0.5">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Original Uploaded Image</p>
            <div className="h-56 rounded-xl border border-[var(--border-subtle)] bg-slate-100 dark:bg-slate-900 flex items-center justify-center p-4 overflow-hidden">
              <img src={`${asset.original_url}&t=${Date.now()}`} alt="Original uploaded asset" className="max-h-full max-w-full object-contain" />
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Processed Transparent PNG (Checkerboard UI)
            </p>
            <div className="relative h-56 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-4 overflow-hidden">
              <img src={`${asset.processed_url}&t=${Date.now()}`} alt="Processed transparent asset" className="max-h-full max-w-full object-contain pointer-events-none select-none" />
              {brushMode !== "none" && (
                <canvas
                  ref={maskCanvasRef}
                  width={420}
                  height={220}
                  onPointerDown={(e) => handlePointer(e, true)}
                  onPointerMove={(e) => handlePointer(e, false)}
                  onPointerUp={() => (drawingRef.current = false)}
                  onPointerLeave={() => (drawingRef.current = false)}
                  className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
                />
              )}
            </div>
          </div>
        </div>

        {/* Fallback controls */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-xl border border-[var(--border-subtle)] p-4 bg-[var(--bg-subtle)]/40">
          <div className="space-y-1">
            <label className="text-xs font-medium block">
              Removal Sensitivity ({Math.round(sensitivity * 100)}%)
            </label>
            <input
              type="range"
              min="0.1"
              max="0.9"
              step="0.05"
              value={sensitivity}
              onChange={(e) => setSensitivity(Number(e.target.value))}
              className="w-full accent-[#4F46E5]"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium block">Target Background Color</label>
            <div className="flex items-center gap-2">
              <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} className="h-9 w-12 rounded border border-[var(--border-subtle)]" />
              <span className="text-xs font-mono">{bgColor}</span>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium block">Rotate ({rotateDeg}°)</label>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min="-180"
                max="180"
                step="5"
                value={rotateDeg}
                onChange={(e) => setRotateDeg(Number(e.target.value))}
                className="w-full accent-[#4F46E5]"
              />
              <Button variant="outline" size="sm" onClick={() => setRotateDeg((r) => (r + 90) % 360)}>
                <RotateCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={brushMode === "erase" ? "danger" : "outline"}
              size="sm"
              onClick={() => setBrushMode((m) => (m === "erase" ? "none" : "erase"))}
            >
              <Eraser className="h-4 w-4" /> Manual Erase Brush
            </Button>
            <Button
              variant={brushMode === "restore" ? "primary" : "outline"}
              size="sm"
              onClick={() => setBrushMode((m) => (m === "restore" ? "none" : "restore"))}
            >
              <Paintbrush className="h-4 w-4" /> Restore Ink Brush
            </Button>
            <Button variant="secondary" size="sm" onClick={reprocess} disabled={busy}>
              Re-run Background Removal
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => approve(false)} disabled={busy}>
              Reject
            </Button>
            <Button variant="primary" size="sm" onClick={() => approve(true)} disabled={busy || !asset.alpha_verified}>
              <Check className="h-4 w-4" /> Approve Transparent Asset
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
