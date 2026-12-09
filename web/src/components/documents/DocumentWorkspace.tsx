"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  FileText,
  Lock,
  MoreVertical,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { apiRequest, ApiError, uploadWithProgress } from "@/lib/api";
import { formatBytes, formatDate, formatRelativeTime } from "@/lib/utils";
import { Badge, Button, Card, ErrorState, Input, PageSkeleton } from "@/components/ui/primitives";
import { useToast, useWorkspaceUi } from "@/components/providers";
import { useAuthStore } from "@/stores/auth-store";
import { InlineWorkspaceEditor } from "@/components/workspace/InlineWorkspaceEditor";

interface UploadItem {
  id: string;
  file: File;
  progress: number;
  status: "queued" | "uploading" | "completed" | "failed" | "cancelled" | "password_required";
  error?: string;
  docId?: string;
  controller?: AbortController;
}

interface DocItem {
  id: string;
  title: string;
  original_filename: string;
  file_size_bytes: number;
  status: string;
  page_count: number;
  has_digital_signature: boolean;
  is_password_protected?: boolean;
  thumbnail_url?: string | null;
  updated_at: string;
}

const PAGE_SIZE = 20;

export function DocumentWorkspace({ initialDocId = null }: { initialDocId?: string | null }) {
  const { pushToast } = useToast();
  const { setWorkspaceOpen } = useWorkspaceUi();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const ensureGuestSession = useAuthStore((s) => s.ensureGuestSession);

  // Active inline workspace document ID (no separate editing route needed)
  const [activeDocId, setActiveDocId] = useState<string | null>(initialDocId);
  const [menuDocId, setMenuDocId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [mobileSelectMode, setMobileSelectMode] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setWorkspaceOpen(Boolean(activeDocId));
    return () => setWorkspaceOpen(false);
  }, [activeDocId, setWorkspaceOpen]);

  // Upload state
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([]);
  const [showPassword, setShowPassword] = useState(false);
  const [docPassword, setDocPassword] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Documents list state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [offset, setOffset] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Password unlock modal
  const [unlockTarget, setUnlockTarget] = useState<{ id: string; mode: "open" | "export" } | null>(null);
  const [unlockPass, setUnlockPass] = useState("");
  const [unlockedIds, setUnlockedIds] = useState<Set<string>>(() => new Set());

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["documents", user?.id, statusFilter, search, offset],
    enabled: Boolean(user),
    queryFn: () => {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (statusFilter) qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      return apiRequest<{ items: DocItem[]; pagination: { total: number; limit: number; offset: number; has_more: boolean } }>(
        `/documents?${qs.toString()}`
      );
    },
  });

  const startSingleUpload = async (item: UploadItem, totalQueued: number) => {
    const controller = new AbortController();
    setUploadItems((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, status: "uploading", progress: 5, error: undefined, controller } : x))
    );

    const fd = new FormData();
    fd.append("files", item.file);
    if (docPassword.trim()) {
      fd.append("pdf_password", docPassword.trim());
      fd.append("doc_password", docPassword.trim());
    }
    fd.append("allow_duplicate", "true");

    try {
      const res = await uploadWithProgress<{ documents: Array<{ id: string }>; warnings: Array<{ message: string }> }>(
        "/documents/upload",
        fd,
        (pct) => {
          setUploadItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, progress: pct } : x)));
        },
        controller.signal
      );
      if (res.warnings?.length) {
        pushToast(res.warnings[0].message, "info");
      }
      const docId = res.documents[0]?.id;
      setUploadItems((prev) => prev.filter((x) => x.id !== item.id));
      pushToast(`Uploaded ${item.file.name}`, "success");
      refetch();
      if (docId && totalQueued === 1 && res.documents.length === 1) {
        if (docPassword.trim()) {
          setUnlockedIds((prev) => new Set(prev).add(docId));
        }
        setActiveDocId(docId);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "ABORTED") {
        setUploadItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: "cancelled", error: "Cancelled" } : x)));
      } else if (err instanceof ApiError && err.code === "PDF_PASSWORD_REQUIRED") {
        setShowPassword(true);
        setUploadItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, status: "password_required", error: err.message } : x))
        );
      } else {
        setUploadItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, status: "failed", error: err instanceof Error ? err.message : "Upload failed" }
              : x
          )
        );
      }
    }
  };

  const enqueueFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (!useAuthStore.getState().user) {
      await ensureGuestSession();
    }
    const added: UploadItem[] = files.map((file) => ({
      id: Math.random().toString(36).slice(2),
      file,
      progress: 0,
      status: "queued",
    }));
    setUploadItems((prev) => [...added, ...prev]);
    added.forEach((it) => startSingleUpload(it, added.length));
  };

  const openDocument = (doc: DocItem) => {
    if (doc.is_password_protected && !unlockedIds.has(doc.id)) {
      setUnlockPass("");
      setUnlockTarget({ id: doc.id, mode: "open" });
      return;
    }
    setActiveDocId(doc.id);
  };

  const quickExportDocument = async (doc: DocItem) => {
    if (doc.is_password_protected && !unlockedIds.has(doc.id)) {
      setUnlockPass("");
      setUnlockTarget({ id: doc.id, mode: "export" });
      return;
    }
    try {
      const res = await apiRequest<{ download_url: string }>(`/documents/${doc.id}/export`, {
        method: "POST",
        body: JSON.stringify({ flattened: false, export_format: "pdf", acknowledge_digital_signature_warning: true }),
      });
      window.open(res.download_url, "_blank", "noopener,noreferrer");
      pushToast("Document exported", "success");
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Export failed", "error");
    }
  };

  const submitUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTarget || !unlockPass.trim()) return;
    try {
      await apiRequest(`/documents/${unlockTarget.id}/unlock`, {
        method: "POST",
        body: JSON.stringify({ password: unlockPass.trim() }),
      });
      setUnlockedIds((prev) => new Set(prev).add(unlockTarget.id));
      const target = unlockTarget;
      setUnlockTarget(null);
      if (target.mode === "open") {
        setActiveDocId(target.id);
      } else {
        const res = await apiRequest<{ download_url: string }>(`/documents/${target.id}/export`, {
          method: "POST",
          body: JSON.stringify({ flattened: false, export_format: "pdf", acknowledge_digital_signature_warning: true }),
        });
        window.open(res.download_url, "_blank", "noopener,noreferrer");
        pushToast("Document exported", "success");
        refetch();
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Invalid password", "error");
    }
  };

  const moveToTrash = async (id: string) => {
    try {
      await apiRequest(`/documents/${id}`, { method: "DELETE" });
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      setMenuDocId(null);
      queryClient.invalidateQueries({ queryKey: ["trash-docs"] });
      pushToast("Moved to Trash", "info", {
        label: "Undo",
        onClick: async () => {
          await apiRequest(`/documents/${id}/restore`, { method: "POST" });
          queryClient.invalidateQueries({ queryKey: ["trash-docs"] });
          pushToast("Document restored", "success");
          refetch();
        },
      });
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  const duplicateDoc = async (doc: DocItem) => {
    setMenuDocId(null);
    try {
      await apiRequest(`/documents/${doc.id}/duplicate`, { method: "POST" });
      pushToast("Document duplicated", "success");
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Duplicate failed", "error");
    }
  };

  const submitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameTitle.trim()) return;
    try {
      await apiRequest(`/documents/${renameTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: renameTitle.trim() }),
      });
      setRenameTarget(null);
      pushToast("Document renamed", "success");
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Rename failed", "error");
    }
  };

  const bulkMoveToTrash = async () => {
    if (selectedIds.length === 0) return;
    try {
      await apiRequest("/documents/bulk-trash", {
        method: "POST",
        body: JSON.stringify({ document_ids: selectedIds }),
      });
      queryClient.invalidateQueries({ queryKey: ["trash-docs"] });
      pushToast(`Moved ${selectedIds.length} document(s) to Trash`, "info");
      setSelectedIds([]);
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Bulk delete failed", "error");
    }
  };

  // Single-screen Inline Workspace view under the same 56px top nav bar
  if (activeDocId) {
    return (
      <InlineWorkspaceEditor
        documentId={activeDocId}
        onClose={() => {
          setActiveDocId(null);
          refetch();
        }}
        onDocumentChanged={() => refetch()}
      />
    );
  }

  const docs = data?.items || [];
  const total = data?.pagination?.total ?? docs.length;
  const allChecked = docs.length > 0 && docs.every((d) => selectedIds.includes(d.id));

  return (
    <div className="space-y-2.5">
      {/* One-Line Header: Title + Subtitle + Search + Status Filter + Icon-Only Upload */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="text-xl font-bold tracking-tight shrink-0">Documents</h1>
          <span className="text-xs text-[var(--text-secondary)] truncate">
            Upload, sign, stamp & export in one workspace
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.length > 0 && (
            <Button variant="danger" size="sm" onClick={bulkMoveToTrash} title="Move selected to Trash">
              <Trash2 className="h-3.5 w-3.5" />
              <span>Trash ({selectedIds.length})</span>
            </Button>
          )}
          <div className="relative flex-1 sm:w-52">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="Search documents..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-2.5 text-xs sm:text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
            aria-label="Filter by status"
            className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs sm:text-sm"
          >
            <option value="">All</option>
            <option value="draft">Draft</option>
            <option value="signed">Signed</option>
            <option value="exported">Exported</option>
          </select>
          <button
            type="button"
            title="Upload document"
            aria-label="Upload document"
            onClick={() => inputRef.current?.click()}
            className="h-9 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>Upload</span>
          </button>
        </div>
      </div>

      {/* Collapsible Upload Dropzone (slim single row when documents exist) */}
      <Card className={docs.length > 0 ? "px-3 py-2 space-y-2" : "p-4 space-y-2.5"}>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            enqueueFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className={`rounded-lg border border-dashed flex items-center justify-between gap-3 cursor-pointer transition-colors ${
            docs.length > 0 ? "px-3 py-1.5" : "px-4 py-4"
          } ${
            dragging ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] hover:border-[#4F46E5]"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.webp,.tif,.tiff"
            className="hidden"
            onChange={(e) => {
              enqueueFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="flex items-center gap-2.5 min-w-0">
            <UploadCloud className="h-4 w-4 text-[#4F46E5] shrink-0" />
            <p className="text-xs font-medium truncate">
              Drop PDF, DOCX, DOC, JPG, PNG, WEBP, or TIFF (max 50 MB) — or click to upload
            </p>
          </div>
          <button
            type="button"
            title="Password-protect document"
            aria-label="Toggle password protection"
            onClick={(e) => {
              e.stopPropagation();
              setShowPassword((v) => !v);
            }}
            className={`h-7 w-7 rounded border inline-flex items-center justify-center shrink-0 cursor-pointer ${
              showPassword || docPassword
                ? "border-[#4F46E5] bg-[var(--accent-soft)] text-[#4F46E5]"
                : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
          </button>
        </div>

        {showPassword && (
          <Input
            label="Optional document password"
            type="password"
            value={docPassword}
            onChange={(e) => setDocPassword(e.target.value)}
            placeholder="Protect document or unlock encrypted PDF"
          />
        )}
      </Card>

      {/* Active Upload Queue */}
      {uploadItems.length > 0 && (
        <Card className="p-3 space-y-2">
          {uploadItems.map((it) => (
            <div key={it.id} className="space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium truncate">{it.file.name}</span>
                <div className="flex items-center gap-1.5">
                  {it.status === "uploading" && (
                    <button
                      type="button"
                      title="Cancel upload"
                      onClick={() => it.controller?.abort()}
                      className="text-[var(--text-secondary)] hover:text-[#DC2626] cursor-pointer"
                    >
                      <XCircle className="h-4 w-4" />
                    </button>
                  )}
                  {(it.status === "failed" || it.status === "cancelled" || it.status === "password_required") && (
                    <button
                      type="button"
                      title="Retry upload"
                      onClick={() => startSingleUpload(it, 1)}
                      className="text-[#4F46E5] cursor-pointer"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className={`h-full transition-all ${it.status === "failed" ? "bg-[#DC2626]" : "bg-[#4F46E5]"}`}
                  style={{ width: `${it.progress}%` }}
                />
              </div>
              {it.error && (
                <p className="text-[11px] text-[#DC2626] flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" /> {it.error}
                </p>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* Compact Documents Table */}
      {!user || isLoading ? (
        <PageSkeleton />
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load documents"}
          onRetry={() => refetch()}
        />
      ) : docs.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <div className="h-10 w-10 rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] flex items-center justify-center mx-auto">
            <FileText className="h-5 w-5" />
          </div>
          <p className="text-sm text-[var(--text-secondary)]">No documents yet — upload a file to start editing.</p>
          <Button size="sm" onClick={() => inputRef.current?.click()}>
            <Upload className="h-4 w-4" /> Upload document
          </Button>
        </Card>
      ) : (
        <Card className="overflow-visible">
          {/* Mobile Card List (< 768px) with long-press multi-select and labeled actions */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {docs.map((doc) => {
              const checked = selectedIds.includes(doc.id);
              const menuOpen = menuDocId === doc.id;
              return (
                <div
                  key={doc.id}
                  onPointerDown={() => {
                    longPressTimerRef.current = window.setTimeout(() => {
                      setMobileSelectMode(true);
                      setSelectedIds((prev) => (prev.includes(doc.id) ? prev : [...prev, doc.id]));
                    }, 500);
                  }}
                  onPointerUp={() => {
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                  }}
                  onPointerLeave={() => {
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                  }}
                  onClick={() => {
                    if (mobileSelectMode) {
                      setSelectedIds((prev) =>
                        prev.includes(doc.id) ? prev.filter((x) => x !== doc.id) : [...prev, doc.id]
                      );
                    } else {
                      openDocument(doc);
                    }
                  }}
                  className="p-3 space-y-2.5 active:bg-[var(--bg-subtle)]/50 cursor-pointer"
                >
                  <div className="flex items-start gap-3">
                    {mobileSelectMode && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${doc.title}`}
                        checked={checked}
                        onChange={() => {}}
                        className="mt-2 h-5 w-5 accent-[#4F46E5]"
                      />
                    )}
                    <div className="w-10 h-12 rounded border border-[var(--border-subtle)] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                      {doc.thumbnail_url ? (
                        <img src={doc.thumbnail_url} alt={doc.title} className="w-full h-full object-cover" />
                      ) : (
                        <FileText className="h-4 w-4 text-[var(--text-muted)]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm truncate">
                        {doc.is_password_protected && <Lock className="inline h-3 w-3 mr-1 text-amber-600" />}
                        {doc.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-[var(--text-muted)]">
                        <Badge variant={doc.status === "signed" || doc.status === "exported" ? "success" : "indigo"}>
                          {doc.status}
                        </Badge>
                        <span>{doc.page_count}p</span>
                        <span>·</span>
                        <span>{formatBytes(doc.file_size_bytes)}</span>
                        <span>·</span>
                        <span>{formatRelativeTime(doc.updated_at)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => openDocument(doc)}
                      aria-label={`Edit ${doc.title}`}
                      className="min-h-[44px] rounded-lg border border-[var(--border-subtle)] flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[#4F46E5]"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[#4F46E5]" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => quickExportDocument(doc)}
                      aria-label={`Export ${doc.title}`}
                      className="min-h-[44px] rounded-lg border border-[var(--border-subtle)] flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[#4F46E5]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMenuDocId(menuOpen ? null : doc.id)}
                      aria-label={`More actions for ${doc.title}`}
                      className="min-h-[44px] rounded-lg border border-[var(--border-subtle)] flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--text-primary)]"
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                      <span>More</span>
                    </button>
                    {menuOpen && (
                      <div className="absolute right-0 top-12 z-30 w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg p-1.5 space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuDocId(null);
                            setRenameTarget({ id: doc.id, title: doc.title });
                            setRenameTitle(doc.title);
                          }}
                          className="w-full min-h-[44px] px-2.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--bg-subtle)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateDoc(doc)}
                          className="w-full min-h-[44px] px-2.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--bg-subtle)]"
                        >
                          <Copy className="h-3.5 w-3.5" /> Duplicate
                        </button>
                        <button
                          type="button"
                          onClick={() => moveToTrash(doc.id)}
                          className="w-full min-h-[44px] px-2.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Move to Trash
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Dense Table (>= 768px) */}
          <div className="hidden md:block w-full overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pl-3 pr-1 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all documents"
                      checked={allChecked}
                      onChange={(e) => setSelectedIds(e.target.checked ? docs.map((d) => d.id) : [])}
                      className="h-3.5 w-3.5 accent-[#4F46E5] cursor-pointer"
                    />
                  </th>
                  <th className="py-2 px-2">Document</th>
                  <th className="py-2 px-2">Pages</th>
                  <th className="py-2 px-2">Size</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Updated</th>
                  <th className="py-2 pl-2 pr-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {docs.map((doc) => {
                  const checked = selectedIds.includes(doc.id);
                  const menuOpen = menuDocId === doc.id;
                  return (
                    <tr
                      key={doc.id}
                      onClick={() => openDocument(doc)}
                      className="hover:bg-[var(--bg-subtle)]/50 transition-colors cursor-pointer"
                    >
                      <td className="py-1.5 pl-3 pr-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${doc.title}`}
                          checked={checked}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, doc.id] : prev.filter((x) => x !== doc.id)
                            )
                          }
                          className="h-3.5 w-3.5 accent-[#4F46E5] cursor-pointer"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-9 rounded border border-[var(--border-subtle)] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                            {doc.thumbnail_url ? (
                              <img src={doc.thumbnail_url} alt={doc.title} className="w-full h-full object-cover" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            )}
                          </div>
                          <span className="font-semibold text-sm truncate block max-w-[260px] lg:max-w-[340px]">
                            {doc.is_password_protected && <Lock className="inline h-3 w-3 mr-1 text-amber-600" />}
                            {doc.title}
                          </span>
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-xs text-[var(--text-secondary)]">{doc.page_count}</td>
                      <td className="py-1.5 px-2 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                        {formatBytes(doc.file_size_bytes)}
                      </td>
                      <td className="py-1.5 px-2 whitespace-nowrap">
                        <Badge variant={doc.status === "signed" || doc.status === "exported" ? "success" : "indigo"}>
                          {doc.status}
                        </Badge>
                      </td>
                      <td
                        className="py-1.5 px-2 text-xs text-[var(--text-muted)] whitespace-nowrap"
                        title={formatDate(doc.updated_at)}
                      >
                        {formatRelativeTime(doc.updated_at)}
                      </td>
                      <td className="py-1.5 pl-2 pr-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1 relative">
                          <button
                            type="button"
                            title="Edit document"
                            aria-label={`Edit ${doc.title}`}
                            onClick={() => openDocument(doc)}
                            className="h-8 w-8 rounded-lg border border-[var(--border-subtle)] inline-flex items-center justify-center text-[var(--text-secondary)] hover:text-[#4F46E5] hover:border-[#4F46E5] cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Export PDF"
                            aria-label={`Export ${doc.title}`}
                            onClick={() => quickExportDocument(doc)}
                            className="h-8 w-8 rounded-lg border border-[var(--border-subtle)] inline-flex items-center justify-center text-[var(--text-secondary)] hover:text-[#4F46E5] hover:border-[#4F46E5] cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="More actions"
                            aria-label={`More actions for ${doc.title}`}
                            onClick={() => setMenuDocId(menuOpen ? null : doc.id)}
                            className="h-8 w-8 rounded-lg border border-[var(--border-subtle)] inline-flex items-center justify-center text-[var(--text-secondary)] hover:text-[#4F46E5] hover:border-[#4F46E5] cursor-pointer"
                          >
                            <MoreVertical className="h-3.5 w-3.5" />
                          </button>
                          {menuOpen && (
                            <div className="absolute right-0 top-9 z-30 w-40 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg p-1 text-left">
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuDocId(null);
                                  setRenameTarget({ id: doc.id, title: doc.title });
                                  setRenameTitle(doc.title);
                                }}
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 hover:bg-[var(--bg-subtle)] cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" /> Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => duplicateDoc(doc)}
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 hover:bg-[var(--bg-subtle)] cursor-pointer"
                              >
                                <Copy className="h-3.5 w-3.5" /> Duplicate
                              </button>
                              <button
                                type="button"
                                onClick={() => moveToTrash(doc.id)}
                                className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Move to Trash
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {total > PAGE_SIZE && (
            <div className="px-3 py-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>
                Showing {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Previous page"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  className="h-7 w-7 rounded border border-[var(--border-subtle)] inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  title="Next page"
                  disabled={!data?.pagination?.has_more}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                  className="h-7 w-7 rounded border border-[var(--border-subtle)] inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Edit3 className="h-4 w-4 text-[#4F46E5]" /> Rename Document
            </h2>
            <form onSubmit={submitRename} className="space-y-3">
              <Input
                label="Document name"
                required
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" type="button" onClick={() => setRenameTarget(null)}>
                  Cancel
                </Button>
                <Button size="sm" type="submit">
                  Save Name
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* Password Unlock Prompt */}
      {unlockTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#4F46E5]" /> Password Required
            </h2>
            <form onSubmit={submitUnlock} className="space-y-3">
              <Input
                label="Enter document password"
                type="password"
                required
                value={unlockPass}
                onChange={(e) => setUnlockPass(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" type="button" onClick={() => setUnlockTarget(null)}>
                  Cancel
                </Button>
                <Button size="sm" type="submit">
                  Unlock
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
