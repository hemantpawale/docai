"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/utils";
import { AppShell } from "@/components/layout/AppShell";
import { Badge, Button, Card, ErrorState, PageSkeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/providers";

export default function SuperAdminPortalPage() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<"overview" | "users" | "jobs" | "audit" | "configs" | "tickets">("overview");

  const overview = useQuery({ queryKey: ["admin-overview"], queryFn: () => apiRequest<any>("/admin/overview") });
  const users = useQuery({ queryKey: ["admin-users"], enabled: tab === "users", queryFn: () => apiRequest<any>("/admin/users") });
  const jobs = useQuery({ queryKey: ["admin-jobs"], enabled: tab === "jobs", queryFn: () => apiRequest<any>("/admin/jobs") });
  const audit = useQuery({ queryKey: ["admin-audit"], enabled: tab === "audit", queryFn: () => apiRequest<any>("/admin/audit-logs") });
  const configs = useQuery({ queryKey: ["admin-configs"], enabled: tab === "configs", queryFn: () => apiRequest<any>("/admin/configs") });
  const tickets = useQuery({ queryKey: ["admin-tickets"], enabled: tab === "tickets", queryFn: () => apiRequest<any>("/admin/tickets") });

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-[#4F46E5]" /> Super Admin Portal
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Platform health, RBAC, storage & AI monitoring, failed jobs, configuration, and tickets. Private user documents remain isolated unless explicitly authorized.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-2">
          {(["overview", "users", "jobs", "audit", "configs", "tickets"] as const).map((t) => (
            <Button key={t} variant={tab === t ? "primary" : "outline"} size="sm" onClick={() => setTab(t)} className="capitalize">
              {t}
            </Button>
          ))}
        </div>

        {tab === "overview" && (
          overview.isLoading ? <PageSkeleton /> :
          overview.error ? <ErrorState message="Super Admin authorization required" /> : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Total Users</p><p className="text-2xl font-bold mt-1">{overview.data.metrics.total_users}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Organizations</p><p className="text-2xl font-bold mt-1">{overview.data.metrics.total_organizations}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Total Documents</p><p className="text-2xl font-bold mt-1">{overview.data.metrics.total_documents}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Storage Used</p><p className="text-2xl font-bold mt-1">{formatBytes(overview.data.metrics.total_storage_bytes)}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">AI Jobs Executed</p><p className="text-2xl font-bold mt-1">{overview.data.metrics.total_ai_jobs}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Failed Jobs</p><p className="text-2xl font-bold mt-1">{overview.data.metrics.failed_jobs}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Open Tickets</p><p className="text-2xl font-bold mt-1">{overview.data.metrics.open_support_tickets}</p></Card>
              <Card className="p-4"><p className="text-xs text-[var(--text-muted)]">Privacy Isolation</p><Badge variant="success">Enforced</Badge></Card>
            </div>
          )
        )}

        {tab === "users" && users.data && (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm text-left min-w-[600px]">
              <thead className="border-b border-[var(--border-subtle)] text-xs uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Docs</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {users.data.items.map((u: any) => (
                  <tr key={u.id}>
                    <td className="py-3 px-4">
                      <p className="font-medium">{u.full_name}</p>
                      <p className="text-xs text-[var(--text-muted)]">{u.email}</p>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={u.role}
                        onChange={async (e) => {
                          await apiRequest(`/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ role: e.target.value }) });
                          pushToast("Role updated", "success");
                          users.refetch();
                        }}
                        className="h-8 rounded border border-[var(--border-subtle)] px-2 text-xs bg-[var(--bg-surface)]"
                      >
                        <option value="individual">individual</option>
                        <option value="business">business</option>
                        <option value="org_admin">org_admin</option>
                        <option value="super_admin">super_admin</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-xs">{u.plan_code}</td>
                    <td className="py-3 px-4 text-xs">{u.document_count}</td>
                    <td className="py-3 px-4">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          await apiRequest(`/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !u.is_active }) });
                          users.refetch();
                        }}
                      >
                        {u.is_active ? "Active" : "Suspended"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {tab === "jobs" && jobs.data && (
          <Card className="p-5 space-y-3">
            <h2 className="font-semibold text-base">Recent AI & Export Jobs</h2>
            {[...jobs.data.ai_jobs, ...jobs.data.export_jobs].map((j: any) => (
              <div key={j.id} className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2 text-xs">
                <div>
                  <span className="font-semibold uppercase">{j.kind}</span> · {j.job_type || j.format}
                  {j.error_message && <p className="text-[#DC2626]">{j.error_message}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={j.status === "completed" ? "success" : j.status === "failed" ? "error" : "indigo"}>{j.status}</Badge>
                  {j.status === "failed" && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        await apiRequest(`/admin/jobs/${j.kind}/${j.id}/retry`, { method: "POST" });
                        jobs.refetch();
                      }}
                    >
                      Retry
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </Card>
        )}

        {tab === "audit" && audit.data && (
          <Card className="p-5 space-y-2">
            {audit.data.items.map((a: any) => (
              <div key={a.id} className="flex justify-between text-xs border-b border-[var(--border-subtle)] pb-2">
                <span><strong>{a.action}</strong> ({a.resource_type})</span>
                <span className="text-[var(--text-muted)]">{formatDate(a.created_at)}</span>
              </div>
            ))}
          </Card>
        )}

        {tab === "configs" && configs.data && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {configs.data.items.map((c: any) => (
              <Card key={c.key} className="p-4 space-y-2">
                <p className="font-semibold text-sm">{c.key}</p>
                <p className="text-xs text-[var(--text-muted)]">{c.description}</p>
                <pre className="text-xs bg-[var(--bg-subtle)] p-2.5 rounded overflow-x-auto">{JSON.stringify(c.value, null, 2)}</pre>
              </Card>
            ))}
          </div>
        )}

        {tab === "tickets" && tickets.data && (
          <div className="space-y-3">
            {tickets.data.items.map((t: any) => (
              <Card key={t.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{t.subject}</span>
                  <Badge variant={t.status === "resolved" ? "success" : "indigo"}>{t.status}</Badge>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">{t.description}</p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const reply = window.prompt("Admin response:", t.admin_response || "Resolved by DocSeal support.");
                      if (!reply) return;
                      await apiRequest(`/admin/tickets/${t.id}`, { method: "PATCH", body: JSON.stringify({ status: "resolved", admin_response: reply }) });
                      tickets.refetch();
                    }}
                  >
                    Mark Resolved
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
