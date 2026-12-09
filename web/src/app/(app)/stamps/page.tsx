"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, Download, Plus, Sliders, Stamp, Trash2, Upload, X } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageSkeleton } from "@/components/ui/primitives";
import { TransparencyWorkbench, type TransparentAsset } from "@/components/assets/TransparencyWorkbench";
import { useToast } from "@/components/providers";

export default function StampsPage() {
  const { pushToast } = useToast();
  const [showUpload, setShowUpload] = useState(false);
  const [inspectAsset, setInspectAsset] = useState<TransparentAsset | null>(null);
  const [name, setName] = useState("Authorized Company Seal");
  const [shape, setShape] = useState("round");
  const [category, setCategory] = useState("company");
  const [accessScope, setAccessScope] = useState("private");
  const [file, setFile] = useState<File | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [uploading, setUploading] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["stamps"],
    queryFn: () => apiRequest<{ items: TransparentAsset[] }>("/stamps"),
  });

  const submitStamp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !authorized) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", name);
      fd.append("stamp_shape", shape);
      fd.append("category", category);
      fd.append("access_scope", accessScope);
      fd.append("authorized_confirmed", "true");
      const created = await apiRequest<TransparentAsset>("/stamps/upload", { method: "POST", body: fd });
      pushToast("Stamp background removed & verified", "success");
      setShowUpload(false);
      setFile(null);
      refetch();
      setInspectAsset(created);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Stamp upload failed", "error");
    } finally {
      setUploading(false);
    }
  };

  const deleteStamp = async (id: string) => {
    await apiRequest(`/stamps/${id}`, { method: "DELETE" });
    pushToast("Stamp deleted", "info");
    refetch();
  };

  if (isLoading) return <PageSkeleton />;
  if (error) return <ErrorState message={error instanceof Error ? error.message : "Failed to load stamps"} onRetry={() => refetch()} />;

  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Stamps & Seals</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Upload authorized company seals or department stamps. Background & enclosed inner ring paper are stripped automatically while preserving ink colors.
          </p>
        </div>
        <Button onClick={() => setShowUpload(true)}>
          <Plus className="h-4 w-4" /> Upload Stamp / Seal
        </Button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No stamps yet"
          description="Upload a round, rectangular, oval, or official department stamp to extract a crisp transparent PNG."
          icon={<Stamp className="h-6 w-6" />}
          action={<Button onClick={() => setShowUpload(true)}>Upload Stamp</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((stp) => (
            <Card key={stp.id} className="p-4 space-y-3">
              <div className="h-36 rounded-xl border border-[var(--border-subtle)] transparency-checkerboard flex items-center justify-center p-3 overflow-hidden">
                <img src={stp.processed_url} alt={stp.name} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-sm truncate">{stp.name}</p>
                  <p className="text-xs text-[var(--text-muted)] capitalize">
                    {stp.stamp_shape} · {stp.category} · {stp.access_scope}
                  </p>
                </div>
                <Badge variant={stp.alpha_verified ? "success" : "warning"}>
                  {stp.alpha_verified ? "RGBA Verified" : "Review"}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Button variant="outline" size="sm" onClick={() => setInspectAsset(stp)}>
                  <Sliders className="h-3.5 w-3.5" /> Inspect BG
                </Button>
                <a href={stp.processed_url} download={`${stp.name}.png`} className="inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] h-9 px-2.5 hover:bg-[var(--bg-subtle)]" aria-label="Download transparent stamp">
                  <Download className="h-3.5 w-3.5" />
                </a>
                <Button variant="ghost" size="sm" onClick={() => deleteStamp(stp.id)} aria-label={`Delete ${stp.name}`}>
                  <Trash2 className="h-3.5 w-3.5 text-[#DC2626]" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {showUpload && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <Card className="w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Upload Authorized Stamp / Seal</h2>
              <button type="button" onClick={() => setShowUpload(false)} className="p-2 rounded-lg hover:bg-[var(--bg-subtle)]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={submitStamp} className="space-y-4">
              <Input label="Stamp name" required value={name} onChange={(e) => setName(e.target.value)} />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium block mb-1">Shape</label>
                  <select value={shape} onChange={(e) => setShape(e.target.value)} className="h-10 w-full rounded-lg border border-[var(--border-subtle)] px-3 text-sm bg-[var(--bg-surface)]">
                    <option value="round">Round Stamp</option>
                    <option value="rectangular">Rectangular</option>
                    <option value="oval">Oval Stamp</option>
                    <option value="company_seal">Company Seal</option>
                    <option value="department">Department Stamp</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">Category</label>
                  <Input value={category} onChange={(e) => setCategory(e.target.value)} />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium block mb-1">Access Scope</label>
                <select value={accessScope} onChange={(e) => setAccessScope(e.target.value)} className="h-10 w-full rounded-lg border border-[var(--border-subtle)] px-3 text-sm bg-[var(--bg-surface)]">
                  <option value="private">Private (Only Me)</option>
                  <option value="organization">Organization Library</option>
                </select>
              </div>
              <label className="block rounded-xl border-2 border-dashed border-[var(--border-subtle)] p-5 text-center cursor-pointer hover:border-[#4F46E5]">
                <input type="file" accept="image/png,image/jpeg,image/webp" capture="environment" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                <div className="flex justify-center gap-2 text-[#4F46E5] mb-1">
                  <Upload className="h-5 w-5" />
                  <Camera className="h-5 w-5" />
                </div>
                <p className="text-sm font-medium">{file ? file.name : "Upload stamp PNG/JPG/WEBP or capture via camera"}</p>
              </label>
              <label className="flex items-start gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#4F46E5]" />
                <span>I confirm this is an authorized personal/company stamp and no generative AI will be used to fabricate official seal details.</span>
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="outline" type="button" onClick={() => setShowUpload(false)}>Cancel</Button>
                <Button type="submit" disabled={uploading || !file || !authorized}>
                  {uploading ? "Extracting Transparency..." : "Upload & Process"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {inspectAsset && (
        <TransparencyWorkbench
          asset={inspectAsset}
          kind="stamps"
          onUpdated={(u) => {
            setInspectAsset(u);
            refetch();
          }}
          onClose={() => setInspectAsset(null)}
        />
      )}
    </div>
  );
}
