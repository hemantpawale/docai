"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, RotateCcw, Trash2, XCircle } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge, Button, Card, ErrorState, PageSkeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

interface TrashDoc {
  id: string;
  title: string;
  file_size_bytes: number;
  thumbnail_url?: string | null;
  deleted_at: string;
  days_remaining?: number | null;
}

export default function TrashPage() {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [confirmPermanentId, setConfirmPermanentId] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["trash-docs"],
    queryFn: () => apiRequest<{ items: TrashDoc[] }>("/documents?trash=true"),
  });

  if (isLoading) return <PageSkeleton />;
  if (error) return <ErrorState message="Failed to load trash" onRetry={() => refetch()} />;
  const items = data?.items || [];

  const handleEmptyTrash = async () => {
    setBusy(true);
    try {
      await apiRequest("/documents/trash/empty", { method: "POST" });
      pushToast("Trash emptied", "info");
      setConfirmEmpty(false);
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to empty trash", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async (id: string) => {
    setBusy(true);
    try {
      await apiRequest(`/documents/${id}/permanent`, { method: "DELETE" });
      pushToast("Permanently deleted", "info");
      setConfirmPermanentId(null);
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to delete", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-xl font-bold tracking-tight">Trash</h1>
          <span className="text-xs text-[var(--text-secondary)]">
            Auto-purged after 30 days
          </span>
        </div>
        {items.length > 0 && (
          <Button
            variant="danger"
            size="sm"
            onClick={() => setConfirmEmpty(true)}
            title="Empty Trash"
            aria-label="Empty Trash"
          >
            <Trash2 className="h-4 w-4" />
            <span className="hidden sm:inline">Empty Trash</span>
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <Card className="p-8 text-center space-y-2">
          <div className="h-10 w-10 rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] flex items-center justify-center mx-auto">
            <Trash2 className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text-secondary)]">Trash is empty</p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pl-3.5 pr-2">Document</th>
                  <th className="hidden sm:table-cell py-2 px-2.5">Size</th>
                  <th className="hidden md:table-cell py-2 px-2.5">Deleted</th>
                  <th className="py-2 px-2.5">Remaining</th>
                  <th className="py-2 pl-2 pr-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((doc) => (
                  <tr key={doc.id} className="hover:bg-[var(--bg-subtle)]/40">
                    <td className="py-2 pl-3.5 pr-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-9 rounded border border-[var(--border-subtle)] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                          {doc.thumbnail_url ? (
                            <img src={doc.thumbnail_url} alt={doc.title} className="w-full h-full object-cover" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          )}
                        </div>
                        <span className="font-semibold text-sm truncate max-w-[140px] sm:max-w-[280px]">
                          {doc.title}
                        </span>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-2 px-2.5 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                      {formatBytes(doc.file_size_bytes)}
                    </td>
                    <td className="hidden md:table-cell py-2 px-2.5 text-xs text-[var(--text-muted)] whitespace-nowrap">
                      {formatDate(doc.deleted_at)}
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <Badge variant="warning">{doc.days_remaining ?? 30}d left</Badge>
                    </td>
                    <td className="py-2 pl-2 pr-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Restore document"
                          aria-label={`Restore ${doc.title}`}
                          onClick={async () => {
                            await apiRequest(`/documents/${doc.id}/restore`, { method: "POST" });
                            queryClient.invalidateQueries({ queryKey: ["documents"] });
                            pushToast("Document restored", "success");
                            refetch();
                          }}
                          className="min-h-[36px] sm:h-8 px-2 sm:px-0 sm:w-8 rounded-lg border border-[var(--border-subtle)] inline-flex items-center justify-center gap-1 text-xs font-medium text-[#16A34A] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                        >
                          <RotateCcw className="h-4 w-4 shrink-0" />
                          <span className="sm:hidden">Restore</span>
                        </button>
                        <button
                          type="button"
                          title="Delete permanently"
                          aria-label={`Delete ${doc.title} permanently`}
                          onClick={() => setConfirmPermanentId(doc.id)}
                          className="min-h-[36px] sm:h-8 px-2 sm:px-0 sm:w-8 rounded-lg border border-[var(--border-subtle)] inline-flex items-center justify-center gap-1 text-xs font-medium text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <XCircle className="h-4 w-4 shrink-0" />
                          <span className="sm:hidden">Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {confirmPermanentId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h2 className="text-base font-bold">Delete permanently?</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              This action cannot be undone. The document and all its versions will be permanently erased.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setConfirmPermanentId(null)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" disabled={busy} onClick={() => handlePermanentDelete(confirmPermanentId)}>
                <XCircle className="h-3.5 w-3.5" /> Delete Forever
              </Button>
            </div>
          </Card>
        </div>
      )}

      {confirmEmpty && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h2 className="text-base font-bold">Empty Trash?</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Permanently delete all {items.length} document(s) in Trash? This cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setConfirmEmpty(false)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" disabled={busy} onClick={handleEmptyTrash}>
                <Trash2 className="h-3.5 w-3.5" /> Empty Trash
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
