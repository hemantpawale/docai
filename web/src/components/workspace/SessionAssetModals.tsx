"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Eraser, Loader2, PenTool, Stamp, Type, UploadCloud, X } from "lucide-react";
import { uploadWithProgress } from "@/lib/api";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

export interface SessionAssetResult {
  kind: "signature" | "stamp";
  name: string;
  data_url: string;
  width_px: number;
  height_px: number;
}

export const PRESET_STAMPS = [
  { id: "approved", label: "APPROVED", shape: "rectangle" as const, color: "#16A34A" },
  { id: "received", label: "RECEIVED", shape: "rectangle" as const, color: "#2563EB" },
  { id: "paid", label: "PAID", shape: "round" as const, color: "#16A34A" },
  { id: "confidential", label: "CONFIDENTIAL", shape: "rectangle" as const, color: "#DC2626" },
  { id: "draft", label: "DRAFT", shape: "oval" as const, color: "#64748B" },
];

export function renderStampToTransparentPng(
  label: string,
  shape: "round" | "rectangle" | "oval",
  color: string
): { data_url: string; width_px: number; height_px: number } {
  const w = shape === "round" ? 320 : 380;
  const h = shape === "round" ? 320 : 180;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 8;

  if (shape === "round") {
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 28, 0, Math.PI * 2);
    ctx.stroke();
  } else if (shape === "oval") {
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w / 2 - 14, h / 2 - 14, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w / 2 - 26, h / 2 - 26, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, w - 48, h - 48);
  }

  const text = (label.trim() || "APPROVED").toUpperCase().slice(0, 18);
  const fontSize = text.length > 10 ? 34 : 44;
  ctx.font = `800 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2);

  return { data_url: canvas.toDataURL("image/png"), width_px: w, height_px: h };
}

function useTransparentUpload(
  kind: "signature" | "stamp",
  onSuccess: (asset: SessionAssetResult) => void
) {
  const { pushToast } = useToast();
  const [uploading, setUploading] = useState(false);
  const [fileName, setFileName] = useState("");
  const [stage, setStage] = useState<"uploading" | "processing">("uploading");
  const [progress, setProgress] = useState(0);

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setFileName(file.name);
    setStage("uploading");
    setProgress(12);

    const pulseTimer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev < 55) return prev;
        return prev < 92 ? prev + 3 : prev;
      });
    }, 350);

    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await uploadWithProgress<{ width_px: number; height_px: number; data_url: string }>(
        "/signatures/transparent-preview",
        fd,
        (pct) => {
          if (pct >= 100) {
            setStage("processing");
            setProgress((prev) => Math.max(prev, 65));
          } else {
            setStage("uploading");
            setProgress(Math.max(12, Math.round(pct * 0.55)));
          }
        }
      );
      setProgress(100);
      onSuccess({
        kind,
        name: file.name.replace(/\.[^/.]+$/, "") || (kind === "signature" ? "Signature" : "Stamp"),
        data_url: res.data_url,
        width_px: res.width_px,
        height_px: res.height_px,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not process image", "error");
    } finally {
      window.clearInterval(pulseTimer);
      setUploading(false);
      setProgress(0);
    }
  };

  return { uploading, fileName, stage, progress, handleUpload };
}

function ImageUploadProgressBox({
  uploading,
  fileName,
  stage,
  progress,
  idleTitle,
  idleSubtitle,
  onFileSelect,
}: {
  uploading: boolean;
  fileName: string;
  stage: "uploading" | "processing";
  progress: number;
  idleTitle: string;
  idleSubtitle: string;
  onFileSelect: (file: File | undefined) => void;
}) {
  if (uploading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-xl border-2 border-[#4F46E5]/50 bg-[#4F46E5]/5 p-5 flex flex-col items-center gap-3 text-center cursor-wait"
      >
        <div className="h-11 w-11 rounded-full bg-[#4F46E5]/15 flex items-center justify-center text-[#4F46E5]">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
        <div className="space-y-0.5 max-w-full">
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            {stage === "uploading" ? "Uploading image..." : "Removing background & extracting ink..."}
          </p>
          <p className="text-xs text-[var(--text-muted)] truncate max-w-[280px] mx-auto">
            {fileName} · {progress}%
          </p>
        </div>
        <div className="w-full max-w-xs h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
          <div
            className="h-full bg-[#4F46E5] rounded-full transition-all duration-300"
            style={{ width: `${Math.max(10, progress)}%` }}
          />
        </div>
        <div className="flex items-center gap-2 text-[11px] font-medium">
          <span className={stage === "uploading" ? "text-[#4F46E5] font-semibold" : "text-[#16A34A]"}>
            1. Upload
          </span>
          <span className="text-[var(--text-muted)]">→</span>
          <span className={stage === "processing" ? "text-[#4F46E5] font-semibold animate-pulse" : "text-[var(--text-muted)]"}>
            2. Remove BG
          </span>
          <span className="text-[var(--text-muted)]">→</span>
          <span className="text-[var(--text-muted)]">3. Transparent PNG</span>
        </div>
      </div>
    );
  }

  return (
    <label className="rounded-xl border-2 border-dashed border-[var(--border-subtle)] hover:border-[#4F46E5] p-6 text-center flex flex-col items-center gap-2 cursor-pointer transition-colors">
      <UploadCloud className="h-7 w-7 text-[#4F46E5]" />
      <span className="text-sm font-semibold">{idleTitle}</span>
      <span className="text-xs text-[var(--text-muted)]">{idleSubtitle}</span>
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          onFileSelect(f);
        }}
      />
    </label>
  );
}

function SwipeableSheetContainer({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) {
  const startYRef = useRef<number | null>(null);
  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end md:items-center justify-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        onTouchStart={(e) => {
          startYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          if (startYRef.current !== null) {
            const endY = e.changedTouches[0]?.clientY ?? startYRef.current;
            if (endY - startYRef.current > 64) {
              onClose();
            }
          }
          startYRef.current = null;
        }}
        className="w-full max-h-[90dvh] md:h-auto md:max-w-lg rounded-t-2xl md:rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3.5 overflow-y-auto"
      >
        <div className="md:hidden w-10 h-1 rounded-full bg-[var(--border-subtle)] mx-auto shrink-0" />
        {children}
      </div>
    </div>
  );
}

export function SessionSignatureModal({
  onSelect,
  onClose,
  usedInDocument = [],
  title = "Add Signature (Session Only)",
}: {
  onSelect?: (asset: SessionAssetResult) => void;
  onClose: () => void;
  usedInDocument?: SessionAssetResult[];
  title?: string;
}) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<"draw" | "type" | "upload">("draw");
  const [inkColor, setInkColor] = useState("#0F172A");
  const [typedText, setTypedText] = useState("");
  const [fontStyle, setFontStyle] = useState<"serif_italic" | "script" | "modern">("serif_italic");
  const sigUpload = useTransparentUpload("signature", (asset) => {
    if (onSelect) onSelect(asset);
    else {
      pushToast("Transparent signature ready (session-only)", "success");
      onClose();
    }
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }
  }, [tab]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const finishDraw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const data_url = c.toDataURL("image/png");
    const res: SessionAssetResult = {
      kind: "signature",
      name: "Signature",
      data_url,
      width_px: c.width,
      height_px: c.height,
    };
    if (onSelect) onSelect(res);
    else {
      pushToast("Signature created (session-only preview)", "success");
      onClose();
    }
  };

  const finishTyped = () => {
    const txt = typedText.trim();
    if (!txt) return;
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 160;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = inkColor;
    const fontMap = {
      serif_italic: "italic 58px Georgia, 'Times New Roman', serif",
      script: "italic 60px 'Brush Script MT', cursive, serif",
      modern: "600 46px Inter, system-ui, sans-serif",
    };
    ctx.font = fontMap[fontStyle];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(txt, canvas.width / 2, canvas.height / 2);
    const res: SessionAssetResult = {
      kind: "signature",
      name: txt,
      data_url: canvas.toDataURL("image/png"),
      width_px: canvas.width,
      height_px: canvas.height,
    };
    if (onSelect) onSelect(res);
    else {
      pushToast("Signature created (session-only preview)", "success");
      onClose();
    }
  };

  const handleUpload = sigUpload.handleUpload;

  return (
    <SwipeableSheetContainer onClose={onClose}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <PenTool className="h-4 w-4 text-[#4F46E5]" />
          <h2 className="text-base font-bold">{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close signature modal"
          className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {usedInDocument.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Used in this document
          </p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {usedInDocument.map((item, idx) => (
              <button
                key={`${item.name}-${idx}`}
                type="button"
                onClick={() => (onSelect ? onSelect(item) : onClose())}
                className="shrink-0 w-24 rounded-xl border border-[var(--border-subtle)] hover:border-[#4F46E5] p-1.5 flex flex-col items-center gap-1 cursor-pointer"
              >
                <div className="h-10 w-full transparency-checkerboard rounded flex items-center justify-center p-1">
                  <img src={item.data_url} alt={item.name} className="max-h-full max-w-full object-contain" />
                </div>
                <span className="text-[10px] font-medium truncate w-full text-center">{item.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

        <div className="grid grid-cols-3 gap-1.5 bg-[var(--bg-subtle)] p-1 rounded-xl text-xs font-semibold">
          {[
            ["draw", "Draw", PenTool],
            ["type", "Type", Type],
            ["upload", "Upload image", UploadCloud],
          ].map(([id, lbl, Icon]) => {
            const Ic = Icon as typeof PenTool;
            return (
              <button
                key={id as string}
                type="button"
                onClick={() => setTab(id as "draw" | "type" | "upload")}
                className={`py-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
                  tab === id ? "bg-[var(--bg-surface)] text-[#4F46E5] shadow-xs" : "text-[var(--text-secondary)]"
                }`}
              >
                <Ic className="h-3.5 w-3.5" />
                <span>{lbl as string}</span>
              </button>
            );
          })}
        </div>

        {tab === "draw" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">Ink:</span>
                {["#0F172A", "#1D4ED8"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Ink ${c}`}
                    onClick={() => setInkColor(c)}
                    className={`h-6 w-6 rounded-full border-2 cursor-pointer ${
                      inkColor === c ? "border-[#4F46E5] scale-110" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const c = canvasRef.current;
                  c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
                }}
              >
                <Eraser className="h-3.5 w-3.5" /> Clear
              </Button>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] transparency-checkerboard overflow-hidden">
              <canvas
                ref={canvasRef}
                width={520}
                height={180}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drawingRef.current = true;
                  const pt = getPoint(e);
                  const ctx = e.currentTarget.getContext("2d");
                  if (ctx) {
                    ctx.strokeStyle = inkColor;
                    ctx.lineWidth = 3.5;
                    ctx.beginPath();
                    ctx.moveTo(pt.x, pt.y);
                  }
                }}
                onPointerMove={(e) => {
                  if (!drawingRef.current) return;
                  const pt = getPoint(e);
                  const ctx = e.currentTarget.getContext("2d");
                  if (ctx) {
                    ctx.lineTo(pt.x, pt.y);
                    ctx.stroke();
                  }
                }}
                onPointerUp={() => {
                  drawingRef.current = false;
                }}
                className="w-full h-44 touch-none cursor-crosshair block"
              />
            </div>
            <Button className="w-full" onClick={finishDraw}>
              <Check className="h-4 w-4" /> Use Signature
            </Button>
          </div>
        )}

        {tab === "type" && (
          <div className="space-y-3">
            <Input
              label="Type your signature"
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder="e.g. Hemant Pawale"
            />
            <div className="flex items-center justify-between gap-2 text-xs">
              <select
                value={fontStyle}
                onChange={(e) => setFontStyle(e.target.value as "serif_italic" | "script" | "modern")}
                aria-label="Signature font style"
                className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5"
              >
                <option value="serif_italic">Serif Italic</option>
                <option value="script">Handwriting Script</option>
                <option value="modern">Modern Bold</option>
              </select>
              <div className="flex items-center gap-2">
                {["#0F172A", "#1D4ED8"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setInkColor(c)}
                    className={`h-6 w-6 rounded-full border-2 cursor-pointer ${
                      inkColor === c ? "border-[#4F46E5] scale-110" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <div className="h-24 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center px-4">
              <span
                style={{
                  color: inkColor,
                  fontFamily:
                    fontStyle === "serif_italic"
                      ? "Georgia, serif"
                      : fontStyle === "script"
                      ? "cursive"
                      : "Inter, sans-serif",
                  fontStyle: fontStyle === "modern" ? "normal" : "italic",
                  fontSize: "2rem",
                }}
              >
                {typedText || "Signature preview"}
              </span>
            </div>
            <Button className="w-full" disabled={!typedText.trim()} onClick={finishTyped}>
              <Check className="h-4 w-4" /> Use Signature
            </Button>
          </div>
        )}

        {tab === "upload" && (
          <div className="space-y-3">
            <ImageUploadProgressBox
              uploading={sigUpload.uploading}
              fileName={sigUpload.fileName}
              stage={sigUpload.stage}
              progress={sigUpload.progress}
              idleTitle="Upload PNG, JPG, or WEBP"
              idleSubtitle="Background stripped automatically into transparent PNG (not saved to library)"
              onFileSelect={handleUpload}
            />
          </div>
        )}
    </SwipeableSheetContainer>
  );
}

export function SessionStampModal({
  onSelect,
  onClose,
  usedInDocument = [],
  title = "Choose Stamp (Session Only)",
}: {
  onSelect?: (asset: SessionAssetResult) => void;
  onClose: () => void;
  usedInDocument?: SessionAssetResult[];
  title?: string;
}) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<"presets" | "custom" | "upload">("presets");
  const [customText, setCustomText] = useState("APPROVED");
  const [customShape, setCustomShape] = useState<"round" | "rectangle" | "oval">("rectangle");
  const [customColor, setCustomColor] = useState("#16A34A");
  const stampUpload = useTransparentUpload("stamp", (asset) => {
    if (onSelect) onSelect(asset);
    else {
      pushToast("Transparent stamp ready (session-only)", "success");
      onClose();
    }
  });

  const pickPreset = (p: (typeof PRESET_STAMPS)[number]) => {
    const rendered = renderStampToTransparentPng(p.label, p.shape, p.color);
    const asset: SessionAssetResult = {
      kind: "stamp",
      name: p.label,
      ...rendered,
    };
    if (onSelect) onSelect(asset);
    else {
      pushToast(`Preset "${p.label}" ready in workspace`, "info");
      onClose();
    }
  };

  const finishCustom = () => {
    const rendered = renderStampToTransparentPng(customText, customShape, customColor);
    const asset: SessionAssetResult = {
      kind: "stamp",
      name: customText.trim() || "Custom Stamp",
      ...rendered,
    };
    if (onSelect) onSelect(asset);
    else {
      pushToast("Custom stamp created (session-only)", "success");
      onClose();
    }
  };

  const handleUpload = stampUpload.handleUpload;

  const customPreview = renderStampToTransparentPng(customText, customShape, customColor);

  return (
    <SwipeableSheetContainer onClose={onClose}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Stamp className="h-4 w-4 text-[#4F46E5]" />
          <h2 className="text-base font-bold">{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close stamp modal"
          className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1.5 bg-[var(--bg-subtle)] p-1 rounded-xl text-xs font-semibold">
        {[
          ["presets", "Presets", Stamp],
          ["custom", "Create new", Type],
          ["upload", "Upload image", UploadCloud],
        ].map(([id, lbl, Icon]) => {
          const Ic = Icon as typeof Stamp;
          return (
            <button
              key={id as string}
              type="button"
              onClick={() => setTab(id as "presets" | "custom" | "upload")}
              className={`min-h-[40px] py-1.5 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
                tab === id ? "bg-[var(--bg-surface)] text-[#4F46E5] shadow-xs" : "text-[var(--text-secondary)]"
              }`}
            >
              <Ic className="h-3.5 w-3.5" />
              <span>{lbl as string}</span>
            </button>
          );
        })}
      </div>

      {tab === "presets" && (
        <div className="space-y-3">
          {usedInDocument.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Used in this document
              </p>
              <div className="grid grid-cols-3 gap-2">
                {usedInDocument.map((item, idx) => (
                  <button
                    key={`${item.name}-${idx}`}
                    type="button"
                    onClick={() => (onSelect ? onSelect(item) : onClose())}
                    className="rounded-xl border border-[#4F46E5]/40 bg-[#4F46E5]/5 hover:border-[#4F46E5] p-2 flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <div className="h-12 w-full transparency-checkerboard rounded-lg flex items-center justify-center p-1">
                      <img src={item.data_url} alt={item.name} className="max-h-full max-w-full object-contain" />
                    </div>
                    <span className="text-[11px] font-semibold truncate w-full text-center">{item.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Presets
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {PRESET_STAMPS.map((p) => {
                const preview = renderStampToTransparentPng(p.label, p.shape, p.color);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => pickPreset(p)}
                    className="rounded-xl border border-[var(--border-subtle)] hover:border-[#4F46E5] p-2.5 flex flex-col items-center gap-1.5 cursor-pointer"
                  >
                    <div className="h-16 w-full transparency-checkerboard rounded-lg flex items-center justify-center p-1">
                      <img src={preview.data_url} alt={p.label} className="max-h-full max-w-full object-contain" />
                    </div>
                    <span className="text-xs font-semibold">{p.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

        {tab === "custom" && (
          <div className="space-y-3">
            <Input
              label="Stamp text"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="APPROVED"
            />
            <div className="flex items-center justify-between gap-2 text-xs">
              <select
                value={customShape}
                onChange={(e) => setCustomShape(e.target.value as "round" | "rectangle" | "oval")}
                aria-label="Stamp shape"
                className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5"
              >
                <option value="rectangle">Rectangle</option>
                <option value="round">Round Seal</option>
                <option value="oval">Oval</option>
              </select>
              <div className="flex items-center gap-2">
                {["#16A34A", "#2563EB", "#DC2626", "#0F172A"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCustomColor(c)}
                    className={`h-6 w-6 rounded-full border-2 cursor-pointer ${
                      customColor === c ? "border-[#4F46E5] scale-110" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <div className="h-28 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-2">
              <img src={customPreview.data_url} alt="Custom stamp preview" className="max-h-full max-w-full object-contain" />
            </div>
            <Button className="w-full" disabled={!customText.trim()} onClick={finishCustom}>
              <Check className="h-4 w-4" /> Use Stamp
            </Button>
          </div>
        )}

        {tab === "upload" && (
          <div className="space-y-3">
            <ImageUploadProgressBox
              uploading={stampUpload.uploading}
              fileName={stampUpload.fileName}
              stage={stampUpload.stage}
              progress={stampUpload.progress}
              idleTitle="Upload Stamp PNG, JPG, or WEBP"
              idleSubtitle="Background stripped automatically into transparent PNG (session-only)"
              onFileSelect={handleUpload}
            />
          </div>
        )}
    </SwipeableSheetContainer>
  );
}
