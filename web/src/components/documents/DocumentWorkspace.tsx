"use client";

import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import { useToast, useWorkspaceUi } from "@/components/providers";
import { useAuthStore } from "@/stores/auth-store";
import { InlineWorkspaceEditor, type RecentDocSummary } from "@/components/workspace/InlineWorkspaceEditor";

export function DocumentWorkspace({ initialDocId = null }: { initialDocId?: string | null }) {
  const { pushToast } = useToast();
  const { setWorkspaceOpen } = useWorkspaceUi();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const ensureGuestSession = useAuthStore((s) => s.ensureGuestSession);

  const [activeDocId, setActiveDocId] = useState<string | null>(initialDocId);

  useEffect(() => {
    setWorkspaceOpen(true);
    return () => setWorkspaceOpen(false);
  }, [setWorkspaceOpen]);

  const { data, refetch } = useQuery({
    queryKey: ["documents", user?.id],
    enabled: Boolean(user),
    queryFn: () => apiRequest<{ items: RecentDocSummary[] }>("/documents?limit=20&offset=0"),
  });

  const moveToTrash = async (id: string) => {
    try {
      await apiRequest(`/documents/${id}`, { method: "DELETE" });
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
      if (activeDocId === id) setActiveDocId(null);
      refetch();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  useEffect(() => {
    if (!user) ensureGuestSession();
  }, [user, ensureGuestSession]);

  return (
    <InlineWorkspaceEditor
      documentId={activeDocId}
      recentDocs={data?.items || []}
      onClose={() => {
        setActiveDocId(null);
        refetch();
      }}
      onSwitchDocument={(newId) => {
        setActiveDocId(newId);
        refetch();
      }}
      onTrashDocument={moveToTrash}
      onDocumentChanged={() => refetch()}
    />
  );
}
