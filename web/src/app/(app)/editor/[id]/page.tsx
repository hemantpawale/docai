"use client";

import React from "react";
import { useParams } from "next/navigation";
import { DocumentWorkspace } from "@/components/documents/DocumentWorkspace";

export default function EditorRoutePage() {
  const params = useParams<{ id: string }>();
  return <DocumentWorkspace initialDocId={params?.id || null} />;
}
