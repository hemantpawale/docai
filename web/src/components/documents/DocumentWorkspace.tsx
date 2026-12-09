"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Lock,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { apiRequest, ApiError, uploadWithProgress } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge, Button, Card, ErrorState, Input, PageSkeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";
import { useAuthStore } from "@/stores/auth-store";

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
  thumbnail_url?: string | null;
  updated_at: string;
}

export function DocumentWorkspace() {
  const router = useRouter();
  const { pushToast } = useToast();
  const user = useAuthStore((s) => s.user);
  const ensureGuestSession = useAuthStore((s) => s.ensureGuestSession);

  // Upload state
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([]);
  const [showPassword, setShowPassword] = useState(false);
  const [pdfPassword, setPdfPassword] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Documents list state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["documents", user?.id, statusFilter, search],
    enabled: Boolean(user),
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      return apiRequest<{ items: DocItem[] }>(`/documents?${qs.toString()}`);
    },
  });

  const startSingleUpload = async (item: UploadItem, totalQueued: number, passwordOverride?: string) => {
    const controller = new AbortController();
    setUploadItems((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, status: "uploading", progress: 5, error: undefined, controller } : x))
    );

    const fd = new FormData();
    fd.append("files", item.file);
    if (passwordOverride || pdfPassword) {
      fd.append("pdf_password", passwordOverride || pdfPassword);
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
      setUploadItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, status: "completed", progress: 100, docId } : x))
      );
      pushToast(`Uploaded ${item.file.name}`, "success");
      refetch();
      if (docId && totalQueued === 1 && res.documents.length === 1) {
        router.push(`/editor/${docId}`);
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

  const moveToTrash = async (id: string) => {
    try {
      await apiRequest(`/documents/${id}`, { method: "DELETE" });
      pushToast("Moved document to Trash", "info");
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  const docs = data?.items || [];

  return (
    <div className="space-y-3">
      {/* Compact Header + Search & Status Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-xl font-bold tracking-tight">Document</h1>
          <span className="hidden md:inline text-xs text-[var(--text-secondary)]">
            Upload, sign, stamp & export
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-56">
            <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="Search documents..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-white pl-8 pr-3 text-xs sm:text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="h-9 rounded-xl border border-[var(--border-subtle)] bg-white px-2.5 text-xs sm:text-sm"
          >
            <option value="">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="pending_signature">Pending Signature</option>
            <option value="signed">Signed</option>
          </select>
        </div>
      </div>

      {/* Single Ultra-Compact Upload Bar */}
      <Card className="p-2.5 sm:p-3 space-y-2">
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
          className={`rounded-xl border border-dashed px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row items-center justify-between gap-3 cursor-pointer transition-colors ${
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
          <div className="flex items-center gap-3 text-center sm:text-left">
            <div className="h-8 w-8 rounded-lg bg-[var(--accent-soft)] text-[#4F46E5] flex items-center justify-center shrink-0">
              <UploadCloud className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs sm:text-sm font-semibold">Drop PDF, Word, or image here — or browse</p>
              <p className="text-[11px] text-[var(--text-muted)]">
                PDF, DOCX, DOC, JPG, PNG, WEBP, TIFF · Max 50 MB
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[#4F46E5] px-2 py-1.5 rounded-lg cursor-pointer"
              title="Set password for encrypted PDFs"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Password</span>
            </button>
            <Button size="sm" onClick={() => inputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> Upload Document
            </Button>
          </div>
        </div>

        {showPassword && (
          <Input
            label="PDF unlock password"
            type="password"
            value={pdfPassword}
            onChange={(e) => setPdfPassword(e.target.value)}
            placeholder="Enter password if uploading an encrypted PDF"
          />
        )}
      </Card>

      {/* Active Upload Queue */}
      {uploadItems.length > 0 && (
        <Card className="p-4 space-y-2.5">
          <h2 className="font-semibold text-sm">Upload Queue</h2>
          {uploadItems.map((it) => (
            <div key={it.id} className="rounded-lg border border-[var(--border-subtle)] p-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium truncate">{it.file.name}</span>
                <div className="flex items-center gap-2">
                  {it.status === "uploading" && (
                    <Button variant="outline" size="sm" onClick={() => it.controller?.abort()}>
                      <XCircle className="h-4 w-4" /> Cancel
                    </Button>
                  )}
                  {(it.status === "failed" || it.status === "cancelled" || it.status === "password_required") && (
                    <Button variant="outline" size="sm" onClick={() => startSingleUpload(it, 1)}>
                      <RefreshCw className="h-4 w-4" /> Retry
                    </Button>
                  )}
                  {it.status === "completed" && it.docId && (
                    <Button size="sm" onClick={() => router.push(`/editor/${it.docId}`)}>
                      Open in Editor
                    </Button>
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
                <p className="text-xs text-[#DC2626] flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" /> {it.error}
                </p>
              )}
              {it.status === "completed" && (
                <p className="text-xs text-[#16A34A] flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Ready for signing and stamping
                </p>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* Documents List */}
      {!user || isLoading ? (
        <PageSkeleton />
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load documents"}
          onRetry={() => refetch()}
        />
      ) : docs.length === 0 ? (
        <Card className="p-8 text-center">
          <div className="h-11 w-11 rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] flex items-center justify-center mx-auto mb-3">
            <FileText className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-[var(--text-primary)]">No documents yet</p>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Drop a file into the upload box above to begin signing and stamping.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pl-3.5 pr-2">Document</th>
                  <th className="hidden sm:table-cell py-2 px-2.5">Pages</th>
                  <th className="hidden md:table-cell py-2 px-2.5">Size</th>
                  <th className="hidden sm:table-cell py-2 px-2.5">Status</th>
                  <th className="hidden lg:table-cell py-2 px-2.5">Updated</th>
                  <th className="py-2 pl-2 pr-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {docs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2 pl-3.5 pr-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-9 rounded border border-[var(--border-subtle)] bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center">
                          {doc.thumbnail_url ? (
                            <img src={doc.thumbnail_url} alt={doc.title} className="w-full h-full object-cover" />
                          ) : (
                            <FileText className="h-4 w-4 text-[var(--text-muted)]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <Link
                            href={`/editor/${doc.id}`}
                            className="font-semibold text-sm hover:text-[#4F46E5] truncate block max-w-[150px] sm:max-w-[240px] lg:max-w-[340px]"
                          >
                            {doc.title}
                          </Link>
                          <p className="sm:hidden text-[11px] text-[var(--text-muted)] truncate">
                            {doc.page_count}p · {formatBytes(doc.file_size_bytes)} · {doc.status}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {doc.page_count}
                    </td>
                    <td className="hidden md:table-cell py-2.5 px-3 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {formatBytes(doc.file_size_bytes)}
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Badge variant={doc.status === "signed" ? "success" : "indigo"}>{doc.status}</Badge>
                        {doc.has_digital_signature && <Badge variant="warning">Signed PDF</Badge>}
                      </div>
                    </td>
                    <td className="hidden lg:table-cell py-2.5 px-3 text-xs text-[var(--text-muted)] whitespace-nowrap">
                      {formatDate(doc.updated_at)}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Link href={`/editor/${doc.id}`}>
                          <Button variant="primary" size="sm">
                            <span className="sm:hidden">Open</span>
                            <span className="hidden sm:inline">Open Editor</span>
                          </Button>
                        </Link>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Trash ${doc.title}`}
                          onClick={() => moveToTrash(doc.id)}
                        >
                          <Trash2 className="h-4 w-4 text-[#DC2626]" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
