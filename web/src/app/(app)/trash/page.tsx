"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/utils";
import { Button, Card, EmptyState, ErrorState, PageSkeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

export default function TrashPage() {
  const { pushToast } = useToast();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["trash-docs"],
    queryFn: () => apiRequest<{ items: Array<{ id: string; title: string; file_size_bytes: number; deleted_at: string }> }>("/documents?trash=true"),
  });

  if (isLoading) return <PageSkeleton />;
  if (error) return <ErrorState message="Failed to load trash" onRetry={() => refetch()} />;
  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Trash</h1>
        <p className="text-sm text-[var(--text-secondary)]">Recover soft-deleted documents or permanently erase them</p>
      </div>

      {items.length === 0 ? (
        <EmptyState title="Trash is empty" description="Deleted documents remain recoverable here until you permanently delete them." icon={<Trash2 className="h-6 w-6" />} />
      ) : (
        <div className="space-y-3">
          {items.map((doc) => (
            <Card key={doc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-sm">{doc.title}</p>
                <p className="text-xs text-[var(--text-muted)]">{formatBytes(doc.file_size_bytes)} · Deleted {formatDate(doc.deleted_at)}</p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await apiRequest(`/documents/${doc.id}/restore`, { method: "POST" });
                    pushToast("Document restored", "success");
                    refetch();
                  }}
                >
                  <RotateCcw className="h-4 w-4" /> Restore
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={async () => {
                    await apiRequest(`/documents/${doc.id}/permanent`, { method: "DELETE" });
                    pushToast("Permanently deleted", "info");
                    refetch();
                  }}
                >
                  Delete Forever
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
