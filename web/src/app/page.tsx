"use client";

import React from "react";
import { AppShell } from "@/components/layout/AppShell";
import UploadPage from "@/app/(app)/upload/page";

export default function HomePage() {
  return (
    <AppShell>
      <UploadPage />
    </AppShell>
  );
}
