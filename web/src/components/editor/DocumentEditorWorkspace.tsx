"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckSquare,
  Copy,
  Download,
  FileCheck2,
  Highlighter,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  MoveDown,
  MoveUp,
  PenLine,
  PenTool,
  Plus,
  Printer,
  Redo2,
  RotateCw,
  Save,
  Search,
  Sliders,
  Stamp,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { apiRequest, ApiError, toSameOriginAssetUrl } from "@/lib/api";
import { clampNorm, normToPixelBox, snapNormalizedPosition, type EditorElement } from "@/lib/coordinates";
import { useEditorStore } from "@/stores/editor-store";
import { useToast } from "@/components/providers";
import { Badge, Button, Card, Input } from "@/components/ui/primitives";
import type { TransparentAsset } from "@/components/assets/TransparencyWorkbench";

interface DocPageMeta {
  page_index: number;
  width_pt: number;
  height_pt: number;
  rotation: number;
  thumbnail_url?: string | null;
}

interface DocVersionMeta {
  id: string;
  version_number: number;
  flattened: boolean;
  signing_type: string;
  note: string;
  download_url: string;
  created_at: string;
}

export interface DocumentDetail {
  id: string;
  title: string;
  status: string;
  page_count: number;
  has_digital_signature: boolean;
  digital_signature_info?: { warning?: string } | null;
  optimistic_version: number;
  pdf_url: string;
  pages: DocPageMeta[];
  elements: EditorElement[];
  versions: DocVersionMeta[];
}

function PdfPageRenderer({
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
  const [renderedPdfJs, setRenderedPdfJs] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function render() {
      if (!pdfDoc || !canvasRef.current) return;
      try {
        const page = await pdfDoc.getPage(pageIndex + 1);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = widthPx / vp1.width;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: scale * dpr });
        const canvas = canvasRef.current;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport }).promise;
        if (!cancelled) setRenderedPdfJs(true);
      } catch {
        if (!cancelled) setRenderedPdfJs(false);
      }
    }
    render();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageIndex, widthPx, heightPx]);

  return (
    <>
      <canvas ref={canvasRef} style={{ width: widthPx, height: heightPx }} className="block" />
      {!renderedPdfJs && (
        <img
          src={fallbackImageUrl}
          alt={`Document page ${pageIndex + 1}`}
          style={{ width: widthPx, height: heightPx }}
          className="absolute inset-0 object-fill pointer-events-none select-none"
        />
      )}
    </>
  );
}

export function DocumentEditorWorkspace({ documentId }: { documentId: string }) {
  const { pushToast } = useToast();
  const store = useEditorStore();
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [signatures, setSignatures] = useState<TransparentAsset[]>([]);
  const [stamps, setStamps] = useState<TransparentAsset[]>([]);
  const [pdfJsDoc, setPdfJsDoc] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<"pages" | "signatures" | "stamps" | "tools">("signatures");
  const [rightTab, setRightTab] = useState<"properties" | "versions">("properties");
  const [fullscreen, setFullscreen] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatches, setSearchMatches] = useState<Array<{ page_index: number; boxes: Array<{ x_norm: number; y_norm: number; width_norm: number; height_norm: number }> }>>([]);

  const [showExportModal, setShowExportModal] = useState(false);
  const [exportDocTitle, setExportDocTitle] = useState("");
  const [flattenedExport, setFlattenedExport] = useState(false);
  const [ackDsig, setAckDsig] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<"signature" | "stamp" | null>(null);
  const [mobileSheet, setMobileSheet] = useState<null | "pages" | "signs" | "stamps" | "props" | "quick">(null);

  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const freehandPointsRef = useRef<Array<[number, number]>>([]);
  const [isDrawingFreehandPage, setIsDrawingFreehandPage] = useState<number | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [detail, sigRes, stpRes] = await Promise.all([
        apiRequest<DocumentDetail>(`/documents/${documentId}`),
        apiRequest<{ items: TransparentAsset[] }>("/signatures"),
        apiRequest<{ items: TransparentAsset[] }>("/stamps"),
      ]);
      setDoc(detail);
      setSignatures(sigRes.items);
      setStamps(stpRes.items);

      // Check local draft recovery cache in case previous session failed mid-network
      const recoveryKey = `docseal_draft_recovery_${documentId}`;
      const cached = typeof window !== "undefined" ? window.localStorage.getItem(recoveryKey) : null;
      let initialElements = detail.elements || [];
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed?.optimisticVersion === detail.optimistic_version && Array.isArray(parsed.elements) && parsed.elements.length !== initialElements.length) {
            initialElements = parsed.elements;
            pushToast("Recovered unsaved local draft from last session", "info");
          }
        } catch {
          // ignore
        }
      }
      store.initDocument(detail.id, detail.optimistic_version, initialElements);

      // Load PDF.js document
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const loadingTask = pdfjs.getDocument({ url: toSameOriginAssetUrl(detail.pdf_url) });
        const loaded = await loadingTask.promise;
        setPdfJsDoc(loaded);
      } catch {
        // Fallback page image renderer activates cleanly
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document editor");
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const assetUrlMap = useMemo(() => {
    const map = new Map<string, TransparentAsset>();
    signatures.forEach((s) => map.set(s.id, s));
    stamps.forEach((s) => map.set(s.id, s));
    return map;
  }, [signatures, stamps]);

  const persistElements = useCallback(async () => {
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
            elements: state.elements,
          }),
        }
      );
      store.setSaveState("saved", res.optimistic_version, res.saved_at);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(`docseal_draft_recovery_${state.documentId}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT") {
        store.setSaveState("conflict");
        pushToast("Version conflict detected! Reload document to sync.", "error");
      } else {
        store.setSaveState("error");
        // Emergency draft recovery backup on network loss
        if (typeof window !== "undefined") {
          window.localStorage.setItem(
            `docseal_draft_recovery_${state.documentId}`,
            JSON.stringify({ optimisticVersion: state.optimisticVersion, elements: state.elements })
          );
        }
      }
    }
  }, [pushToast, store]);

  // Debounced auto-save
  useEffect(() => {
    if (store.saveStatus !== "dirty") return;
    const timer = setTimeout(() => {
      persistElements();
    }, 1200);
    return () => clearTimeout(timer);
  }, [store.elements, store.saveStatus, persistElements]);

  // Keyboard shortcuts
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
      } else if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        store.copySelected();
      } else if (mod && e.key.toLowerCase() === "v") {
        e.preventDefault();
        store.pasteClipboard(store.currentPage);
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        store.duplicateSelected();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        store.deleteSelected();
      } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) && store.selectedIds.length > 0) {
        e.preventDefault();
        const step = e.shiftKey ? 0.02 : 0.005;
        for (const id of store.selectedIds) {
          const el = store.elements.find((x) => x.id === id);
          if (!el || el.locked) continue;
          const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
          const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
          store.updateElement(id, {
            x_norm: clampNorm(el.x_norm + dx, 0, 1 - el.width_norm),
            y_norm: clampNorm(el.y_norm + dy, 0, 1 - el.height_norm),
          });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [persistElements, store]);

  const handleInlineAssetUpload = async (kind: "signature" | "stamp", file: File | undefined) => {
    if (!file) return;
    setUploadingAsset(kind);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", file.name.replace(/\.[^/.]+$/, "") || (kind === "signature" ? "Uploaded Signature" : "Uploaded Stamp"));
      fd.append("creation_method", "upload");
      fd.append("authorized_confirmed", "true");
      if (kind === "stamp") {
        fd.append("stamp_shape", "round");
        fd.append("category", "company");
      }
      const endpoint = kind === "signature" ? "/signatures/upload" : "/stamps/upload";
      const asset = await apiRequest<TransparentAsset>(endpoint, { method: "POST", body: fd });
      if (kind === "signature") {
        setSignatures((prev) => [asset, ...prev]);
      } else {
        setStamps((prev) => [asset, ...prev]);
      }
      if (asset.alpha_verified) {
        placeAssetOnPage(asset, kind, store.currentPage);
        pushToast(`Transparent ${kind} added — drag or resize anywhere`, "success");
      } else {
        pushToast(`Uploaded ${kind} needs transparency review in ${kind === "signature" ? "Signatures" : "Stamps"}`, "info");
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `Failed to upload ${kind}`, "error");
    } finally {
      setUploadingAsset(null);
    }
  };

  const handleDeleteAsset = async (kind: "signature" | "stamp", id: string) => {
    try {
      const endpoint = kind === "signature" ? `/signatures/${id}` : `/stamps/${id}`;
      await apiRequest(endpoint, { method: "DELETE" });
      if (kind === "signature") {
        setSignatures((prev) => prev.filter((s) => s.id !== id));
      } else {
        setStamps((prev) => prev.filter((s) => s.id !== id));
      }
      pushToast(`Deleted ${kind}`, "info");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `Failed to delete ${kind}`, "error");
    }
  };

  const placeAssetOnPage = (asset: TransparentAsset, kind: "signature" | "stamp", pageIndex: number, xNorm = 0.35, yNorm = 0.65) => {
    if (!doc) return;
    const pageMeta = doc.pages[pageIndex] || doc.pages[0];
    const ratio = asset.height_px / Math.max(1, asset.width_px);
    const wNorm = kind === "stamp" ? 0.16 : 0.24;
    const hNorm = clampNorm((wNorm * pageMeta.width_pt * ratio) / Math.max(1, pageMeta.height_pt), 0.04, 0.45);
    const maxOrder = store.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
    store.addElement({
      id: crypto.randomUUID(),
      document_id: doc.id,
      page_index: pageIndex,
      asset_id: asset.id,
      asset_kind: kind,
      element_type: kind,
      x_norm: clampNorm(xNorm, 0, 1 - wNorm),
      y_norm: clampNorm(yNorm, 0, 1 - hNorm),
      width_norm: wNorm,
      height_norm: hNorm,
      rotation_deg: 0,
      opacity: 1,
      layer_order: maxOrder + 1,
      locked: false,
      maintain_aspect_ratio: true,
      payload: { name: asset.name },
    });
  };

  const placeSimpleToolElement = (tool: "text" | "date" | "initials" | "checkbox" | "highlight", pageIndex: number, xNorm: number, yNorm: number) => {
    if (!doc) return;
    const maxOrder = store.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
    const defaults: Record<typeof tool, { w: number; h: number; payload: Record<string, unknown> }> = {
      text: { w: 0.26, h: 0.05, payload: { text: "Authorized Text", color: "#0F172A", fontSizePt: 12 } },
      date: { w: 0.18, h: 0.045, payload: { text: new Date().toLocaleDateString("en-IN"), color: "#0F172A", fontSizePt: 11 } },
      initials: { w: 0.12, h: 0.05, payload: { text: "AK", color: "#1D4ED8", fontSizePt: 14 } },
      checkbox: { w: 0.04, h: 0.03, payload: { checked: true, color: "#0F172A" } },
      highlight: { w: 0.30, h: 0.04, payload: { color: "#FACC15" } },
    };
    const cfg = defaults[tool];
    store.addElement({
      id: crypto.randomUUID(),
      document_id: doc.id,
      page_index: pageIndex,
      element_type: tool,
      x_norm: clampNorm(xNorm, 0, 1 - cfg.w),
      y_norm: clampNorm(yNorm, 0, 1 - cfg.h),
      width_norm: cfg.w,
      height_norm: cfg.h,
      rotation_deg: 0,
      opacity: tool === "highlight" ? 0.55 : 1,
      layer_order: maxOrder + 1,
      locked: false,
      maintain_aspect_ratio: tool === "checkbox",
      payload: cfg.payload,
    });
  };

  const startDragMove = (e: React.PointerEvent, el: EditorElement, pageW: number, pageH: number) => {
    e.stopPropagation();
    store.selectElement(el.id, e.shiftKey);
    if (el.locked) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x_norm;
    const origY = el.y_norm;
    const snapshot = store.elements;
    const peers = store.elements.filter((p) => p.page_index === el.page_index && p.id !== el.id);

    const onMove = (ev: PointerEvent) => {
      const dxNorm = (ev.clientX - startX) / pageW;
      const dyNorm = (ev.clientY - startY) / pageH;
      const snapped = snapNormalizedPosition(origX + dxNorm, origY + dyNorm, el.width_norm, el.height_norm, peers, store.snapEnabled);
      setGuides({ x: snapped.guideX, y: snapped.guideY });
      store.updateElement(el.id, { x_norm: snapped.x_norm, y_norm: snapped.y_norm });
    };
    const onUp = () => {
      setGuides({ x: null, y: null });
      store.commitHistorySnapshot(snapshot);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startCornerResize = (e: React.PointerEvent, el: EditorElement, corner: "nw" | "ne" | "sw" | "se", pageW: number, pageH: number) => {
    e.stopPropagation();
    if (el.locked) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const { x_norm: ox, y_norm: oy, width_norm: ow, height_norm: oh, maintain_aspect_ratio } = el;
    const aspect = (ow * pageW) / Math.max(1, oh * pageH);
    const snapshot = store.elements;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / pageW;
      const dy = (ev.clientY - startY) / pageH;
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
      if (maintain_aspect_ratio && !ev.shiftKey) {
        nh = clampNorm((nw * pageW) / (aspect * pageH), 0.02, 1 - ny);
      }
      store.updateElement(el.id, { x_norm: nx, y_norm: ny, width_norm: nw, height_norm: nh });
    };
    const onUp = () => {
      store.commitHistorySnapshot(snapshot);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startRotateHandle = (e: React.PointerEvent, el: EditorElement, pageEl: HTMLDivElement) => {
    e.stopPropagation();
    if (el.locked) return;
    const rect = pageEl.getBoundingClientRect();
    const cx = rect.left + (el.x_norm + el.width_norm / 2) * rect.width;
    const cy = rect.top + (el.y_norm + el.height_norm / 2) * rect.height;
    const snapshot = store.elements;

    const onMove = (ev: PointerEvent) => {
      const deg = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
      const normalized = ((deg % 360) + 360) % 360;
      store.updateElement(el.id, { rotation_deg: Math.round(normalized) });
    };
    const onUp = () => {
      store.commitHistorySnapshot(snapshot);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const runSearch = async () => {
    if (!doc || !searchQuery.trim()) return;
    try {
      const res = await apiRequest<{ matches: typeof searchMatches }>(`/documents/${doc.id}/search?q=${encodeURIComponent(searchQuery.trim())}`);
      setSearchMatches(res.matches);
      if (res.matches.length > 0) {
        pageRefs.current[res.matches[0].page_index]?.scrollIntoView({ behavior: "smooth" });
      } else {
        pushToast("No matches found in document", "info");
      }
    } catch {
      pushToast("Search failed", "error");
    }
  };

  const handleExport = async (format: "pdf" | "png_zip") => {
    if (!doc) return;
    setExporting(true);
    try {
      const cleanTitle = exportDocTitle.trim();
      if (cleanTitle && cleanTitle !== doc.title) {
        await apiRequest(`/documents/${doc.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title: cleanTitle }),
        });
        setDoc((prev) => (prev ? { ...prev, title: cleanTitle } : prev));
      }
      await persistElements();
      const res = await apiRequest<{ download_url: string }>(`/documents/${doc.id}/export`, {
        method: "POST",
        body: JSON.stringify({
          flattened: flattenedExport,
          export_format: format,
          acknowledge_digital_signature_warning: ackDsig,
        }),
      });
      window.open(res.download_url, "_blank", "noopener,noreferrer");
      pushToast("Document exported cleanly", "success");
      setShowExportModal(false);
      loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExporting(false);
    }
  };

  const selectedEl = store.elements.find((e) => e.id === store.selectedIds[0]) || null;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)]">
        <p className="text-sm text-[var(--text-secondary)]">Opening Document Editor...</p>
      </div>
    );
  }
  if (error || !doc) {
    return (
      <div className="p-8 max-w-lg mx-auto">
        <Card className="p-6 space-y-3">
          <h1 className="text-lg font-bold">Unable to open document</h1>
          <p className="text-sm text-[var(--text-secondary)]">{error}</p>
          <Link href="/documents" className="text-sm text-[#4F46E5] underline">
            Return to My Documents
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className={`flex flex-col bg-[var(--bg-canvas)] ${fullscreen ? "fixed inset-0 z-50" : "h-screen"}`}>
      {/* Top Toolbar */}
      <header className="h-14 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 sm:px-4 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-0">
          <Link href="/documents" className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] shrink-0" aria-label="Back to documents">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="font-semibold text-sm truncate max-w-[140px] sm:max-w-[220px]">{doc.title}</span>
          <Badge
            variant={
              store.saveStatus === "saved"
                ? "success"
                : store.saveStatus === "conflict" || store.saveStatus === "error"
                ? "error"
                : "indigo"
            }
          >
            {store.saveStatus === "saved"
              ? "Saved"
              : store.saveStatus === "saving"
              ? "Saving..."
              : store.saveStatus === "conflict"
              ? "Conflict"
              : "Unsaved"}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button variant="outline" size="sm" onClick={() => store.undo()} disabled={store.past.length === 0} title="Undo (Ctrl+Z)">
            <Undo2 className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => store.redo()} disabled={store.future.length === 0} title="Redo (Ctrl+Y)">
            <Redo2 className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => store.setZoom(store.zoom - 0.15)} aria-label="Zoom out">
            <ZoomOut className="h-4 w-4" />
          </Button>
          <span className="text-xs font-mono w-12 text-center hidden sm:inline">{Math.round(store.zoom * 100)}%</span>
          <Button variant="outline" size="sm" onClick={() => store.setZoom(store.zoom + 0.15)} aria-label="Zoom in">
            <ZoomIn className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" className="hidden md:inline-flex" onClick={() => store.setZoom(1.0, "width")}>
            Fit Width
          </Button>
          <Button variant="outline" size="sm" className="hidden md:inline-flex" onClick={() => store.setZoom(0.8, "page")}>
            Fit Page
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowSearch((s) => !s)} title="Search text">
            <Search className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setFullscreen((f) => !f)} title="Toggle fullscreen">
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
          <Button variant="outline" size="sm" onClick={persistElements}>
            <Save className="h-4 w-4" /> <span className="hidden sm:inline">Save</span>
          </Button>
          <Button size="sm" onClick={() => { setExportDocTitle(doc.title); setShowExportModal(true); }}>
            <Download className="h-4 w-4" /> <span>Finalize & Export</span>
          </Button>
        </div>
      </header>

      {doc.has_digital_signature && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-300 dark:border-amber-800 px-4 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{doc.digital_signature_info?.warning || "Existing digital signature detected: modifying or re-exporting may invalidate existing signatures."}</span>
        </div>
      )}

      {showSearch && (
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 flex items-center gap-2">
          <input
            type="text"
            placeholder="Search text inside document..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && runSearch()}
            className="h-9 flex-1 max-w-md rounded-lg border border-[var(--border-subtle)] px-3 text-sm bg-[var(--bg-surface)]"
          />
          <Button size="sm" onClick={runSearch}>Find</Button>
          {searchMatches.length > 0 && (
            <span className="text-xs text-[var(--text-secondary)]">{searchMatches.length} page(s) matched</span>
          )}
        </div>
      )}

      {/* Main 3-Pane Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Sidebar: Thumbnails, Signatures, Stamps, Tools (Desktop) */}
        <aside className="hidden lg:flex w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col">
          <div className="grid grid-cols-4 border-b border-[var(--border-subtle)] text-xs font-medium">
            {(
              [
                ["pages", "Pages"],
                ["signatures", "Signs"],
                ["stamps", "Stamps"],
                ["tools", "Tools"],
              ] as const
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLeftTab(id)}
                className={`py-2.5 border-b-2 cursor-pointer ${
                  leftTab === id ? "border-[#4F46E5] text-[#4F46E5]" : "border-transparent text-[var(--text-secondary)]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {leftTab === "pages" &&
              doc.pages.map((p) => (
                <button
                  key={p.page_index}
                  type="button"
                  onClick={() => {
                    store.setCurrentPage(p.page_index);
                    pageRefs.current[p.page_index]?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className={`w-full rounded-lg border p-2 flex items-center gap-3 text-left cursor-pointer ${
                    store.currentPage === p.page_index ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]"
                  }`}
                >
                  {p.thumbnail_url && <img src={p.thumbnail_url} alt={`Page ${p.page_index + 1}`} className="w-10 h-14 object-contain border rounded bg-white" />}
                  <div className="text-xs">
                    <p className="font-semibold">Page {p.page_index + 1}</p>
                    <p className="text-[var(--text-muted)]">{Math.round(p.width_pt)} × {Math.round(p.height_pt)} pt</p>
                  </div>
                </button>
              ))}

            {leftTab === "signatures" && (
              <>
                <label className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[#4F46E5] text-white px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-[#4338CA] min-h-[38px]">
                  <PenTool className="h-3.5 w-3.5" />
                  <span>{uploadingAsset === "signature" ? "Removing background..." : "+ Upload Signature"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploadingAsset !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      handleInlineAssetUpload("signature", f);
                    }}
                  />
                </label>
                <p className="text-[11px] text-[var(--text-muted)]">Auto-transparent PNG. Click to place anywhere:</p>
                {signatures.length === 0 ? (
                  <Link href="/signatures" className="block text-xs text-[#4F46E5] underline py-1">
                    Or draw / type a signature →
                  </Link>
                ) : (
                  signatures.map((sig) => (
                    <div
                      key={sig.id}
                      className="w-full rounded-lg border border-[var(--border-subtle)] p-2.5 hover:border-[#4F46E5] space-y-1.5"
                    >
                      <button
                        type="button"
                        disabled={!sig.alpha_verified}
                        onClick={() => placeAssetOnPage(sig, "signature", store.currentPage)}
                        className="w-full text-left cursor-pointer disabled:opacity-50"
                      >
                        <div className="h-14 rounded transparency-checkerboard flex items-center justify-center p-1.5">
                          <img src={toSameOriginAssetUrl(sig.thumbnail_url)} alt={sig.name} className="max-h-full max-w-full object-contain" />
                        </div>
                      </button>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          disabled={!sig.alpha_verified}
                          onClick={() => placeAssetOnPage(sig, "signature", store.currentPage)}
                          className="font-medium truncate text-left flex-1 cursor-pointer hover:text-[#4F46E5]"
                        >
                          {sig.name}
                        </button>
                        <button
                          type="button"
                          title="Delete signature"
                          aria-label={`Delete ${sig.name}`}
                          onClick={() => handleDeleteAsset("signature", sig.id)}
                          className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-[#DC2626] cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {leftTab === "stamps" && (
              <>
                <label className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[#4F46E5] text-white px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-[#4338CA] min-h-[38px]">
                  <Stamp className="h-3.5 w-3.5" />
                  <span>{uploadingAsset === "stamp" ? "Removing background..." : "+ Upload Stamp"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploadingAsset !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      handleInlineAssetUpload("stamp", f);
                    }}
                  />
                </label>
                <p className="text-[11px] text-[var(--text-muted)]">Auto-transparent PNG. Click to place anywhere:</p>
                {stamps.length === 0 ? (
                  <Link href="/stamps" className="block text-xs text-[#4F46E5] underline py-1">
                    Or open full Stamp Studio →
                  </Link>
                ) : (
                  stamps.map((stp) => (
                    <div
                      key={stp.id}
                      className="w-full rounded-lg border border-[var(--border-subtle)] p-2.5 hover:border-[#4F46E5] space-y-1.5"
                    >
                      <button
                        type="button"
                        disabled={!stp.alpha_verified}
                        onClick={() => placeAssetOnPage(stp, "stamp", store.currentPage)}
                        className="w-full text-left cursor-pointer disabled:opacity-50"
                      >
                        <div className="h-16 rounded transparency-checkerboard flex items-center justify-center p-1.5">
                          <img src={toSameOriginAssetUrl(stp.thumbnail_url)} alt={stp.name} className="max-h-full max-w-full object-contain" />
                        </div>
                      </button>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          disabled={!stp.alpha_verified}
                          onClick={() => placeAssetOnPage(stp, "stamp", store.currentPage)}
                          className="font-medium truncate text-left flex-1 cursor-pointer hover:text-[#4F46E5]"
                        >
                          {stp.name}
                        </button>
                        <button
                          type="button"
                          title="Delete stamp"
                          aria-label={`Delete ${stp.name}`}
                          onClick={() => handleDeleteAsset("stamp", stp.id)}
                          className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-[#DC2626] cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {leftTab === "tools" && (
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["text", "Add Text", Type],
                    ["date", "Add Date", FileCheck2],
                    ["initials", "Initials", PenTool],
                    ["checkbox", "Checkbox", CheckSquare],
                    ["highlight", "Highlight", Highlighter],
                    ["freehand", "Freehand", PenLine],
                  ] as const
                ).map(([toolId, lbl, Icon]) => (
                  <button
                    key={toolId}
                    type="button"
                    onClick={() => {
                      if (toolId === "freehand") {
                        store.setActiveTool("freehand");
                        pushToast("Draw directly on any PDF page", "info");
                      } else {
                        placeSimpleToolElement(toolId, store.currentPage, 0.25, 0.35);
                      }
                    }}
                    className={`rounded-lg border p-2.5 text-xs font-medium flex flex-col items-center gap-1.5 cursor-pointer ${
                      store.activeTool === toolId ? "border-[#4F46E5] bg-[var(--accent-soft)] text-[#4F46E5]" : "border-[var(--border-subtle)] hover:border-[#4F46E5]"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Center Interactive Document Canvas */}
        <div
          ref={canvasScrollRef}
          onClick={() => store.clearSelection()}
          className="flex-1 min-w-0 overflow-auto bg-slate-200/70 p-3 sm:p-6 pb-24 lg:pb-6 flex flex-col items-center gap-5"
        >
          {doc.pages.map((p) => {
            const baseWidth = Math.min(780, p.width_pt * 1.15);
            const pageW = Math.round(baseWidth * store.zoom);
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
                onPointerDown={(e) => {
                  if (store.activeTool !== "freehand") return;
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  freehandPointsRef.current = [[(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height]];
                  setIsDrawingFreehandPage(p.page_index);
                }}
                onPointerMove={(e) => {
                  if (isDrawingFreehandPage !== p.page_index) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  freehandPointsRef.current.push([(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height]);
                }}
                onPointerUp={() => {
                  if (isDrawingFreehandPage !== p.page_index) return;
                  setIsDrawingFreehandPage(null);
                  const pts = freehandPointsRef.current;
                  if (pts.length >= 2) {
                    const xs = pts.map((pt) => pt[0]);
                    const ys = pts.map((pt) => pt[1]);
                    const x0 = Math.max(0, Math.min(...xs));
                    const y0 = Math.max(0, Math.min(...ys));
                    const x1 = Math.min(1, Math.max(...xs));
                    const y1 = Math.min(1, Math.max(...ys));
                    store.addElement({
                      id: crypto.randomUUID(),
                      document_id: doc.id,
                      page_index: p.page_index,
                      element_type: "freehand",
                      x_norm: x0,
                      y_norm: y0,
                      width_norm: Math.max(0.03, x1 - x0),
                      height_norm: Math.max(0.03, y1 - y0),
                      rotation_deg: 0,
                      opacity: 1,
                      layer_order: store.elements.length + 1,
                      locked: false,
                      maintain_aspect_ratio: false,
                      payload: { strokes: [pts], color: "#1D4ED8", strokeWidth: 2.5 },
                    });
                  }
                }}
                style={{ width: pageW, height: pageH }}
                className="relative bg-white shadow-xl shrink-0 select-none"
                data-testid={`pdf-page-${p.page_index}`}
              >
                <PdfPageRenderer
                  pdfDoc={pdfJsDoc}
                  pageIndex={p.page_index}
                  widthPx={pageW}
                  heightPx={pageH}
                  fallbackImageUrl={p.thumbnail_url || ""}
                />

                {/* Alignment snap guides */}
                {store.currentPage === p.page_index && guides.x !== null && (
                  <div className="absolute top-0 bottom-0 border-l border-dashed border-[#4F46E5] pointer-events-none" style={{ left: `${guides.x * 100}%` }} />
                )}
                {store.currentPage === p.page_index && guides.y !== null && (
                  <div className="absolute left-0 right-0 border-t border-dashed border-[#4F46E5] pointer-events-none" style={{ top: `${guides.y * 100}%` }} />
                )}

                {/* Search highlight boxes */}
                {searchMatches
                  .filter((m) => m.page_index === p.page_index)
                  .flatMap((m) => m.boxes)
                  .map((b, i) => (
                    <div
                      key={i}
                      style={{
                        left: `${b.x_norm * 100}%`,
                        top: `${b.y_norm * 100}%`,
                        width: `${b.width_norm * 100}%`,
                        height: `${b.height_norm * 100}%`,
                      }}
                      className="absolute bg-amber-300/50 border border-amber-500 pointer-events-none"
                    />
                  ))}

                {/* Placed Document Elements */}
                {pageEls.map((el) => {
                  const box = normToPixelBox(el, pageW, pageH);
                  const isSel = store.selectedIds.includes(el.id);
                  const asset = el.asset_id ? assetUrlMap.get(el.asset_id) : undefined;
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
                        transformOrigin: "center center",
                      }}
                      className={`absolute cursor-move touch-none ${
                        isSel ? "ring-2 ring-[#4F46E5] bg-indigo-500/5" : "hover:ring-1 hover:ring-indigo-400/70"
                      }`}
                    >
                      {(el.element_type === "signature" || el.element_type === "stamp") && asset && (
                        <img
                          src={asset.processed_url}
                          alt={asset.name}
                          draggable={false}
                          className="w-full h-full object-fill pointer-events-none select-none"
                        />
                      )}

                      {(el.element_type === "text" || el.element_type === "date" || el.element_type === "initials") && (
                        <div
                          className="w-full h-full flex items-center px-1 font-medium overflow-hidden"
                          style={{
                            color: String(el.payload?.color || "#0F172A"),
                            fontSize: `${Math.max(10, Math.round(box.height * 0.55))}px`,
                          }}
                        >
                          {String(el.payload?.text || "")}
                        </div>
                      )}

                      {el.element_type === "checkbox" && (
                        <div className="w-full h-full border-2 border-slate-900 rounded-xs flex items-center justify-center bg-transparent">
                          {Boolean(el.payload?.checked) && <Check className="h-4 w-4 text-slate-900" />}
                        </div>
                      )}

                      {el.element_type === "highlight" && (
                        <div className="w-full h-full rounded-xs" style={{ backgroundColor: String(el.payload?.color || "#FACC15") }} />
                      )}

                      {el.element_type === "freehand" && (
                        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-full pointer-events-none">
                          {((el.payload?.strokes as Array<Array<[number, number]>>) || []).map((stroke, si) => {
                            const d = stroke
                              .map(([px, py], pi) => {
                                const rx = ((px - el.x_norm) / Math.max(0.001, el.width_norm)) * 100;
                                const ry = ((py - el.y_norm) / Math.max(0.001, el.height_norm)) * 100;
                                return `${pi === 0 ? "M" : "L"}${rx.toFixed(1)},${ry.toFixed(1)}`;
                              })
                              .join(" ");
                            return <path key={si} d={d} fill="none" stroke={String(el.payload?.color || "#1D4ED8")} strokeWidth="3" strokeLinecap="round" />;
                          })}
                        </svg>
                      )}

                      {/* Transform Handles when selected & unlocked */}
                      {isSel && !el.locked && (
                        <>
                          {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                            <div
                              key={corner}
                              onPointerDown={(e) => startCornerResize(e, el, corner, pageW, pageH)}
                              className={`absolute h-4 w-4 sm:h-3 sm:w-3 rounded-full bg-white border-2 border-[#4F46E5] touch-none ${
                                corner === "nw"
                                  ? "-top-2 -left-2 sm:-top-1.5 sm:-left-1.5 cursor-nwse-resize"
                                  : corner === "ne"
                                  ? "-top-2 -right-2 sm:-top-1.5 sm:-right-1.5 cursor-nesw-resize"
                                  : corner === "sw"
                                  ? "-bottom-2 -left-2 sm:-bottom-1.5 sm:-left-1.5 cursor-nesw-resize"
                                  : "-bottom-2 -right-2 sm:-bottom-1.5 sm:-right-1.5 cursor-nwse-resize"
                              }`}
                            />
                          ))}
                          <button
                            type="button"
                            title="Rotate 0–360°"
                            onPointerDown={(e) => {
                              const pageDiv = pageRefs.current[p.page_index];
                              if (pageDiv) startRotateHandle(e, el, pageDiv);
                            }}
                            className="absolute -top-8 sm:-top-7 left-1/2 -translate-x-1/2 h-6 w-6 sm:h-5 sm:w-5 rounded-full bg-[#4F46E5] text-white flex items-center justify-center shadow cursor-grab touch-none"
                          >
                            <RotateCw className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Right Sidebar: Element Properties & Version History (Desktop) */}
        <aside className="hidden lg:flex w-72 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col">
          <div className="grid grid-cols-2 border-b border-[var(--border-subtle)] text-xs font-medium">
            {(
              [
                ["properties", "Properties"],
                ["versions", "Versions"],
              ] as const
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRightTab(id)}
                className={`py-2.5 border-b-2 cursor-pointer ${
                  rightTab === id ? "border-[#4F46E5] text-[#4F46E5]" : "border-transparent text-[var(--text-secondary)]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {rightTab === "properties" && (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">Snap & Alignment Guides</span>
                  <input
                    type="checkbox"
                    checked={store.snapEnabled}
                    onChange={(e) => store.setSnapEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[#4F46E5]"
                  />
                </div>
                {!selectedEl ? (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Select any signature, stamp, or field on the document canvas to adjust position, size, rotation, opacity, or layer order.
                  </p>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <Badge variant="indigo">{selectedEl.element_type.toUpperCase()}</Badge>
                      <div className="flex gap-1">
                        <Button variant="outline" size="sm" onClick={() => store.toggleLock(selectedEl.id)} title="Lock/Unlock">
                          {selectedEl.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => store.duplicateSelected()} title="Duplicate">
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="danger" size="sm" onClick={() => store.deleteSelected()} title="Delete">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {(selectedEl.element_type === "text" || selectedEl.element_type === "date" || selectedEl.element_type === "initials") && (
                      <Input
                        label="Text content"
                        value={String(selectedEl.payload?.text || "")}
                        onChange={(e) =>
                          store.updateElement(selectedEl.id, { payload: { ...(selectedEl.payload || {}), text: e.target.value } }, true)
                        }
                      />
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] text-[var(--text-muted)]">X (%)</label>
                        <input
                          type="number"
                          step="0.5"
                          value={Math.round(selectedEl.x_norm * 1000) / 10}
                          onChange={(e) => store.updateElement(selectedEl.id, { x_norm: clampNorm(Number(e.target.value) / 100, 0, 1 - selectedEl.width_norm) }, true)}
                          className="h-8 w-full rounded border border-[var(--border-subtle)] px-2 bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[var(--text-muted)]">Y (%)</label>
                        <input
                          type="number"
                          step="0.5"
                          value={Math.round(selectedEl.y_norm * 1000) / 10}
                          onChange={(e) => store.updateElement(selectedEl.id, { y_norm: clampNorm(Number(e.target.value) / 100, 0, 1 - selectedEl.height_norm) }, true)}
                          className="h-8 w-full rounded border border-[var(--border-subtle)] px-2 bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[var(--text-muted)]">Width (%)</label>
                        <input
                          type="number"
                          step="0.5"
                          value={Math.round(selectedEl.width_norm * 1000) / 10}
                          onChange={(e) => store.updateElement(selectedEl.id, { width_norm: clampNorm(Number(e.target.value) / 100, 0.02, 1) }, true)}
                          className="h-8 w-full rounded border border-[var(--border-subtle)] px-2 bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[var(--text-muted)]">Height (%)</label>
                        <input
                          type="number"
                          step="0.5"
                          value={Math.round(selectedEl.height_norm * 1000) / 10}
                          onChange={(e) => store.updateElement(selectedEl.id, { height_norm: clampNorm(Number(e.target.value) / 100, 0.02, 1) }, true)}
                          className="h-8 w-full rounded border border-[var(--border-subtle)] px-2 bg-[var(--bg-surface)]"
                        />
                      </div>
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

                    <div>
                      <label className="text-[11px] text-[var(--text-muted)] flex justify-between">
                        <span>Opacity</span>
                        <span>{Math.round(selectedEl.opacity * 100)}%</span>
                      </label>
                      <input
                        type="range"
                        min="0.1"
                        max="1"
                        step="0.05"
                        value={selectedEl.opacity}
                        onChange={(e) => store.updateElement(selectedEl.id, { opacity: Number(e.target.value) }, true)}
                        className="w-full accent-[#4F46E5]"
                      />
                    </div>

                    <label className="flex items-center justify-between">
                      <span>Maintain aspect ratio</span>
                      <input
                        type="checkbox"
                        checked={selectedEl.maintain_aspect_ratio}
                        onChange={(e) => store.updateElement(selectedEl.id, { maintain_aspect_ratio: e.target.checked }, true)}
                        className="h-4 w-4 accent-[#4F46E5]"
                      />
                    </label>

                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" className="flex-1" onClick={() => store.bringForward(selectedEl.id)}>
                        <MoveUp className="h-3.5 w-3.5" /> Forward
                      </Button>
                      <Button variant="outline" size="sm" className="flex-1" onClick={() => store.sendBackward(selectedEl.id)}>
                        <MoveDown className="h-3.5 w-3.5" /> Backward
                      </Button>
                    </div>

                    {doc.pages.length > 1 && (
                      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                            Multi-Page Sync
                          </span>
                          {typeof selectedEl.payload?.sync_group_id === "string" && (
                            <Badge variant="indigo">Synced</Badge>
                          )}
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          className="w-full"
                          onClick={() => {
                            store.applyElementToAllPages(selectedEl.id, doc.pages.length);
                            pushToast(`Applied to all ${doc.pages.length} pages — edits sync automatically`, "success");
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {typeof selectedEl.payload?.sync_group_id === "string"
                            ? `Re-sync All ${doc.pages.length} Pages`
                            : `Apply to All ${doc.pages.length} Pages`}
                        </Button>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Changes to position, size, or rotation on Page 1 reflect across all pages at the same spot.
                        </p>
                        {typeof selectedEl.payload?.sync_group_id === "string" && (
                          <div className="flex gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="flex-1 text-[11px]"
                              onClick={() => store.removeSyncedCopies(selectedEl.id, false)}
                            >
                              Unlink Page
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="flex-1 text-[11px] text-[#DC2626]"
                              onClick={() => store.removeSyncedCopies(selectedEl.id, true)}
                            >
                              Remove All
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {rightTab === "versions" && (
              <div className="space-y-2.5 text-xs">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Originals are never overwritten. Each final export creates a new immutable version.
                </p>
                {doc.versions.map((v) => (
                  <div key={v.id} className="rounded-lg border border-[var(--border-subtle)] p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold flex items-center gap-1">
                        <Layers className="h-3.5 w-3.5 text-[#4F46E5]" /> Version {v.version_number}
                      </span>
                      <Badge variant="neutral">{v.flattened ? "Flattened" : "Vector"}</Badge>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">{v.note}</p>
                    <div className="flex gap-2">
                      <a href={v.download_url} target="_blank" rel="noreferrer" className="text-[#4F46E5] underline">
                        Download
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/documents/${doc.id}/versions/${v.id}/restore`, { method: "POST" });
                          loadWorkspace();
                          pushToast(`Restored layout from Version ${v.version_number}`, "success");
                        }}
                        className="text-[var(--text-secondary)] underline cursor-pointer"
                      >
                        Restore layout
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile Floating Frosted-Glass Sheets & Pill Bar (< 1024px) */}
      {mobileSheet && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="fixed inset-0 bg-black/15 backdrop-blur-[2px]" onClick={() => setMobileSheet(null)} />
          <div className="fixed bottom-20 left-3 right-3 z-50 rounded-3xl border border-white/80 bg-white/92 backdrop-blur-2xl shadow-[0_12px_40px_rgba(15,23,42,0.16)] p-3.5 max-h-[52vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {mobileSheet === "quick"
                  ? "Quick Actions"
                  : mobileSheet === "pages"
                  ? `Pages (${doc.pages.length})`
                  : mobileSheet === "signs"
                  ? "Signatures"
                  : mobileSheet === "stamps"
                  ? "Stamps"
                  : "Element Properties"}
              </span>
              <button
                type="button"
                onClick={() => setMobileSheet(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-600 cursor-pointer"
                aria-label="Close panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {mobileSheet === "quick" && (
              <div className="grid grid-cols-4 gap-2.5">
                {[
                  { label: "Text", icon: Type, onClick: () => { placeSimpleToolElement("text", store.currentPage, 0.25, 0.25); setMobileSheet(null); } },
                  { label: "Date", icon: FileCheck2, onClick: () => { placeSimpleToolElement("date", store.currentPage, 0.25, 0.35); setMobileSheet(null); } },
                  { label: "Initials", icon: PenTool, onClick: () => { placeSimpleToolElement("initials", store.currentPage, 0.25, 0.45); setMobileSheet(null); } },
                  { label: "Check", icon: CheckSquare, onClick: () => { placeSimpleToolElement("checkbox", store.currentPage, 0.25, 0.55); setMobileSheet(null); } },
                  { label: "Undo", icon: Undo2, onClick: () => store.undo() },
                  { label: "Redo", icon: Redo2, onClick: () => store.redo() },
                  { label: "Save", icon: Save, onClick: () => { persistElements(); setMobileSheet(null); } },
                  { label: "Export", icon: Download, onClick: () => { setMobileSheet(null); setExportDocTitle(doc.title); setShowExportModal(true); } },
                  ...(selectedEl && doc.pages.length > 1
                    ? [{ label: "All Pages", icon: Copy, onClick: () => { store.applyElementToAllPages(selectedEl.id, doc.pages.length); pushToast(`Applied to all ${doc.pages.length} pages`, "success"); setMobileSheet(null); } }]
                    : []),
                  ...(selectedEl
                    ? [
                        { label: "Duplicate", icon: Copy, onClick: () => { store.duplicateSelected(); setMobileSheet(null); } },
                        { label: "Delete", icon: Trash2, onClick: () => { store.deleteSelected(); setMobileSheet(null); } },
                      ]
                    : []),
                ].map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.label}
                      type="button"
                      onClick={act.onClick}
                      className="flex flex-col items-center gap-1.5 cursor-pointer group"
                    >
                      <div className="h-13 w-13 rounded-2xl bg-slate-100/90 group-active:scale-95 transition-transform flex items-center justify-center text-[#0F172A]">
                        <Icon className="h-5 w-5 stroke-[1.75]" />
                      </div>
                      <span className="text-[11px] font-medium text-slate-700 leading-none">{act.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {mobileSheet === "pages" && (
              <div className="grid grid-cols-3 gap-2">
                {doc.pages.map((p) => (
                  <button
                    key={p.page_index}
                    type="button"
                    onClick={() => {
                      store.setCurrentPage(p.page_index);
                      pageRefs.current[p.page_index]?.scrollIntoView({ behavior: "smooth" });
                      setMobileSheet(null);
                    }}
                    className={`rounded-xl border p-2 text-center cursor-pointer ${
                      store.currentPage === p.page_index ? "border-[#4F46E5] bg-indigo-50/70" : "border-[var(--border-subtle)] bg-white"
                    }`}
                  >
                    <p className="text-xs font-semibold">Page {p.page_index + 1}</p>
                  </button>
                ))}
              </div>
            )}

            {mobileSheet === "signs" && (
              <div className="space-y-2.5">
                <label className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[#4F46E5] text-white px-3 py-2.5 text-xs font-semibold cursor-pointer">
                  <PenTool className="h-3.5 w-3.5" />
                  <span>{uploadingAsset === "signature" ? "Removing background..." : "+ Upload Signature"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploadingAsset !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      handleInlineAssetUpload("signature", f);
                      setMobileSheet(null);
                    }}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {signatures.map((sig) => (
                    <div key={sig.id} className="rounded-xl border border-[var(--border-subtle)] bg-white p-2 space-y-1.5">
                      <button
                        type="button"
                        disabled={!sig.alpha_verified}
                        onClick={() => { placeAssetOnPage(sig, "signature", store.currentPage); setMobileSheet(null); }}
                        className="w-full cursor-pointer disabled:opacity-50"
                      >
                        <div className="h-12 rounded transparency-checkerboard flex items-center justify-center p-1">
                          <img src={toSameOriginAssetUrl(sig.thumbnail_url)} alt={sig.name} className="max-h-full max-w-full object-contain" />
                        </div>
                      </button>
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="truncate font-medium">{sig.name}</span>
                        <button type="button" onClick={() => handleDeleteAsset("signature", sig.id)} className="p-1 text-[#DC2626] cursor-pointer">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {mobileSheet === "stamps" && (
              <div className="space-y-2.5">
                <label className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[#4F46E5] text-white px-3 py-2.5 text-xs font-semibold cursor-pointer">
                  <Stamp className="h-3.5 w-3.5" />
                  <span>{uploadingAsset === "stamp" ? "Removing background..." : "+ Upload Stamp"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploadingAsset !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      handleInlineAssetUpload("stamp", f);
                      setMobileSheet(null);
                    }}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {stamps.map((stp) => (
                    <div key={stp.id} className="rounded-xl border border-[var(--border-subtle)] bg-white p-2 space-y-1.5">
                      <button
                        type="button"
                        disabled={!stp.alpha_verified}
                        onClick={() => { placeAssetOnPage(stp, "stamp", store.currentPage); setMobileSheet(null); }}
                        className="w-full cursor-pointer disabled:opacity-50"
                      >
                        <div className="h-12 rounded transparency-checkerboard flex items-center justify-center p-1">
                          <img src={toSameOriginAssetUrl(stp.thumbnail_url)} alt={stp.name} className="max-h-full max-w-full object-contain" />
                        </div>
                      </button>
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="truncate font-medium">{stp.name}</span>
                        <button type="button" onClick={() => handleDeleteAsset("stamp", stp.id)} className="p-1 text-[#DC2626] cursor-pointer">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {mobileSheet === "props" && (
              selectedEl ? (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => store.duplicateSelected()}>
                      <Copy className="h-3.5 w-3.5" /> Duplicate
                    </Button>
                    <Button variant="danger" size="sm" className="flex-1" onClick={() => { store.deleteSelected(); setMobileSheet(null); }}>
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 flex justify-between">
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
                  <div>
                    <label className="text-[11px] text-slate-500 flex justify-between">
                      <span>Opacity</span>
                      <span>{Math.round(selectedEl.opacity * 100)}%</span>
                    </label>
                    <input
                      type="range"
                      min="0.1"
                      max="1"
                      step="0.05"
                      value={selectedEl.opacity}
                      onChange={(e) => store.updateElement(selectedEl.id, { opacity: Number(e.target.value) }, true)}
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
                        setMobileSheet(null);
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" /> Apply to All {doc.pages.length} Pages
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)] py-3 text-center">
                  Tap any signature or stamp on the page to resize, rotate, or sync across pages.
                </p>
              )
            )}
          </div>
        </div>
      )}

      <div className="lg:hidden fixed bottom-3 inset-x-3 z-50 flex items-center gap-2.5 pb-[env(safe-area-inset-bottom)] pointer-events-none">
        <div className="pointer-events-auto flex-1 h-14 rounded-full border border-white/80 bg-white/88 backdrop-blur-2xl shadow-[0_8px_30px_rgba(15,23,42,0.12)] px-1.5 grid grid-cols-4 items-center">
          {(
            [
              ["pages", "Pages", Layers],
              ["signs", "Signs", PenTool],
              ["stamps", "Stamps", Stamp],
              ["props", "Props", Sliders],
            ] as const
          ).map(([id, lbl, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMobileSheet((cur) => (cur === id ? null : id))}
              className={`flex flex-col items-center justify-center gap-0.5 h-11 rounded-full transition-all cursor-pointer ${
                mobileSheet === id ? "bg-slate-100 text-[#4F46E5]" : "text-slate-600"
              }`}
            >
              <Icon className="h-4.5 w-4.5 stroke-[1.9]" />
              <span className="text-[10px] font-semibold leading-none">{lbl}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          aria-label={mobileSheet === "quick" ? "Close quick tools" : "Open quick tools"}
          onClick={() => setMobileSheet((cur) => (cur === "quick" ? null : "quick"))}
          className="pointer-events-auto h-14 w-14 rounded-full border border-white/80 bg-white/92 backdrop-blur-2xl shadow-[0_8px_30px_rgba(15,23,42,0.14)] flex items-center justify-center text-[#0F172A] active:scale-95 transition-transform shrink-0 cursor-pointer"
        >
          {mobileSheet === "quick" ? <X className="h-5 w-5 stroke-[2]" /> : <Plus className="h-5 w-5 stroke-[2]" />}
        </button>
      </div>

      {/* Export Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-bold">Finalize & Export Document</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Server-side PDF composition embeds verified transparent signatures/stamps while keeping vector content and selectable text intact.
            </p>
            <div className="space-y-1">
              <label htmlFor="export-doc-name" className="block text-xs font-semibold text-[var(--text-primary)]">
                Document / Export Name
              </label>
              <input
                id="export-doc-name"
                type="text"
                value={exportDocTitle}
                onChange={(e) => setExportDocTitle(e.target.value)}
                placeholder="Enter document name"
                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Downloads as <span className="font-medium">{(exportDocTitle.trim() || doc.title)}_signed.pdf</span>
              </p>
            </div>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={flattenedExport}
                onChange={(e) => setFlattenedExport(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#4F46E5]"
              />
              <span>
                Flatten PDF pages to deter casual editing (Note: flattening does not make a PDF cryptographically tamper-proof).
              </span>
            </label>
            {doc.has_digital_signature && (
              <label className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackDsig}
                  onChange={(e) => setAckDsig(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#4F46E5]"
                />
                <span>I understand exporting will invalidate existing digital signatures on this PDF.</span>
              </label>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-4 w-4" /> Print
              </Button>
              <Button variant="outline" size="sm" onClick={() => handleExport("png_zip")} disabled={exporting}>
                Export Pages (PNG Zip)
              </Button>
              <Button size="sm" onClick={() => handleExport("pdf")} disabled={exporting || (doc.has_digital_signature && !ackDsig)}>
                {exporting ? "Exporting..." : "Download Signed PDF"}
              </Button>
            </div>
            <button type="button" onClick={() => setShowExportModal(false)} className="text-xs text-[var(--text-muted)] underline block ml-auto cursor-pointer">
              Close
            </button>
          </Card>
        </div>
      )}
    </div>
  );
}
