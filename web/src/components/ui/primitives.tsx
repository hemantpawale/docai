"use client";

import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { AlertCircle, FileText, Inbox, RefreshCw } from "lucide-react";

export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}) {
  const variants = {
    primary: "bg-[#4F46E5] text-white hover:bg-[#4338CA] border-transparent shadow-sm",
    secondary: "bg-[#0F172A] text-white hover:bg-slate-800 border-transparent",
    outline: "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]",
    ghost: "bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-subtle)]",
    danger: "bg-[#DC2626] text-white hover:bg-red-700 border-transparent",
  };
  const sizes = {
    sm: "h-9 px-3 text-xs",
    md: "h-10 px-4 text-sm",
    lg: "h-11 px-5 text-base",
  };
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-xl border font-medium transition-all active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none cursor-pointer min-h-[36px]",
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xs", className)}>
      {children}
    </div>
  );
}

export function Input({
  label,
  error,
  className,
  id,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }) {
  const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, "-") : undefined);
  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="text-sm font-medium text-[var(--text-primary)]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={cn(
          "h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[#4F46E5] focus:outline-none",
          error && "border-[#DC2626]",
          className
        )}
        {...props}
      />
      {error && <span className="text-xs text-[#DC2626]">{error}</span>}
    </div>
  );
}

export function Badge({
  variant = "neutral",
  children,
}: {
  variant?: "neutral" | "indigo" | "success" | "error" | "warning";
  children: React.ReactNode;
}) {
  const cls = {
    neutral: "bg-slate-700 text-white",
    indigo: "bg-[#4338CA] text-white",
    success: "bg-[#15803D] text-white",
    error: "bg-[#B91C1C] text-white",
    warning: "bg-[#B45309] text-white",
  };
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize shadow-2xs", cls[variant])}>
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <Card className="p-8 sm:p-12 text-center flex flex-col items-center justify-center gap-3">
      <div className="h-12 w-12 rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] flex items-center justify-center">
        {icon || <Inbox className="h-6 w-6" />}
      </div>
      <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="text-sm text-[var(--text-secondary)] max-w-md">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </Card>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="p-6 border-red-200 dark:border-red-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 text-[#DC2626] shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-semibold text-[var(--text-primary)]">Could not load data</p>
          <p className="text-sm text-[var(--text-secondary)]">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" /> Retry
        </Button>
      )}
    </Card>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 w-48 rounded-lg bg-[var(--bg-subtle)]" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 rounded-xl bg-[var(--bg-subtle)]" />
        ))}
      </div>
      <div className="h-64 rounded-xl bg-[var(--bg-subtle)]" />
    </div>
  );
}

export function DocumentThumb({
  src,
  alt,
  className = "w-7 h-9",
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      className={cn(
        "rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] overflow-hidden shrink-0 flex items-center justify-center",
        className
      )}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          onError={() => setFailed(true)}
          className="w-full h-full object-cover bg-white"
        />
      ) : (
        <FileText className="h-4 w-4 text-[#4F46E5]" />
      )}
    </div>
  );
}
