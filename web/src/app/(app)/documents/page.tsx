"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { FileText, Search, Trash2, Upload } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge, Button, Card, EmptyState, ErrorState, PageSkeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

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

export default function DocumentsPage() {
  const { pushToast } = useToast();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["documents", statusFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      return apiRequest<{ items: DocItem[] }>(`/documents?${qs.toString()}`);
    },
  });

  const moveToTrash = async (id: string) => {
    try {
      await apiRequest(`/documents/${id}`, { method: "DELETE" });
      pushToast("Moved document to Trash", "info");
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  if (isLoading) return <PageSkeleton />;
  if (error) return <ErrorState message={error instanceof Error ? error.message : "Failed to load documents"} onRetry={() => refetch()} />;

  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Documents</h1>
          <p className="text-sm text-[var(--text-secondary)]">Manage uploaded files, drafts, and signed versions</p>
        </div>
        <Link href="/upload">
          <Button><Upload className="h-4 w-4" /> Upload Document</Button>
        </Link>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 absolute left-3 top-3 text-[var(--text-muted)]" />
          <input
            type="text"
            placeholder="Search documents..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_signature">Pending Signature</option>
          <option value="signed">Signed</option>
        </select>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No documents found"
          description="Upload a document or clear your search filter."
          icon={<FileText className="h-6 w-6" />}
          action={<Link href="/upload"><Button>Upload Document</Button></Link>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((doc) => (
            <Card key={doc.id} className="p-4 flex flex-col justify-between gap-4">
              <div className="flex gap-3">
                <div className="w-16 h-20 rounded-lg border border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center">
                  {doc.thumbnail_url ? (
                    <img src={doc.thumbnail_url} alt={doc.title} className="w-full h-full object-cover" />
                  ) : (
                    <FileText className="h-6 w-6 text-[var(--text-muted)]" />
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <Link href={`/editor/${doc.id}`} className="font-semibold text-sm hover:text-[#4F46E5] line-clamp-2">
                    {doc.title}
                  </Link>
                  <p className="text-xs text-[var(--text-muted)]">
                    {doc.page_count} page(s) · {formatBytes(doc.file_size_bytes)}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">{formatDate(doc.updated_at)}</p>
                  <div className="flex gap-1.5 pt-1">
                    <Badge variant={doc.status === "signed" ? "success" : "indigo"}>{doc.status}</Badge>
                    {doc.has_digital_signature && <Badge variant="warning">Signed PDF</Badge>}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <Link href={`/editor/${doc.id}`} className="flex-1">
                  <Button variant="primary" size="sm" className="w-full">Open Editor</Button>
                </Link>
                <Button variant="outline" size="sm" aria-label={`Trash ${doc.title}`} onClick={() => moveToTrash(doc.id)}>
                  <Trash2 className="h-4 w-4 text-[#DC2626]" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
