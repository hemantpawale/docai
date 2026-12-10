"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bold,
  Calendar,
  CaseSensitive,
  Check,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Italic,
  Layers,
  Loader2,
  Maximize2,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Plus,
  Printer,
  Redo2,
  RefreshCw,
  RotateCw,
  Save,
  Send,
  ShieldCheck,
  Stamp,
  Trash2,
  Type,
  Undo2,
  Upload,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { apiRequest, toSameOriginAssetUrl, uploadWithProgress } from "@/lib/api";
import { clampNorm, normToPixelBox, type EditorElement } from "@/lib/coordinates";
import { useEditorStore } from "@/stores/editor-store";
import { useAuthStore } from "@/stores/auth-store";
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

export interface RecentDocSummary {
  id: string;
  title: string;
  page_count: number;
  status: string;
  updated_at: string;
}

export function InlineWorkspaceEditor({
  documentId,
  recentDocs = [],
  onClose,
  onSwitchDocument,
  onTrashDocument,
  onDocumentChanged,
}: {
  documentId: string | null;
  recentDocs?: RecentDocSummary[];
  onClose: () => void;
  onSwitchDocument?: (newDocId: string) => void;
  onTrashDocument?: (docId: string) => void;
  onDocumentChanged?: () => void;
}) {
  const { pushToast } = useToast();
  const store = useEditorStore();
  const quickUploadRef = useRef<HTMLInputElement | null>(null);
  const [quickUploading, setQuickUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [centerDragging, setCenterDragging] = useState(false);
  const [showDocsDrawer, setShowDocsDrawer] = useState(false);

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [pdfJsDoc, setPdfJsDoc] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Session-only signature and stamp history for THIS document only (never saved to library)
  const [sessionUsedSignatures, setSessionUsedSignatures] = useState<SessionAssetResult[]>([]);
  const [sessionUsedStamps, setSessionUsedStamps] = useState<SessionAssetResult[]>([]);
  const [pendingPlacement, setPendingPlacement] = useState<SessionAssetResult | null>(null);
  const [replacingElementId, setReplacingElementId] = useState<string | null>(null);
  const [showSigModal, setShowSigModal] = useState(false);
  const [showStampModal, setShowStampModal] = useState(false);
  const [mobileItemsOpen, setMobileItemsOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [renamingTitle, setRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const [rightOpen, setRightOpen] = useState(true);
  const [pageRotOffset, setPageRotOffset] = useState(0);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportTitle, setExportTitle] = useState("");
  const [markSigned, setMarkSigned] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastSealHash, setLastSealHash] = useState<string | null>(null);

  const [showSendModal, setShowSendModal] = useState(false);
  const [sendRecipients, setSendRecipients] = useState<Array<{ name: string; email: string }>>([
    { name: "", email: "" },
  ]);
  const [sendMode, setSendMode] = useState<"parallel" | "sequential">("parallel");
  const [sendingReq, setSendingReq] = useState(false);
  const [sentLinks, setSentLinks] = useState<Array<{ name: string; email: string; signing_url: string; signing_token: string }>>([]);

  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const [viewerWidth, setViewerWidth] = useState<number>(760);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const multiTouchActiveRef = useRef(false);

  useEffect(() => {
    if (!useAuthStore.getState().user) {
      useAuthStore.getState().ensureGuestSession().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const el = viewerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setViewerWidth(el.clientWidth);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  const loadDocument = useCallback(async () => {
    setError(null);
    setSessionUsedSignatures([]);
    setSessionUsedStamps([]);
    setPendingPlacement(null);
    setReplacingElementId(null);
    if (!documentId) {
      setDoc(null);
      setPdfJsDoc(null);
      setTitleDraft("");
      setExportTitle("");
      store.initDocument("", 1, []);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const detail = await apiRequest<DocumentDetail>(`/documents/${documentId}`);
      setDoc(detail);
      setTitleDraft(detail.title);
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

  // Auto-save drafts every 30 seconds AND when app goes to background
  useEffect(() => {
    const timer = setInterval(() => {
      const s = useEditorStore.getState();
      if (s.saveStatus === "dirty") {
        persistElements({ silent: true });
      }
    }, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        const s = useEditorStore.getState();
        if (s.saveStatus === "dirty") {
          persistElements({ silent: true });
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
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

  const recordSessionAsset = (asset: SessionAssetResult) => {
    if (asset.kind === "signature") {
      setSessionUsedSignatures((prev) =>
        prev.some((x) => x.data_url === asset.data_url) ? prev : [asset, ...prev]
      );
    } else {
      setSessionUsedStamps((prev) =>
        prev.some((x) => x.data_url === asset.data_url) ? prev : [asset, ...prev]
      );
    }
  };

  const placeSessionAsset = (
    asset: SessionAssetResult,
    pageIdx = store.currentPage,
    xCenterNorm?: number,
    yCenterNorm?: number
  ) => {
    if (!doc) return;
    recordSessionAsset(asset);

    const pMeta = doc.pages[pageIdx] || doc.pages[0];
    const ratio = asset.height_px / Math.max(1, asset.width_px);
    const wNorm = asset.kind === "stamp" ? 0.17 : 0.24;
    const hNorm = clampNorm((wNorm * pMeta.width_pt * ratio) / Math.max(1, pMeta.height_pt), 0.04, 0.42);
    const maxOrder = store.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);

    const xNorm = xCenterNorm !== undefined ? clampNorm(xCenterNorm - wNorm / 2, 0, 1 - wNorm) : 0.35;
    const yNorm = yCenterNorm !== undefined ? clampNorm(yCenterNorm - hNorm / 2, 0, 1 - hNorm) : 0.65;

    store.addElement({
      id: crypto.randomUUID(),
      document_id: doc.id,
      page_index: pageIdx,
      asset_id: null,
      asset_kind: asset.kind,
      element_type: asset.kind,
      x_norm: xNorm,
      y_norm: yNorm,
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

  const handleAssetChosen = (asset: SessionAssetResult) => {
    recordSessionAsset(asset);
    if (replacingElementId && doc) {
      const target = store.elements.find((x) => x.id === replacingElementId);
      if (target) {
        const pMeta = doc.pages[target.page_index] || doc.pages[0];
        const ratio = asset.height_px / Math.max(1, asset.width_px);
        const hNorm = clampNorm((target.width_norm * pMeta.width_pt * ratio) / Math.max(1, pMeta.height_pt), 0.04, 0.45);
        store.updateElement(
          target.id,
          {
            height_norm: hNorm,
            payload: { ...target.payload, name: asset.name, image_data_url: asset.data_url },
          },
          true
        );
        pushToast(`Updated ${asset.kind}`, "success");
      }
      setReplacingElementId(null);
      return;
    }
    setPendingPlacement(asset);
    pushToast(`Tap anywhere on a page to place "${asset.name}"`, "info");
  };

  const duplicatePlacedElement = (el: EditorElement) => {
    if (!doc) return;
    const maxOrder = store.elements.reduce((m, e) => Math.max(m, e.layer_order), 0);
    store.addElement({
      ...el,
      id: crypto.randomUUID(),
      x_norm: clampNorm(el.x_norm + 0.03, 0, 1 - el.width_norm),
      y_norm: clampNorm(el.y_norm + 0.03, 0, 1 - el.height_norm),
      layer_order: maxOrder + 1,
    });
  };

  const openChangePickerFor = (el: EditorElement) => {
    setReplacingElementId(el.id);
    if (el.element_type === "signature") setShowSigModal(true);
    else if (el.element_type === "stamp") setShowStampModal(true);
  };

  const saveDocumentTitle = async () => {
    if (!doc) return;
    const clean = titleDraft.trim();
    setRenamingTitle(false);
    if (!clean || clean === doc.title) return;
    try {
      await apiRequest(`/documents/${doc.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: clean }),
      });
      setDoc({ ...doc, title: clean });
      setExportTitle(clean);
      onDocumentChanged?.();
      pushToast("Document renamed", "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Rename failed", "error");
    }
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
    if (multiTouchActiveRef.current) return;
    store.selectElement(el.id, e.shiftKey);
    if (el.locked) return;
    const snapshot = store.elements;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x_norm;
    const origY = el.y_norm;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      if (multiTouchActiveRef.current) return;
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

  const startRotateDrag = (e: React.PointerEvent, el: EditorElement, pageW: number, pageH: number) => {
    e.stopPropagation();
    if (el.locked || multiTouchActiveRef.current) return;
    const pageEl = pageRefs.current[el.page_index];
    if (!pageEl) return;
    const rect = pageEl.getBoundingClientRect();
    const box = normToPixelBox(el, pageW, pageH);
    const cx = rect.left + box.left + box.width / 2;
    const cy = rect.top + box.top + box.height / 2;
    const snapshot = store.elements;

    const onMove = (ev: PointerEvent) => {
      const angleRad = Math.atan2(ev.clientY - cy, ev.clientX - cx);
      const deg = Math.round(((angleRad * 180) / Math.PI + 90 + 360) % 360);
      store.updateElement(el.id, { rotation_deg: deg }, false);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      store.commitHistorySnapshot(snapshot);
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
      const res = await apiRequest<{ download_url: string; seal_sha256?: string | null }>(`/documents/${doc.id}/export`, {
        method: "POST",
        body: JSON.stringify({ flattened: false, export_format: "pdf", acknowledge_digital_signature_warning: true }),
      });
      if (res.seal_sha256) setLastSealHash(res.seal_sha256);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
      pushToast("Exported sealed PDF ready", "success");
      onDocumentChanged?.();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExporting(false);
    }
  };

  const handleSendForSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc) return;
    const valid = sendRecipients.filter((r) => r.name.trim() && r.email.trim());
    if (valid.length === 0) return;
    setSendingReq(true);
    try {
      await persistElements({ silent: true });
      const res = await apiRequest<{
        recipients: Array<{ name: string; email: string; signing_url: string; signing_token: string }>;
      }>("/signing/requests", {
        method: "POST",
        body: JSON.stringify({
          document_id: doc.id,
          title: `Sign: ${doc.title}`,
          message: "Please review and sign this document.",
          signing_mode: sendMode,
          expires_in_days: 14,
          recipients: valid.map((r, idx) => ({
            name: r.name.trim(),
            email: r.email.trim(),
            order_index: idx + 1,
            permission: "sign",
            can_download: true,
          })),
        }),
      });
      setSentLinks(res.recipients || []);
      pushToast("Signing links created", "success");
      onDocumentChanged?.();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not send request", "error");
    } finally {
      setSendingReq(false);
    }
  };

  const downloadAuditCertificate = async () => {
    if (!doc) return;
    try {
      window.open(`/api/v1/documents/${doc.id}/audit-certificate`, "_blank", "noopener,noreferrer");
    } catch {
      pushToast("Could not download audit certificate", "error");
    }
  };

  const handleQuickUploadInWorkspace = async (file: File | undefined) => {
    if (!file) return;
    setQuickUploading(true);
    setUploadPct(10);
    try {
      if (!useAuthStore.getState().user) {
        await useAuthStore.getState().ensureGuestSession();
      }
      const fd = new FormData();
      fd.append("files", file);
      const res = await uploadWithProgress<{ documents: Array<{ id: string; title: string }> }>(
        "/documents/upload",
        fd,
        (pct) => setUploadPct(Math.max(10, pct))
      );
      const newDoc = res.documents?.[0];
      if (newDoc?.id && onSwitchDocument) {
        pushToast(`Opened ${file.name}`, "success");
        onSwitchDocument(newDoc.id);
      } else {
        onDocumentChanged?.();
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Upload failed", "error");
    } finally {
      setQuickUploading(false);
      setUploadPct(0);
    }
  };

  if (loading) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm text-[var(--text-secondary)]">Opening workspace...</p>
      </Card>
    );
  }

  if (error && documentId) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm text-[#DC2626]">{error}</p>
        <Button size="sm" onClick={onClose}>
          Return to Workspace
        </Button>
      </Card>
    );
  }

  const selectedEl = store.elements.find((e) => e.id === store.selectedIds[0]) || null;
  const savedTimeLabel = store.lastSavedAt
    ? new Date(store.lastSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : null;

  const toolbarItems = [
    { icon: MousePointer2, label: "Select", disabled: !doc, active: store.activeTool === "select", onClick: () => store.setActiveTool("select") },
    { icon: Type, label: "Text", disabled: !doc, onClick: () => placeTextLayer("text") },
    {
      icon: PenTool,
      label: "Signature",
      disabled: !doc,
      onClick: () => {
        setReplacingElementId(null);
        setShowSigModal(true);
      },
    },
    {
      icon: Stamp,
      label: "Stamp",
      disabled: !doc,
      onClick: () => {
        setReplacingElementId(null);
        setShowStampModal(true);
      },
    },
    { icon: Calendar, label: "Date", disabled: !doc, onClick: () => placeTextLayer("date") },
    { icon: CaseSensitive, label: "Initials", disabled: !doc, onClick: () => placeTextLayer("initials") },
    { icon: ZoomIn, label: "Zoom In", disabled: !doc, onClick: () => store.setZoom(Math.min(2.5, +(store.zoom + 0.15).toFixed(2))) },
    { icon: ZoomOut, label: "Zoom Out", disabled: !doc, onClick: () => store.setZoom(Math.max(0.5, +(store.zoom - 0.15).toFixed(2))) },
    { icon: Maximize2, label: "Fit Width", disabled: !doc, onClick: () => store.setZoom(1.0, "width") },
    { icon: RotateCw, label: "Rotate", disabled: !doc, onClick: () => setPageRotOffset((r) => (r + 90) % 360) },
    { icon: Undo2, label: "Undo", disabled: !doc || store.past.length === 0, onClick: () => store.undo() },
    { icon: Redo2, label: "Redo", disabled: !doc || store.future.length === 0, onClick: () => store.redo() },
    { icon: Trash2, label: "Delete", disabled: !doc || !selectedEl, onClick: () => store.deleteSelected() },
  ];

  return (
    <div className="flex flex-col h-[calc(100dvh-3.5rem)] md:h-[calc(100vh-4.75rem)] md:rounded-xl md:border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden relative">
      {/* Top Workspace Bar */}
      <div className="h-12 px-2 sm:px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex flex-1 items-center gap-1.5 sm:gap-2 min-w-0 overflow-hidden">
          {doc && (
            <button
              type="button"
              title="Close Document"
              aria-label="Close Workspace"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] sm:min-h-[32px] sm:min-w-[32px] rounded-lg border border-[var(--border-subtle)] flex items-center justify-center hover:bg-[var(--bg-subtle)] shrink-0 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {recentDocs.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDocsDrawer((v) => !v)}
              title="Recent Documents"
              aria-label="Recent Documents"
              className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] inline-flex items-center gap-1.5 text-xs font-medium hover:bg-[var(--bg-subtle)] shrink-0 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#4F46E5]" />
              <span className="hidden sm:inline">Docs ({recentDocs.length})</span>
            </button>
          )}
          {doc ? (
            <>
              {renamingTitle ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveDocumentTitle();
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    type="text"
                    autoFocus
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={saveDocumentTitle}
                    aria-label="Document title"
                    className="h-8 w-36 sm:w-56 rounded border border-[#4F46E5] bg-[var(--bg-surface)] px-2 text-xs font-semibold outline-none"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(doc.title);
                    setRenamingTitle(true);
                  }}
                  title="Tap to rename document"
                  className="font-semibold truncate max-w-[85px] sm:max-w-[260px] text-left hover:text-[#4F46E5] cursor-pointer"
                >
                  {doc.title}
                </button>
              )}
              <span
                title={
                  store.saveStatus === "saving"
                    ? "Saving..."
                    : store.saveStatus === "saved"
                    ? "Saved"
                    : "Unsaved changes"
                }
                aria-label={
                  store.saveStatus === "saving"
                    ? "Saving"
                    : store.saveStatus === "saved"
                    ? "Saved"
                    : "Unsaved changes"
                }
                className={`sm:hidden h-2.5 w-2.5 rounded-full shrink-0 ${
                  store.saveStatus === "saved" ? "bg-[#16A34A]" : "bg-[#EA580C]"
                }`}
              />
              <span className="hidden sm:inline-flex shrink-0">
                <Badge variant={store.saveStatus === "saved" ? "success" : "warning"}>
                  {store.saveStatus === "saving"
                    ? "Saving..."
                    : store.saveStatus === "saved"
                    ? savedTimeLabel
                      ? `Saved ${savedTimeLabel}`
                      : "Saved"
                    : "Unsaved changes"}
                </Badge>
              </span>
            </>
          ) : (
            <span className="font-semibold text-[var(--text-secondary)] truncate">
              Upload a PDF, Word, or image to start
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <input
            ref={quickUploadRef}
            type="file"
            accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.webp,.tif,.tiff"
            className="hidden"
            onChange={(e) => {
              handleQuickUploadInWorkspace(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button
            variant={doc ? "outline" : "primary"}
            size="sm"
            disabled={quickUploading}
            onClick={() => quickUploadRef.current?.click()}
            aria-label="Upload Document"
            title="Upload Document"
            className="h-8 px-2.5"
          >
            {quickUploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            <span>{quickUploading ? `${uploadPct}%` : "Upload"}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!doc}
            onClick={() => persistElements()}
            aria-label="Save (Ctrl+S)"
            title="Save Draft (Ctrl+S)"
            className="h-8 px-2.5"
          >
            <Save className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Save</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!doc}
            onClick={() => persistElements({ finalSigned: true })}
            aria-label="Mark as Signed"
            title="Mark as Signed"
            className="hidden sm:inline-flex h-8 px-2.5"
          >
            <Check className="h-3.5 w-3.5 text-[#16A34A]" />
            <span>Mark Signed</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!doc}
            onClick={() => {
              setSentLinks([]);
              setShowSendModal(true);
            }}
            aria-label="Send for Signature"
            title="Send Signing Links"
            className="h-8 px-2.5"
          >
            <Send className="h-3.5 w-3.5 text-[#4F46E5]" />
            <span className="hidden sm:inline">Send</span>
          </Button>
          <Button
            size="sm"
            disabled={!doc}
            onClick={() => {
              if (!doc) return;
              setExportTitle(doc.title);
              setShowExportModal(true);
            }}
            aria-label="Export PDF"
            title="Export PDF"
            className="h-8 px-2.5"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Export</span>
          </Button>
          <button
            type="button"
            title={rightOpen ? "Hide panel" : "Show pages & layers"}
            aria-label="Toggle right panel"
            onClick={() => setRightOpen((v) => !v)}
            className="hidden md:inline-flex h-8 w-8 rounded-lg border border-[var(--border-subtle)] items-center justify-center hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            {rightOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {pendingPlacement && (
        <div className="px-3 py-1.5 bg-[#4F46E5] text-white text-xs font-medium flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">Tap anywhere on a page to place &ldquo;{pendingPlacement.name}&rdquo;</span>
          <button
            type="button"
            onClick={() => setPendingPlacement(null)}
            className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-[11px] font-semibold cursor-pointer shrink-0"
          >
            Cancel
          </button>
        </div>
      )}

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

        {/* Center Document Viewer (with Pinch-to-Zoom & 2-finger guard) */}
        <div
          ref={viewerRef}
          onClick={() => store.clearSelection()}
          onTouchStart={(e) => {
            if (e.touches.length >= 2) {
              multiTouchActiveRef.current = true;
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
          onTouchEnd={(e) => {
            if (e.touches.length < 2) {
              pinchStartRef.current = null;
              multiTouchActiveRef.current = false;
            }
          }}
          className="flex-1 min-w-0 overflow-auto bg-slate-200/70 dark:bg-slate-950 p-3 sm:p-6 pb-24 md:pb-6 space-y-5"
        >
          {!doc ? (
            <div className="w-full max-w-lg mx-auto my-auto py-8 px-2">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setCenterDragging(true);
                }}
                onDragLeave={() => setCenterDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setCenterDragging(false);
                  handleQuickUploadInWorkspace(e.dataTransfer.files?.[0]);
                }}
                onClick={() => !quickUploading && quickUploadRef.current?.click()}
                className={`rounded-2xl border-2 border-dashed bg-[var(--bg-surface)] p-8 sm:p-10 text-center flex flex-col items-center gap-3 cursor-pointer transition-colors shadow-sm ${
                  centerDragging ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] hover:border-[#4F46E5]"
                }`}
              >
                <div className="h-12 w-12 rounded-2xl bg-[#4F46E5]/10 text-[#4F46E5] flex items-center justify-center">
                  {quickUploading ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : (
                    <UploadCloud className="h-6 w-6" />
                  )}
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold">
                    {quickUploading ? `Uploading document (${uploadPct}%)...` : "Upload Document to Start"}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Drop PDF, DOCX, DOC, JPG, PNG, WEBP, or TIFF here — then add text, signatures & stamps
                  </p>
                </div>
                {quickUploading ? (
                  <div className="w-full max-w-xs h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                    <div className="h-full bg-[#4F46E5] transition-all" style={{ width: `${uploadPct}%` }} />
                  </div>
                ) : (
                  <Button size="sm" type="button">
                    <Upload className="h-4 w-4" /> Choose File
                  </Button>
                )}
              </div>

              {recentDocs.length > 0 && (
                <div className="mt-5 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] text-center">
                    Or reopen a recent document
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {recentDocs.slice(0, 6).map((rd) => (
                      <div
                        key={rd.id}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#4F46E5] p-2 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => onSwitchDocument?.(rd.id)}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer py-0.5 pl-0.5"
                        >
                          <FileText className="h-4 w-4 text-[#4F46E5] shrink-0" />
                          <span className="text-xs font-semibold truncate">{rd.title}</span>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Badge variant={rd.status === "signed" || rd.status === "exported" ? "success" : "indigo"}>
                            {rd.status}
                          </Badge>
                          {onTrashDocument && (
                            <button
                              type="button"
                              title="Delete document"
                              aria-label={`Delete ${rd.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onTrashDocument(rd.id);
                              }}
                              className="min-h-[32px] min-w-[32px] rounded-lg text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            doc.pages.map((p) => {
            const maxFitW = Math.max(240, viewerWidth - 28);
            const baseW = Math.min(maxFitW, 760, p.width_pt * 1.12);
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
                  if (pendingPlacement) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xCenter = (e.clientX - rect.left) / Math.max(1, rect.width);
                    const yCenter = (e.clientY - rect.top) / Math.max(1, rect.height);
                    placeSessionAsset(pendingPlacement, p.page_index, xCenter, yCenter);
                    setPendingPlacement(null);
                  } else {
                    store.clearSelection();
                  }
                }}
                data-testid={`pdf-page-${p.page_index}`}
                style={{ width: pageW, height: pageH, transform: pageRotOffset ? `rotate(${pageRotOffset}deg)` : undefined }}
                className={`relative mx-auto bg-white shadow-lg shrink-0 select-none transition-transform ${
                  pendingPlacement ? "cursor-crosshair ring-2 ring-[#4F46E5]/50" : ""
                }`}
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
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (el.element_type === "signature" || el.element_type === "stamp") {
                          openChangePickerFor(el);
                        }
                      }}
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
                          style={{
                            color: String(el.payload?.color || "#0F172A"),
                            fontWeight: el.payload?.bold ? 700 : 500,
                            fontStyle: el.payload?.italic ? "italic" : "normal",
                            fontSize: `${Math.max(10, Math.round((Number(el.payload?.font_size) || 15) * store.zoom))}px`,
                          }}
                          className="w-full h-full bg-transparent px-1 outline-none"
                        />
                      )}

                      {isSel && !el.locked && (
                        <>
                          {/* Floating Mini-Toolbar above selected item */}
                          <div
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            style={{ transform: `rotate(${-el.rotation_deg}deg)` }}
                            className="absolute -top-12 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg px-1.5 py-1 whitespace-nowrap"
                          >
                            {(el.element_type === "signature" || el.element_type === "stamp") && (
                              <button
                                type="button"
                                title="Change"
                                aria-label="Change item"
                                onClick={() => openChangePickerFor(el)}
                                className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] rounded-lg hover:bg-[var(--bg-subtle)] flex items-center justify-center text-[#4F46E5] cursor-pointer"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {(el.element_type === "text" || el.element_type === "date" || el.element_type === "initials") && (
                              <>
                                <button
                                  type="button"
                                  title="Bold"
                                  aria-label="Toggle bold"
                                  onClick={() =>
                                    store.updateElement(el.id, { payload: { ...el.payload, bold: !el.payload?.bold } }, true)
                                  }
                                  className={`min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] rounded-lg flex items-center justify-center cursor-pointer ${
                                    el.payload?.bold ? "bg-[#4F46E5] text-white" : "hover:bg-[var(--bg-subtle)]"
                                  }`}
                                >
                                  <Bold className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Italic"
                                  aria-label="Toggle italic"
                                  onClick={() =>
                                    store.updateElement(el.id, { payload: { ...el.payload, italic: !el.payload?.italic } }, true)
                                  }
                                  className={`min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] rounded-lg flex items-center justify-center cursor-pointer ${
                                    el.payload?.italic ? "bg-[#4F46E5] text-white" : "hover:bg-[var(--bg-subtle)]"
                                  }`}
                                >
                                  <Italic className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            {doc.pages.length > 1 && (
                              <button
                                type="button"
                                title={`Apply to all ${doc.pages.length} pages`}
                                aria-label="Apply to all pages"
                                onClick={() => {
                                  store.applyElementToAllPages(el.id, doc.pages.length);
                                  pushToast(`Applied to all ${doc.pages.length} pages`, "success");
                                }}
                                className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] px-2 sm:px-0 rounded-lg hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center gap-1 text-[#4F46E5] shrink-0 cursor-pointer"
                              >
                                <Layers className="h-3.5 w-3.5 shrink-0" />
                                <span className="sm:hidden text-[11px] font-semibold whitespace-nowrap">
                                  All pages
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              title="Rotate +15°"
                              aria-label="Rotate item"
                              onClick={() =>
                                store.updateElement(el.id, { rotation_deg: (el.rotation_deg + 15) % 360 }, true)
                              }
                              className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] rounded-lg hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer"
                            >
                              <RotateCw className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Duplicate"
                              aria-label="Duplicate item"
                              onClick={() => duplicatePlacedElement(el)}
                              className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] rounded-lg hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete"
                              aria-label="Delete item"
                              onClick={() => store.deleteSelected()}
                              className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-[#DC2626] flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Top Rotate Handle */}
                          <div
                            onPointerDown={(e) => startRotateDrag(e, el, pageW, pageH)}
                            title="Drag to rotate"
                            className="absolute -top-6 left-1/2 -translate-x-1/2 h-4 w-4 rounded-full bg-[#4F46E5] border-2 border-white shadow cursor-grab touch-none"
                          />

                          {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                            <div
                              key={corner}
                              onPointerDown={(e) => startResize(e, el, corner, pageW, pageH)}
                              className={`absolute h-4 w-4 sm:h-3.5 sm:w-3.5 rounded-full bg-white border-2 border-[#4F46E5] touch-none ${
                                corner === "nw"
                                  ? "-top-2 -left-2 cursor-nwse-resize"
                                  : corner === "ne"
                                  ? "-top-2 -right-2 cursor-nesw-resize"
                                  : corner === "sw"
                                  ? "-bottom-2 -left-2 cursor-nesw-resize"
                                  : "-bottom-2 -right-2 cursor-nwse-resize"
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
          })
          )}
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
                {(selectedEl.element_type === "text" ||
                  selectedEl.element_type === "date" ||
                  selectedEl.element_type === "initials") && (
                  <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          store.updateElement(
                            selectedEl.id,
                            { payload: { ...selectedEl.payload, bold: !selectedEl.payload?.bold } },
                            true
                          )
                        }
                        className={`h-7 px-2.5 rounded border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                          selectedEl.payload?.bold
                            ? "bg-[#4F46E5] text-white border-[#4F46E5]"
                            : "border-[var(--border-subtle)]"
                        }`}
                      >
                        <Bold className="h-3 w-3" /> Bold
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          store.updateElement(
                            selectedEl.id,
                            { payload: { ...selectedEl.payload, italic: !selectedEl.payload?.italic } },
                            true
                          )
                        }
                        className={`h-7 px-2.5 rounded border text-xs italic flex items-center gap-1 cursor-pointer ${
                          selectedEl.payload?.italic
                            ? "bg-[#4F46E5] text-white border-[#4F46E5]"
                            : "border-[var(--border-subtle)]"
                        }`}
                      >
                        <Italic className="h-3 w-3" /> Italic
                      </button>
                    </div>
                    <div>
                      <label className="text-[11px] text-[var(--text-muted)] flex justify-between">
                        <span>Font Size</span>
                        <span>{Number(selectedEl.payload?.font_size) || 15}px</span>
                      </label>
                      <input
                        type="range"
                        min="10"
                        max="36"
                        value={Number(selectedEl.payload?.font_size) || 15}
                        onChange={(e) =>
                          store.updateElement(
                            selectedEl.id,
                            { payload: { ...selectedEl.payload, font_size: Number(e.target.value) } },
                            true
                          )
                        }
                        className="w-full accent-[#4F46E5]"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-[var(--text-muted)]">Color:</span>
                      {["#0F172A", "#1D4ED8", "#DC2626", "#15803D"].map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            store.updateElement(
                              selectedEl.id,
                              { payload: { ...selectedEl.payload, color: c } },
                              true
                            )
                          }
                          className={`h-5 w-5 rounded-full border-2 cursor-pointer ${
                            (selectedEl.payload?.color || "#0F172A") === c ? "border-[#4F46E5] scale-110" : "border-transparent"
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                )}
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
                {doc && doc.pages.length > 1 && (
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
                Pages ({doc?.pages.length || 0})
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(doc?.pages || []).map((p) => (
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

        {/* Mobile Floating Tool Grid Popover (opens from + button) */}
        {mobileMoreOpen && (
          <>
            <div
              className="md:hidden fixed inset-0 z-30 bg-black/25"
              onClick={() => setMobileMoreOpen(false)}
            />
            <div
              aria-label="More workspace tools"
              className="md:hidden fixed inset-x-3 bottom-20 z-40 rounded-3xl bg-slate-900/95 text-white backdrop-blur-md shadow-2xl border border-white/10 p-3.5 grid grid-cols-4 gap-2.5"
            >
              {[
                { icon: Calendar, label: "Date", disabled: !doc, onClick: () => placeTextLayer("date") },
                { icon: CaseSensitive, label: "Initials", disabled: !doc, onClick: () => placeTextLayer("initials") },
                { icon: ZoomIn, label: "Zoom In", disabled: !doc, onClick: () => store.setZoom(Math.min(2.5, +(store.zoom + 0.15).toFixed(2))) },
                { icon: ZoomOut, label: "Zoom Out", disabled: !doc, onClick: () => store.setZoom(Math.max(0.5, +(store.zoom - 0.15).toFixed(2))) },
                { icon: Maximize2, label: "Fit Width", disabled: !doc, onClick: () => store.setZoom(1.0, "width") },
                { icon: RotateCw, label: "Rotate", disabled: !doc, onClick: () => setPageRotOffset((r) => (r + 90) % 360) },
                { icon: Undo2, label: "Undo", disabled: !doc || store.past.length === 0, onClick: () => store.undo() },
                { icon: Redo2, label: "Redo", disabled: !doc || store.future.length === 0, onClick: () => store.redo() },
                {
                  icon: Layers,
                  label: "All Pages",
                  disabled: !doc || !selectedEl || doc.pages.length <= 1,
                  onClick: () => {
                    if (!selectedEl || !doc) return;
                    store.applyElementToAllPages(selectedEl.id, doc.pages.length);
                    pushToast(`Applied to all ${doc.pages.length} pages`, "success");
                  },
                },
                { icon: Layers, label: `Items (${store.elements.length})`, disabled: !doc, onClick: () => setMobileItemsOpen(true) },
                { icon: Save, label: "Save", disabled: !doc, onClick: () => persistElements() },
                { icon: Send, label: "Send", disabled: !doc, onClick: () => { setSentLinks([]); setShowSendModal(true); } },
                { icon: Trash2, label: "Delete", disabled: !doc || !selectedEl, onClick: () => store.deleteSelected() },
              ].map((it) => {
                const Icon = it.icon;
                return (
                  <button
                    key={it.label}
                    type="button"
                    disabled={it.disabled}
                    aria-label={it.label}
                    onClick={() => {
                      it.onClick();
                      setMobileMoreOpen(false);
                    }}
                    className="min-h-[60px] rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium disabled:opacity-35 transition-all cursor-pointer"
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="leading-tight truncate max-w-full">{it.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* Mobile Floating Pill Dock (< 768px) — zero horizontal scroll, clean + menu */}
        <div
          aria-label="Workspace tools"
          className="md:hidden fixed bottom-3 inset-x-3 z-40 flex items-center gap-2 pb-[env(safe-area-inset-bottom)] pointer-events-none"
        >
          <div className="flex-1 rounded-full bg-slate-900/95 text-white backdrop-blur-md shadow-xl border border-white/10 p-1.5 grid grid-cols-4 gap-1 pointer-events-auto">
            {[
              { icon: MousePointer2, label: "Select", active: store.activeTool === "select", disabled: !doc, onClick: () => store.setActiveTool("select") },
              {
                icon: PenTool,
                label: "Signature",
                disabled: !doc,
                onClick: () => {
                  setReplacingElementId(null);
                  setShowSigModal(true);
                },
              },
              {
                icon: Stamp,
                label: "Stamp",
                disabled: !doc,
                onClick: () => {
                  setReplacingElementId(null);
                  setShowStampModal(true);
                },
              },
              { icon: Type, label: "Text", disabled: !doc, onClick: () => placeTextLayer("text") },
            ].map((it) => {
              const Icon = it.icon;
              return (
                <button
                  key={it.label}
                  type="button"
                  title={it.label}
                  aria-label={it.label}
                  disabled={it.disabled}
                  onClick={it.onClick}
                  className={`min-h-[44px] rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium disabled:opacity-40 transition-colors cursor-pointer ${
                    it.active ? "bg-[#4F46E5] text-white" : "text-white/85 hover:bg-white/10"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="leading-none">{it.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label={mobileMoreOpen ? "Close tools menu" : "More tools"}
            onClick={() => setMobileMoreOpen((v) => !v)}
            className="h-13 w-13 shrink-0 rounded-full bg-slate-900/95 text-white backdrop-blur-md shadow-xl border border-white/10 flex items-center justify-center pointer-events-auto active:scale-95 transition-transform cursor-pointer"
          >
            {mobileMoreOpen ? <X className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Items on This Page Bottom Sheet */}
      {mobileItemsOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/50 flex items-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileItemsOpen(false);
          }}
        >
          <div className="w-full max-h-[75dvh] rounded-t-2xl border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3 overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-[#4F46E5]" /> Items on this page ({store.elements.length})
              </h2>
              <button
                type="button"
                onClick={() => setMobileItemsOpen(false)}
                aria-label="Close items list"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {store.elements.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4 text-center">No items placed yet.</p>
            ) : (
              <div className="space-y-2">
                {store.elements.map((el) => {
                  const thumb = el.payload?.image_data_url as string | undefined;
                  return (
                    <div
                      key={el.id}
                      onClick={() => {
                        store.selectElement(el.id);
                        setMobileItemsOpen(false);
                        pageRefs.current[el.page_index]?.scrollIntoView({ behavior: "smooth" });
                      }}
                      className="rounded-xl border border-[var(--border-subtle)] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-9 w-9 rounded border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center shrink-0 overflow-hidden">
                          {thumb ? (
                            <img src={thumb} alt={el.element_type} className="max-h-full max-w-full object-contain" />
                          ) : (
                            <Type className="h-4 w-4 text-[var(--text-muted)]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate capitalize">
                            {String(el.payload?.name || el.element_type)}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            {el.element_type} · Page {el.page_index + 1}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete ${el.element_type}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          store.selectElement(el.id);
                          store.deleteSelected();
                        }}
                        className="min-h-[44px] min-w-[44px] rounded-lg text-[#DC2626] flex items-center justify-center hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Inline Session-Only Signature Modal */}
      {showSigModal && (
        <SessionSignatureModal
          title={replacingElementId ? "Change Signature (Session Only)" : "Add Signature (Session Only)"}
          usedInDocument={sessionUsedSignatures}
          onSelect={(asset) => {
            handleAssetChosen(asset);
            setShowSigModal(false);
          }}
          onClose={() => {
            setShowSigModal(false);
            setReplacingElementId(null);
          }}
        />
      )}

      {/* Inline Session-Only Stamp Picker */}
      {showStampModal && (
        <SessionStampModal
          title={replacingElementId ? "Change Stamp (Session Only)" : "Upload Stamp (Session Only)"}
          usedInDocument={sessionUsedStamps}
          onSelect={(asset) => {
            handleAssetChosen(asset);
            setShowStampModal(false);
          }}
          onClose={() => {
            setShowStampModal(false);
            setReplacingElementId(null);
          }}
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
                disabled={exporting}
                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={markSigned}
                disabled={exporting}
                onChange={(e) => setMarkSigned(e.target.checked)}
                className="h-4 w-4 accent-[#4F46E5]"
              />
              <span>Mark document status as Signed</span>
            </label>
            {exporting && (
              <div className="space-y-1.5 rounded-lg bg-[#4F46E5]/5 border border-[#4F46E5]/30 p-3">
                <p className="text-xs font-semibold text-[#4F46E5]">
                  Flattening {doc?.page_count || 1} page(s) into PDF...
                </p>
                <div className="w-full h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div className="h-full w-2/3 bg-[#4F46E5] rounded-full animate-pulse" />
                </div>
              </div>
            )}
            {lastSealHash && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#15803D] flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5" /> Cryptographic Seal Ready
                  </span>
                  <a
                    href={`/verify?hash=${lastSealHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#4F46E5] font-semibold hover:underline"
                  >
                    Verify →
                  </a>
                </div>
                <code className="block text-[10px] font-mono break-all text-[var(--text-secondary)]">
                  SHA-256: {lastSealHash}
                </code>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" size="sm" disabled={exporting} onClick={downloadAuditCertificate}>
                <ShieldCheck className="h-3.5 w-3.5" /> Audit Certificate
              </Button>
              <Button variant="outline" size="sm" disabled={exporting} onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print
              </Button>
              <Button variant="outline" size="sm" disabled={exporting} onClick={() => setShowExportModal(false)}>
                <X className="h-3.5 w-3.5" /> Close
              </Button>
              <Button size="sm" disabled={exporting} onClick={handleExport}>
                <Check className="h-3.5 w-3.5" /> {exporting ? "Exporting..." : "Export PDF"}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Send for Signature Modal (SignuDoc Signing Links) */}
      {showSendModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Send className="h-4 w-4 text-[#4F46E5]" /> Send Signing Links
              </h2>
              <button
                type="button"
                onClick={() => setShowSendModal(false)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sentLinks.length > 0 ? (
              <div className="space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  Share these unique links with your signers (no account required to sign):
                </p>
                <div className="space-y-2">
                  {sentLinks.map((r, i) => {
                    const link =
                      typeof window !== "undefined"
                        ? `${window.location.origin}/sign/${r.signing_token}`
                        : `/sign/${r.signing_token}`;
                    return (
                      <div key={i} className="rounded-lg border border-[var(--border-subtle)] p-2.5 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{r.name}</span>
                          <span className="text-[var(--text-muted)]">{r.email}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            readOnly
                            value={link}
                            className="h-8 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 text-[11px] font-mono"
                          />
                          <Button
                            size="sm"
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(link);
                              pushToast("Signing link copied", "success");
                            }}
                          >
                            Copy
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Button className="w-full" size="sm" onClick={() => setShowSendModal(false)}>
                  Done
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSendForSignature} className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">Signing Order</span>
                  <select
                    value={sendMode}
                    onChange={(e) => setSendMode(e.target.value as "parallel" | "sequential")}
                    className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs"
                  >
                    <option value="parallel">Parallel (any order)</option>
                    <option value="sequential">Sequential (in order)</option>
                  </select>
                </div>

                <div className="space-y-2">
                  {sendRecipients.map((r, idx) => (
                    <div key={idx} className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        placeholder={`Signer ${idx + 1} name`}
                        value={r.name}
                        onChange={(e) =>
                          setSendRecipients((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                          )
                        }
                        className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs"
                      />
                      <input
                        type="email"
                        required
                        placeholder="signer@example.com"
                        value={r.email}
                        onChange={(e) =>
                          setSendRecipients((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, email: e.target.value } : x))
                          )
                        }
                        className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSendRecipients((prev) => [...prev, { name: "", email: "" }])}
                    className="text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer"
                  >
                    + Add another signer
                  </button>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowSendModal(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit" disabled={sendingReq}>
                    <Send className="h-3.5 w-3.5" /> {sendingReq ? "Creating..." : "Create Signing Links"}
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>
      )}
      {/* Recent Documents Drawer inside Workspace */}
      {showDocsDrawer && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex justify-start"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDocsDrawer(false);
          }}
        >
          <div className="w-80 max-w-[90vw] h-full bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] p-4 flex flex-col gap-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <FolderOpen className="h-4 w-4 text-[#4F46E5]" /> Documents ({recentDocs.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowDocsDrawer(false)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2">
              {recentDocs.map((rd) => (
                <div
                  key={rd.id}
                  onClick={() => {
                    onSwitchDocument?.(rd.id);
                    setShowDocsDrawer(false);
                  }}
                  className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                    rd.id === documentId ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] hover:border-[#4F46E5]"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{rd.title}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{rd.page_count}p · {rd.status}</p>
                  </div>
                  {onTrashDocument && (
                    <button
                      type="button"
                      title="Move to Trash"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTrashDocument(rd.id);
                      }}
                      className="p-1.5 rounded text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
