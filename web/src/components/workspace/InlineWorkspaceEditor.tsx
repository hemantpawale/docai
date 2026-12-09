"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Calendar,
  CaseSensitive,
  Check,
  Copy,
  Download,
  Layers,
  Maximize2,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Printer,
  Redo2,
  RotateCw,
  Save,
  Stamp,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { apiRequest, toSameOriginAssetUrl } from "@/lib/api";
import { clampNorm, normToPixelBox, type EditorElement } from "@/lib/coordinates";
import { useEditorStore } from "@/stores/editor-store";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";
import {
  SessionSignatureModal,
  SessionStampModal,
  type SessionAssetResult,
} from "@/components/workspace/SessionAssetModals";

interface PageMeta {
  page_index: number;
  width_pt: number;
  height_pt: number;
  rotation: number;
  thumbnail_url?: string | null;
}

interface DocumentDetail {
  id: string;
  title: string;
  status: string;
  page_count: number;
  optimistic_version: number;
  has_digital_signature: boolean;
  digital_signature_info?: { warning?: string } | null;
  pdf_url: string;
  pages: PageMeta[];
  elements: EditorElement[];
}

function PdfPageCanvas({
  pdfDoc,
  pageIndex,
  widthPx,
  heightPx,
  fallbackImageUrl,
}: {
  pdfDoc: any | null;
  pageIndex: number;
  widthPx: number;
  heightPx: number;
  fallbackImageUrl: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function draw() {
      if (!pdfDoc || !canvasRef.current) return;
      try {
        const page = await pdfDoc.getPage(pageIndex + 1);
        if (cancelled) return;
        const viewport1 = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scale = (widthPx / Math.max(1, viewport1.width)) * dpr;
        const vp = page.getViewport({ scale });
        const canvas = canvasRef.current;
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        if (!cancelled) setRendered(true);
      } catch {
        if (!cancelled) setRendered(false);
      }
    }
    draw();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageIndex, widthPx, heightPx]);

  return (
    <div className="relative w-full h-full bg-white overflow-hidden">
      <canvas ref={canvasRef} style={{ width: widthPx, height: heightPx }} className="block w-full h-full" />
      {!rendered && fallbackImageUrl && (
        <img
          src={fallbackImageUrl}
          alt={`Page ${pageIndex + 1}`}
          className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
          draggable={false}
        />
      )}
    </div>
  );
}

export function InlineWorkspaceEditor({
  documentId,
  onClose,
  onDocumentChanged,
}: {
  documentId: string;
  onClose: () => void;
  onDocumentChanged?: () => void;
}) {
  const { pushToast } = useToast();
  const store = useEditorStore();

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [pdfJsDoc, setPdfJsDoc] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Session-only signature and stamp (never saved to library)
  const [sessionSignature, setSessionSignature] = useState<SessionAssetResult | null>(null);
  const [sessionStamp, setSessionStamp] = useState<SessionAssetResult | null>(null);
  const [showSigModal, setShowSigModal] = useState(false);
  const [showStampModal, setShowStampModal] = useState(false);

  const [rightOpen, setRightOpen] = useState(true);
  const [pageRotOffset, setPageRotOffset] = useState(0);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportTitle, setExportTitle] = useState("");
  const [markSigned, setMarkSigned] = useState(false);
  const [exporting, setExporting] = useState(false);

  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);

  const loadDocument = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSessionSignature(null);
    setSessionStamp(null);
    try {
      const detail = await apiRequest<DocumentDetail>(`/documents/${documentId}`);
      setDoc(detail);
      setExportTitle(detail.title);
      store.initDocument(detail.id, detail.optimistic_version, detail.elements || []);
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const loaded = await pdfjs.getDocument({ url: toSameOriginAssetUrl(detail.pdf_url) }).promise;
        setPdfJsDoc(loaded);
      } catch {
        setPdfJsDoc(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  useEffect(() => {
    loadDocument();
  }, [loadDocument]);

  const persistElements = useCallback(
    async (opts?: { finalSigned?: boolean; silent?: boolean }) => {
      const state = useEditorStore.getState();
      if (!state.documentId || state.saveStatus === "saving") return;
      store.setSaveState("saving");
      try {
        const res = await apiRequest<{ optimistic_version: number; saved_at: string }>(
          `/documents/${state.documentId}/elements`,
          {
            method: "PUT",
            body: JSON.stringify({
              expected_optimistic_version: state.optimisticVersion,
              mark_signed: opts?.finalSigned,
              elements: state.elements,
            }),
          }
        );
        store.setSaveState("saved", res.optimistic_version, res.saved_at);
        if (!opts?.silent) {
          pushToast(opts?.finalSigned ? "Document saved as Signed" : "Draft saved", "success");
        }
        onDocumentChanged?.();
      } catch (err) {
        store.setSaveState("error");
        if (!opts?.silent) {
          pushToast(err instanceof Error ? err.message : "Save failed", "error");
        }
      }
    },
    [onDocumentChanged, pushToast, store]
  );

  // Auto-save drafts every 30 seconds when dirty
  useEffect(() => {
    const timer = setInterval(() => {
      const s = useEditorStore.getState();
      if (s.saveStatus === "dirty") {
        persistElements({ silent: true });
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [persistElements]);

  // Keyboard shortcuts: Delete, Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+S, Arrow keys to nudge
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        store.redo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        persistElements();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (store.selectedIds.length > 0) {
          e.preventDefault();
          store.deleteSelected();
        }
      } else if (
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) &&
        store.selectedIds.length === 1
      ) {
        const el = store.elements.find((x) => x.id === store.selectedIds[0]);
        if (!el || el.locked) return;
        e.preventDefault();
        const step = e.shiftKey ? 0.02 : 0.005;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        store.updateElement(
          el.id,
          {
            x_norm: clampNorm(el.x_norm + dx, 0, 1 - el.width_norm),
            y_norm: clampNorm(el.y_norm + dy, 0, 1 - el.height_norm),
          },
          true
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [persistElements, store]);

  const placeSessionAsset = (asset: SessionAssetResult, pageIdx = store.currentPage) => {
    if (!doc) return;
    if (asset.kind === "signature") setSessionSignature(asset);
    else setSessionStamp(asset);

    const pMeta = doc.pages[pageIdx] || doc.pages[0];
    const ratio = asset.height_px / Math.max(1, asset.width_px);
    const wNorm = asset.kind === "stamp" ? 0.17 : 0.24;
    const hNorm = clampNorm((wNorm * pMeta.width_pt * ratio) / Math.max(1, pMeta.height_pt), 0.04, 0.42);
    const maxOrder = store.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);

    store.addElement({
      id: crypto.randomUUID(),
      document_id: doc.id,
      page_index: pageIdx,
      asset_id: null,
      asset_kind: asset.kind,
      element_type: asset.kind,
      x_norm: 0.35,
      y_norm: 0.65,
      width_norm: wNorm,
      height_norm: hNorm,
      rotation_deg: 0,
      opacity: 1,
      layer_order: maxOrder + 1,
      locked: false,
      maintain_aspect_ratio: true,
      payload: { name: asset.name, image_data_url: asset.data_url },
    });
  };

  const placeTextLayer = (kind: "text" | "date" | "initials", pageIdx = store.currentPage) => {
    if (!doc) return;
    const maxOrder = store.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
    const defaults = {
      text: { w: 0.24, h: 0.05, text: "Click to edit text" },
      date: { w: 0.16, h: 0.045, text: new Date().toLocaleDateString("en-IN") },
      initials: { w: 0.11, h: 0.05, text: "HP" },
    }[kind];
    store.addElement({
      id: crypto.randomUUID(),
      document_id: doc.id,
      page_index: pageIdx,
      asset_id: null,
      asset_kind: null,
      element_type: kind,
      x_norm: 0.3,
      y_norm: 0.35,
      width_norm: defaults.w,
      height_norm: defaults.h,
      rotation_deg: 0,
      opacity: 1,
      layer_order: maxOrder + 1,
      locked: false,
      maintain_aspect_ratio: false,
      payload: { text: defaults.text, color: "#0F172A", font_size: 16 },
    });
  };

  const startDragMove = (e: React.PointerEvent, el: EditorElement, pageW: number, pageH: number) => {
    e.stopPropagation();
    store.selectElement(el.id, e.shiftKey);
    if (el.locked) return;
    const snapshot = store.elements;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x_norm;
    const origY = el.y_norm;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      moved = true;
      const dx = (ev.clientX - startX) / Math.max(1, pageW);
      const dy = (ev.clientY - startY) / Math.max(1, pageH);
      store.updateElement(
        el.id,
        {
          x_norm: clampNorm(origX + dx, 0, 1 - el.width_norm),
          y_norm: clampNorm(origY + dy, 0, 1 - el.height_norm),
        },
        false
      );
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (moved) store.commitHistorySnapshot(snapshot);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResize = (
    e: React.PointerEvent,
    el: EditorElement,
    corner: "nw" | "ne" | "sw" | "se",
    pageW: number,
    pageH: number
  ) => {
    e.stopPropagation();
    if (el.locked) return;
    const snapshot = store.elements;
    const startX = e.clientX;
    const startY = e.clientY;
    const ox = el.x_norm;
    const oy = el.y_norm;
    const ow = el.width_norm;
    const oh = el.height_norm;
    const aspect = (ow * pageW) / Math.max(1, oh * pageH);

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / Math.max(1, pageW);
      const dy = (ev.clientY - startY) / Math.max(1, pageH);
      let nx = ox;
      let ny = oy;
      let nw = ow;
      let nh = oh;
      if (corner.includes("e")) nw = clampNorm(ow + dx, 0.03, 1 - ox);
      if (corner.includes("s")) nh = clampNorm(oh + dy, 0.02, 1 - oy);
      if (corner.includes("w")) {
        const right = ox + ow;
        nx = clampNorm(ox + dx, 0, right - 0.03);
        nw = right - nx;
      }
      if (corner.includes("n")) {
        const bottom = oy + oh;
        ny = clampNorm(oy + dy, 0, bottom - 0.02);
        nh = bottom - ny;
      }
      if (el.maintain_aspect_ratio) {
        nh = clampNorm((nw * pageW) / Math.max(1, aspect * pageH), 0.02, 1 - ny);
      }
      store.updateElement(el.id, { x_norm: nx, y_norm: ny, width_norm: nw, height_norm: nh }, false);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      store.commitHistorySnapshot(snapshot);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleExport = async () => {
    if (!doc) return;
    setExporting(true);
    try {
      const cleanTitle = exportTitle.trim();
      if (cleanTitle && cleanTitle !== doc.title) {
        await apiRequest(`/documents/${doc.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title: cleanTitle }),
        });
        setDoc((prev) => (prev ? { ...prev, title: cleanTitle } : prev));
      }
      await persistElements({ finalSigned: markSigned, silent: true });
      const res = await apiRequest<{ download_url: string }>(`/documents/${doc.id}/export`, {
        method: "POST",
        body: JSON.stringify({ flattened: false, export_format: "pdf", acknowledge_digital_signature_warning: true }),
      });
      window.open(res.download_url, "_blank", "noopener,noreferrer");
      pushToast("Exported PDF ready", "success");
      setShowExportModal(false);
      onDocumentChanged?.();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExporting(false);
    }
  };

  if (loading || !doc) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm text-[var(--text-secondary)]">{error || "Opening workspace..."}</p>
        {error && (
          <Button size="sm" className="mt-3" onClick={onClose}>
            Back to Documents
          </Button>
        )}
      </Card>
    );
  }

  const selectedEl = store.elements.find((e) => e.id === store.selectedIds[0]) || null;
  const savedTimeLabel = store.lastSavedAt
    ? new Date(store.lastSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : null;

  const toolbarItems = [
    { icon: MousePointer2, label: "Select / Move", active: store.activeTool === "select", onClick: () => store.setActiveTool("select") },
    { icon: Type, label: "Add Text", onClick: () => placeTextLayer("text") },
    {
      icon: PenTool,
      label: "Signature",
      onClick: () => {
        if (sessionSignature) placeSessionAsset(sessionSignature);
        else setShowSigModal(true);
      },
    },
    {
      icon: Stamp,
      label: "Stamp",
      onClick: () => {
        if (sessionStamp) placeSessionAsset(sessionStamp);
        else setShowStampModal(true);
      },
    },
    { icon: Calendar, label: "Add Date", onClick: () => placeTextLayer("date") },
    { icon: CaseSensitive, label: "Initials", onClick: () => placeTextLayer("initials") },
    { icon: ZoomIn, label: "Zoom In", onClick: () => store.setZoom(Math.min(2.5, +(store.zoom + 0.15).toFixed(2))) },
    { icon: ZoomOut, label: "Zoom Out", onClick: () => store.setZoom(Math.max(0.5, +(store.zoom - 0.15).toFixed(2))) },
    { icon: Maximize2, label: "Fit Width", onClick: () => store.setZoom(1.0, "width") },
    { icon: RotateCw, label: "Rotate Page", onClick: () => setPageRotOffset((r) => (r + 90) % 360) },
    { icon: Undo2, label: "Undo (Ctrl+Z)", disabled: store.past.length === 0, onClick: () => store.undo() },
    { icon: Redo2, label: "Redo (Ctrl+Y)", disabled: store.future.length === 0, onClick: () => store.redo() },
    { icon: Save, label: "Save (Ctrl+S)", onClick: () => persistElements() },
    { icon: Download, label: "Export PDF", onClick: () => { setExportTitle(doc.title); setShowExportModal(true); } },
    { icon: Trash2, label: "Delete Selected", disabled: !selectedEl, onClick: () => store.deleteSelected() },
    { icon: X, label: "Close Workspace", onClick: onClose },
  ];

  return (
    <div className="flex flex-col h-[calc(100vh-5rem)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
      {/* Compact Workspace Status Strip */}
      <div className="h-10 px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold truncate max-w-[200px] sm:max-w-md">{doc.title}</span>
          <Badge variant={store.saveStatus === "saved" ? "success" : "warning"}>
            {store.saveStatus === "saving"
              ? "Saving..."
              : store.saveStatus === "saved"
              ? savedTimeLabel
                ? `Saved ${savedTimeLabel}`
                : "Saved"
              : "Unsaved"}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          {sessionSignature && (
            <button
              type="button"
              onClick={() => setShowSigModal(true)}
              title="New Signature"
              className="px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] hover:bg-[var(--bg-subtle)] cursor-pointer flex items-center gap-1"
            >
              <PenTool className="h-3 w-3" /> New Sign
            </button>
          )}
          {sessionStamp && (
            <button
              type="button"
              onClick={() => setShowStampModal(true)}
              title="New Stamp"
              className="px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] hover:bg-[var(--bg-subtle)] cursor-pointer flex items-center gap-1"
            >
              <Stamp className="h-3 w-3" /> New Stamp
            </button>
          )}
          <button
            type="button"
            title={rightOpen ? "Hide panel" : "Show pages & layers"}
            aria-label="Toggle right panel"
            onClick={() => setRightOpen((v) => !v)}
            className="hidden md:inline-flex h-7 w-7 rounded border border-[var(--border-subtle)] items-center justify-center hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            {rightOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Main 3-Pane Workspace */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row relative">
        {/* Desktop Left Vertical Icon Toolbar */}
        <aside className="hidden md:flex w-12 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col items-center py-2 gap-1 overflow-y-auto">
          {toolbarItems.map((it) => {
            const Icon = it.icon;
            return (
              <button
                key={it.label}
                type="button"
                title={it.label}
                aria-label={it.label}
                disabled={it.disabled}
                onClick={it.onClick}
                className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                  it.active
                    ? "bg-[#4F46E5] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </aside>

        {/* Center Document Viewer (with Pinch-to-Zoom) */}
        <div
          onClick={() => store.clearSelection()}
          onTouchStart={(e) => {
            if (e.touches.length === 2) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              pinchStartRef.current = { dist: Math.hypot(dx, dy), zoom: store.zoom };
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 2 && pinchStartRef.current) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              const ratio = Math.hypot(dx, dy) / Math.max(1, pinchStartRef.current.dist);
              store.setZoom(Math.max(0.5, Math.min(2.5, +(pinchStartRef.current.zoom * ratio).toFixed(2))));
            }
          }}
          onTouchEnd={() => {
            pinchStartRef.current = null;
          }}
          className="flex-1 min-w-0 overflow-auto bg-slate-200/70 dark:bg-slate-950 p-3 sm:p-6 pb-20 md:pb-6 flex flex-col items-center gap-5"
        >
          {doc.pages.map((p) => {
            const baseW = Math.min(760, p.width_pt * 1.12);
            const pageW = Math.round(baseW * store.zoom);
            const pageH = Math.round(pageW * (p.height_pt / Math.max(1, p.width_pt)));
            const pageEls = store.elements
              .filter((e) => e.page_index === p.page_index)
              .sort((a, b) => a.layer_order - b.layer_order);

            return (
              <div
                key={p.page_index}
                ref={(el) => {
                  pageRefs.current[p.page_index] = el;
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  store.setCurrentPage(p.page_index);
                }}
                data-testid={`pdf-page-${p.page_index}`}
                style={{ width: pageW, height: pageH, transform: pageRotOffset ? `rotate(${pageRotOffset}deg)` : undefined }}
                className="relative bg-white shadow-lg shrink-0 select-none transition-transform"
              >
                <PdfPageCanvas
                  pdfDoc={pdfJsDoc}
                  pageIndex={p.page_index}
                  widthPx={pageW}
                  heightPx={pageH}
                  fallbackImageUrl={p.thumbnail_url || ""}
                />

                {pageEls.map((el) => {
                  const box = normToPixelBox(el, pageW, pageH);
                  const isSel = store.selectedIds.includes(el.id);
                  const inlineDataUrl = el.payload?.image_data_url as string | undefined;

                  return (
                    <div
                      key={el.id}
                      data-testid={`editor-element-${el.id}`}
                      onPointerDown={(e) => startDragMove(e, el, pageW, pageH)}
                      onClick={(e) => {
                        e.stopPropagation();
                        store.selectElement(el.id, e.shiftKey);
                      }}
                      style={{
                        left: box.left,
                        top: box.top,
                        width: box.width,
                        height: box.height,
                        opacity: el.opacity,
                        transform: `rotate(${el.rotation_deg}deg)`,
                        zIndex: 10 + el.layer_order,
                      }}
                      className={`absolute cursor-move touch-none ${
                        isSel ? "ring-2 ring-[#4F46E5]" : "hover:ring-1 hover:ring-[#4F46E5]/60"
                      }`}
                    >
                      {(el.element_type === "signature" || el.element_type === "stamp") && inlineDataUrl && (
                        <img
                          src={inlineDataUrl}
                          alt={String(el.payload?.name || el.element_type)}
                          draggable={false}
                          className="w-full h-full object-contain pointer-events-none select-none"
                        />
                      )}

                      {(el.element_type === "text" || el.element_type === "date" || el.element_type === "initials") && (
                        <input
                          type="text"
                          value={String(el.payload?.text || "")}
                          onChange={(e) =>
                            store.updateElement(el.id, { payload: { ...el.payload, text: e.target.value } }, true)
                          }
                          onClick={(e) => e.stopPropagation()}
                          style={{ color: String(el.payload?.color || "#0F172A"), fontSize: `${Math.max(11, Math.round(14 * store.zoom))}px` }}
                          className="w-full h-full bg-transparent px-1 font-medium outline-none"
                        />
                      )}

                      {isSel && !el.locked && (
                        <>
                          {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                            <div
                              key={corner}
                              onPointerDown={(e) => startResize(e, el, corner, pageW, pageH)}
                              className={`absolute h-3.5 w-3.5 rounded-full bg-white border-2 border-[#4F46E5] touch-none ${
                                corner === "nw"
                                  ? "-top-1.5 -left-1.5 cursor-nwse-resize"
                                  : corner === "ne"
                                  ? "-top-1.5 -right-1.5 cursor-nesw-resize"
                                  : corner === "sw"
                                  ? "-bottom-1.5 -left-1.5 cursor-nesw-resize"
                                  : "-bottom-1.5 -right-1.5 cursor-nwse-resize"
                              }`}
                            />
                          ))}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Right Collapsible Panel: Page Thumbnails & Placed Items */}
        {rightOpen && (
          <aside className="hidden md:flex w-64 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col overflow-y-auto p-3 space-y-4">
            {/* Multi-Page Sync & Selected Properties */}
            {selectedEl && (
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5 space-y-2 text-xs">
                <div className="flex items-center justify-between font-semibold">
                  <span className="capitalize">{selectedEl.element_type}</span>
                  <button
                    type="button"
                    title="Delete layer"
                    onClick={() => store.deleteSelected()}
                    className="text-[#DC2626] hover:underline cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div>
                  <label className="text-[11px] text-[var(--text-muted)] flex justify-between">
                    <span>Rotation</span>
                    <span>{Math.round(selectedEl.rotation_deg)}°</span>
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="360"
                    value={selectedEl.rotation_deg}
                    onChange={(e) => store.updateElement(selectedEl.id, { rotation_deg: Number(e.target.value) }, true)}
                    className="w-full accent-[#4F46E5]"
                  />
                </div>
                {doc.pages.length > 1 && (
                  <Button
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      store.applyElementToAllPages(selectedEl.id, doc.pages.length);
                      pushToast(`Applied to all ${doc.pages.length} pages`, "success");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" /> Apply to All {doc.pages.length} Pages
                  </Button>
                )}
              </div>
            )}

            {/* Placed Items List */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
                <Layers className="h-3.5 w-3.5" /> Placed Items ({store.elements.length})
              </p>
              {store.elements.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No layers placed yet.</p>
              ) : (
                store.elements.map((el) => (
                  <div
                    key={el.id}
                    onClick={() => {
                      store.selectElement(el.id);
                      pageRefs.current[el.page_index]?.scrollIntoView({ behavior: "smooth" });
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs flex items-center justify-between cursor-pointer ${
                      store.selectedIds.includes(el.id) ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]"
                    }`}
                  >
                    <span className="truncate capitalize">
                      P{el.page_index + 1} · {String(el.payload?.name || el.element_type)}
                    </span>
                    <button
                      type="button"
                      title="Delete item"
                      onClick={(e) => {
                        e.stopPropagation();
                        store.selectElement(el.id);
                        store.deleteSelected();
                      }}
                      className="text-[#DC2626] p-0.5 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Page Thumbnails */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Pages ({doc.pages.length})
              </p>
              <div className="grid grid-cols-2 gap-2">
                {doc.pages.map((p) => (
                  <button
                    key={p.page_index}
                    type="button"
                    onClick={() => {
                      store.setCurrentPage(p.page_index);
                      pageRefs.current[p.page_index]?.scrollIntoView({ behavior: "smooth" });
                    }}
                    className={`rounded-lg border p-1.5 text-center cursor-pointer ${
                      store.currentPage === p.page_index ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]"
                    }`}
                  >
                    {p.thumbnail_url && (
                      <img src={p.thumbnail_url} alt={`Page ${p.page_index + 1}`} className="w-full h-16 object-contain bg-white rounded" />
                    )}
                    <span className="text-[10px] font-medium block mt-1">Page {p.page_index + 1}</span>
                  </button>
                ))}
              </div>
            </div>
          </aside>
        )}

        {/* Mobile Bottom Horizontally Scrollable Workspace Toolbar (< 768px) */}
        <div className="md:hidden fixed bottom-14 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur px-2 py-1.5 flex items-center gap-1.5 overflow-x-auto">
          {toolbarItems.map((it) => {
            const Icon = it.icon;
            return (
              <button
                key={it.label}
                type="button"
                title={it.label}
                aria-label={it.label}
                disabled={it.disabled}
                onClick={it.onClick}
                className="h-9 w-9 shrink-0 rounded-lg border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Session-Only Signature Modal */}
      {showSigModal && (
        <SessionSignatureModal
          onSelect={(asset) => {
            placeSessionAsset(asset);
            setShowSigModal(false);
          }}
          onClose={() => setShowSigModal(false)}
        />
      )}

      {/* Inline Session-Only Stamp Modal */}
      {showStampModal && (
        <SessionStampModal
          onSelect={(asset) => {
            placeSessionAsset(asset);
            setShowStampModal(false);
          }}
          onClose={() => setShowStampModal(false)}
        />
      )}

      {/* Export / Finalize Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-4">
            <h2 className="text-base font-bold">Export Document</h2>
            <div className="space-y-1">
              <label htmlFor="export-doc-name" className="block text-xs font-semibold">
                Export file name
              </label>
              <input
                id="export-doc-name"
                type="text"
                value={exportTitle}
                onChange={(e) => setExportTitle(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={markSigned}
                onChange={(e) => setMarkSigned(e.target.checked)}
                className="h-4 w-4 accent-[#4F46E5]"
              />
              <span>Mark document status as Signed</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowExportModal(false)}>
                <X className="h-3.5 w-3.5" /> Cancel
              </Button>
              <Button size="sm" disabled={exporting} onClick={handleExport}>
                <Check className="h-3.5 w-3.5" /> {exporting ? "Exporting..." : "Export PDF"}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
