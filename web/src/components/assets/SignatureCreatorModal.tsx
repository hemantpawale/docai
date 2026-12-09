"use client";

import React, { useEffect, useRef, useState } from "react";
import { Camera, PenTool, Type, Upload, X, RotateCcw, Redo2, Trash2 } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Button, Card, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";
import type { TransparentAsset } from "@/components/assets/TransparencyWorkbench";

type TabMethod = "draw" | "type" | "upload" | "camera";

export function SignatureCreatorModal({
  onCreated,
  onClose,
}: {
  onCreated: (asset: TransparentAsset) => void;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<TabMethod>("draw");
  const [name, setName] = useState("My Primary Signature");
  const [inkColor, setInkColor] = useState("#0F172A");
  const [strokeWidth, setStrokeWidth] = useState(3.5);
  const [authorized, setAuthorized] = useState(false);
  const [saving, setSaving] = useState(false);

  // Draw state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Array<{ color: string; width: number; pts: Array<[number, number]> }>>([]);
  const redoStackRef = useRef<typeof strokesRef.current>([]);
  const currentStrokeRef = useRef<{ color: string; width: number; pts: Array<[number, number]> } | null>(null);

  // Type state
  const [typedText, setTypedText] = useState("Aarav Kulkarni");
  const [fontStyle, setFontStyle] = useState<"script" | "serif_italic" | "elegant" | "modern">("serif_italic");

  // Upload state
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);

  const redrawCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of strokesRef.current) {
      if (s.pts.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(s.pts[0][0], s.pts[0][1]);
      for (let i = 1; i < s.pts.length; i++) {
        ctx.lineTo(s.pts[i][0], s.pts[i][1]);
      }
      ctx.stroke();
    }
  };

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * c.width, ((e.clientY - rect.top) / rect.height) * c.height];
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    currentStrokeRef.current = { color: inkColor, width: strokeWidth, pts: [pt] };
    strokesRef.current.push(currentStrokeRef.current);
    redoStackRef.current = [];
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!currentStrokeRef.current) return;
    currentStrokeRef.current.pts.push(getPoint(e));
    redrawCanvas();
  };

  const onPointerUp = () => {
    currentStrokeRef.current = null;
  };

  const undoDraw = () => {
    const popped = strokesRef.current.pop();
    if (popped) redoStackRef.current.push(popped);
    redrawCanvas();
  };

  const redoDraw = () => {
    const item = redoStackRef.current.pop();
    if (item) strokesRef.current.push(item);
    redrawCanvas();
  };

  const clearDraw = () => {
    strokesRef.current = [];
    redoStackRef.current = [];
    redrawCanvas();
  };

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
    } catch {
      pushToast("Camera access denied or unavailable in this browser.", "error");
    }
  };

  const snapPhoto = () => {
    if (!videoRef.current) return;
    const c = document.createElement("canvas");
    c.width = videoRef.current.videoWidth || 640;
    c.height = videoRef.current.videoHeight || 480;
    c.getContext("2d")?.drawImage(videoRef.current, 0, 0, c.width, c.height);
    c.toBlob((blob) => {
      if (blob) {
        setCapturedBlob(blob);
        setCapturedPreview(URL.createObjectURL(blob));
        streamRef.current?.getTracks().forEach((t) => t.stop());
        setCameraActive(false);
      }
    }, "image/png");
  };

  const handleSave = async () => {
    if (!authorized) {
      pushToast("Please confirm you own or are authorized to use this signature.", "error");
      return;
    }
    setSaving(true);
    try {
      let created: TransparentAsset;
      if (tab === "draw") {
        if (strokesRef.current.length === 0) {
          pushToast("Draw your signature on the canvas first.", "error");
          setSaving(false);
          return;
        }
        const dataUrl = canvasRef.current!.toDataURL("image/png");
        created = await apiRequest<TransparentAsset>("/signatures/draw", {
          method: "POST",
          body: JSON.stringify({
            name,
            ink_color: inkColor,
            image_data_url: dataUrl,
            authorized_confirmed: true,
          }),
        });
      } else if (tab === "type") {
        created = await apiRequest<TransparentAsset>("/signatures/type", {
          method: "POST",
          body: JSON.stringify({
            name,
            typed_text: typedText,
            font_style: fontStyle,
            ink_color: inkColor,
            authorized_confirmed: true,
          }),
        });
      } else if (tab === "upload") {
        if (!uploadFile) {
          pushToast("Select a signature image file to upload.", "error");
          setSaving(false);
          return;
        }
        const fd = new FormData();
        fd.append("file", uploadFile);
        fd.append("name", name);
        fd.append("creation_method", "upload");
        fd.append("ink_color", inkColor);
        fd.append("authorized_confirmed", "true");
        created = await apiRequest<TransparentAsset>("/signatures/upload", { method: "POST", body: fd });
      } else {
        if (!capturedBlob) {
          pushToast("Capture a photo of your signature first.", "error");
          setSaving(false);
          return;
        }
        const fd = new FormData();
        fd.append("file", new File([capturedBlob], "camera-signature.png", { type: "image/png" }));
        fd.append("name", name);
        fd.append("creation_method", "camera");
        fd.append("ink_color", inkColor);
        fd.append("authorized_confirmed", "true");
        created = await apiRequest<TransparentAsset>("/signatures/upload", { method: "POST", body: fd });
      }
      pushToast("Signature saved with verified transparency", "success");
      onCreated(created);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to save signature", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
      <Card className="w-full max-w-2xl p-5 sm:p-6 space-y-5 max-h-[95vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Create Authorized Signature</h2>
          <button type="button" aria-label="Close modal" onClick={onClose} className="p-2 rounded-lg hover:bg-[var(--bg-subtle)]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(
            [
              ["draw", "Draw", PenTool],
              ["type", "Type", Type],
              ["upload", "Upload", Upload],
              ["camera", "Camera", Camera],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`h-10 rounded-lg border text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                tab === id
                  ? "border-[#4F46E5] bg-[var(--accent-soft)] text-[var(--accent-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>

        <Input label="Signature name" value={name} onChange={(e) => setName(e.target.value)} />

        {(tab === "draw" || tab === "type") && (
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">Ink:</span>
              {[
                { label: "Black", hex: "#0F172A" },
                { label: "Blue", hex: "#1D4ED8" },
              ].map((ink) => (
                <button
                  key={ink.hex}
                  type="button"
                  onClick={() => setInkColor(ink.hex)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                    inkColor === ink.hex ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]"
                  }`}
                >
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: ink.hex }} />
                  {ink.label}
                </button>
              ))}
            </div>
            {tab === "draw" && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium">Stroke:</span>
                <input
                  type="range"
                  min="1.5"
                  max="8"
                  step="0.5"
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  className="accent-[#4F46E5]"
                />
              </div>
            )}
          </div>
        )}

        {tab === "draw" && (
          <div className="space-y-2">
            <div className="rounded-xl border border-[var(--border-subtle)] transparency-checkerboard overflow-hidden">
              <canvas
                ref={canvasRef}
                width={640}
                height={220}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                className="w-full h-44 sm:h-52 touch-none cursor-crosshair block"
              />
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={undoDraw}>
                <RotateCcw className="h-3.5 w-3.5" /> Undo
              </Button>
              <Button variant="outline" size="sm" onClick={redoDraw}>
                <Redo2 className="h-3.5 w-3.5" /> Redo
              </Button>
              <Button variant="outline" size="sm" onClick={clearDraw}>
                <Trash2 className="h-3.5 w-3.5" /> Clear
              </Button>
            </div>
          </div>
        )}

        {tab === "type" && (
          <div className="space-y-3">
            <Input label="Type your signature text" value={typedText} onChange={(e) => setTypedText(e.target.value)} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  ["serif_italic", "Classic Serif Italic", "font-serif italic"],
                  ["script", "Executive Script", "font-serif italic tracking-wide"],
                  ["elegant", "Formal Signature", "font-sans italic"],
                  ["modern", "Clean Modern", "font-sans font-semibold italic"],
                ] as const
              ).map(([id, label, cls]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFontStyle(id)}
                  className={`p-3 rounded-xl border text-left cursor-pointer transparency-checkerboard ${
                    fontStyle === id ? "border-[#4F46E5] ring-2 ring-[#4F46E5]/30" : "border-[var(--border-subtle)]"
                  }`}
                >
                  <span className="text-[11px] text-[var(--text-muted)] block mb-1">{label}</span>
                  <span className={`text-2xl ${cls}`} style={{ color: inkColor }}>
                    {typedText || "Signature"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === "upload" && (
          <div className="space-y-2">
            <label className="block rounded-xl border-2 border-dashed border-[var(--border-subtle)] p-6 text-center cursor-pointer hover:border-[#4F46E5]">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              />
              <Upload className="h-7 w-7 mx-auto text-[#4F46E5] mb-2" />
              <p className="text-sm font-medium">{uploadFile ? uploadFile.name : "Choose PNG, JPG, JPEG, or WEBP signature image"}</p>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Background is automatically removed and alpha transparency verified.
              </p>
            </label>
          </div>
        )}

        {tab === "camera" && (
          <div className="space-y-3">
            {!cameraActive && !capturedPreview && (
              <Button variant="outline" onClick={startCamera}>
                <Camera className="h-4 w-4" /> Open Camera to Capture Paper Signature
              </Button>
            )}
            {cameraActive && (
              <div className="space-y-2">
                <video ref={videoRef} autoPlay playsInline className="w-full rounded-xl border border-[var(--border-subtle)] max-h-60 bg-black" />
                <Button onClick={snapPhoto}>Capture Paper Signature</Button>
              </div>
            )}
            {capturedPreview && (
              <div className="space-y-2">
                <img src={capturedPreview} alt="Captured paper signature" className="max-h-48 rounded-xl border border-[var(--border-subtle)] mx-auto" />
                <Button variant="outline" size="sm" onClick={() => { setCapturedPreview(null); setCapturedBlob(null); startCamera(); }}>
                  Retake
                </Button>
              </div>
            )}
          </div>
        )}

        <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none pt-1">
          <input
            type="checkbox"
            checked={authorized}
            onChange={(e) => setAuthorized(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded accent-[#4F46E5]"
          />
          <span>
            I confirm that I own or am legally authorized to create and use this signature on documents. DocSeal AI will never imitate another person’s signature.
          </span>
        </label>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving || !authorized}>
            {saving ? "Processing Transparency..." : "Save Verified Signature"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
