import React from "react";
import { cn } from "@/lib/utils";

interface DocSignLogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  className?: string;
}

export function DocSignLogo({ size = "sm", showWordmark = true, className }: DocSignLogoProps) {
  const boxClass =
    size === "lg" ? "h-11 w-11 rounded-xl" : size === "md" ? "h-9 w-9 rounded-xl" : "h-7 w-7 rounded-lg";
  const textClass =
    size === "lg" ? "text-xl font-bold" : size === "md" ? "text-base font-bold" : "text-sm font-bold";

  return (
    <span className={cn("inline-flex items-center gap-2 select-none", className)}>
      <span
        className={cn(
          boxClass,
          "inline-flex items-center justify-center shrink-0 shadow-xs bg-gradient-to-br from-[#4F46E5] via-[#5B52EE] to-[#3730A3] text-white"
        )}
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" fill="none" className="w-[70%] h-[70%]">
          {/* Document sheet with folded corner */}
          <path
            d="M7.5 4.5C7.5 3.67157 8.17157 3 9 3H18.5L24.5 9V25.5C24.5 26.3284 23.8284 27 23 27H9C8.17157 27 7.5 26.3284 7.5 25.5V4.5Z"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path
            d="M18 3.2V8.5C18 9.05228 18.4477 9.5 19 9.5H24.3"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Signature flourish + pen nib accent */}
          <path
            d="M10.5 20.5C12.2 17.2 13.7 16.5 14.5 18.8C15.1 20.5 16.5 18.2 18 16.8C19.1 15.8 20.4 17.4 21.5 19.2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="21.5" cy="14" r="1.4" fill="#A5B4FC" />
        </svg>
      </span>
      {showWordmark && (
        <span className={cn(textClass, "tracking-tight text-[var(--text-primary)]")}>
          Doc<span className="text-[#4F46E5]">Sign</span>
        </span>
      )}
    </span>
  );
}
