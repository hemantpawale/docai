"use client";

import React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { DocumentWorkspace } from "@/components/documents/DocumentWorkspace";

export default function HomePage() {
  return (
    <AppShell>
      <DocumentWorkspace />
    </AppShell>
  );
}
