"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, RefreshCw, UploadCloud, XCircle } from "lucide-react";
import { uploadWithProgress, ApiError } from "@/lib/api";
import { Button, Card, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

interface UploadItem {
  id: string;
  file: File;
  progress: number;
  status: "queued" | "uploading" | "completed" | "failed" | "cancelled" | "password_required";
  error?: string;
  docId?: string;
  controller?: AbortController;
}

export default function UploadPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [pdfPassword, setPdfPassword] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const startSingleUpload = async (item: UploadItem, passwordOverride?: string) => {
    const controller = new AbortController();
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: "uploading", progress: 5, error: undefined, controller } : x)));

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
          setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, progress: pct } : x)));
        },
        controller.signal
      );
      if (res.warnings?.length) {
        pushToast(res.warnings[0].message, "info");
      }
      const docId = res.documents[0]?.id;
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id ? { ...x, status: "completed", progress: 100, docId } : x
        )
      );
      pushToast(`Uploaded ${item.file.name}`, "success");
      if (docId && res.documents.length === 1) {
        router.push(`/editor/${docId}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "ABORTED") {
        setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: "cancelled", error: "Cancelled" } : x)));
      } else if (err instanceof ApiError && err.code === "PDF_PASSWORD_REQUIRED") {
        setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: "password_required", error: err.message } : x)));
      } else {
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, status: "failed", error: err instanceof Error ? err.message : "Upload failed" } : x
          )
        );
      }
    }
  };

  const enqueueFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    const added: UploadItem[] = Array.from(fileList).map((file) => ({
      id: Math.random().toString(36).slice(2),
      file,
      progress: 0,
      status: "queued",
    }));
    setItems((prev) => [...added, ...prev]);
    added.forEach((it) => startSingleUpload(it));
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Upload Document</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Supports PDF, DOCX, DOC, JPG, JPEG, PNG, WEBP, and TIFF. Originals remain preserved while non-PDF files convert cleanly for editing.
        </p>
      </div>

      <Card className="p-6 space-y-4">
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
          className={`rounded-xl border-2 border-dashed p-8 sm:p-12 text-center cursor-pointer transition-colors ${
            dragging ? "border-[#4F46E5] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] hover:border-[#4F46E5]"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.webp,.tif,.tiff"
            className="hidden"
            onChange={(e) => enqueueFiles(e.target.files)}
          />
          <UploadCloud className="h-10 w-10 mx-auto text-[#4F46E5] mb-3" />
          <p className="text-base font-semibold">Drag and drop files here, or click to browse</p>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Validated by file signature & security scanner · Max 50 MB per file · Single & batch upload supported
          </p>
        </div>

        <Input
          label="Optional PDF unlock password (for password-protected PDFs)"
          type="password"
          value={pdfPassword}
          onChange={(e) => setPdfPassword(e.target.value)}
          placeholder="Leave blank unless uploading an encrypted PDF"
        />
      </Card>

      {items.length > 0 && (
        <Card className="p-5 space-y-3">
          <h2 className="font-semibold text-base">Upload Queue</h2>
          {items.map((it) => (
            <div key={it.id} className="rounded-lg border border-[var(--border-subtle)] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium truncate">{it.file.name}</span>
                <div className="flex items-center gap-2">
                  {it.status === "uploading" && (
                    <Button variant="outline" size="sm" onClick={() => it.controller?.abort()}>
                      <XCircle className="h-4 w-4" /> Cancel
                    </Button>
                  )}
                  {(it.status === "failed" || it.status === "cancelled" || it.status === "password_required") && (
                    <Button variant="outline" size="sm" onClick={() => startSingleUpload(it)}>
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
              <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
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
    </div>
  );
}
