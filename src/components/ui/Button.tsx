"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
};

const VARIANT_STYLES: Record<ButtonVariant, string> = {
  primary:
    "bg-[#D71920] text-white border border-transparent shadow-xs hover:bg-[#BE151C] active:bg-[#A90F16] disabled:bg-[#F19DA2] disabled:text-white/90",
  secondary:
    "bg-[#F2F4F7] text-[#1D2939] border border-[#EAECF0] hover:bg-[#EAECF0] active:bg-[#D0D5DD]/60 disabled:opacity-55",
  outline:
    "bg-white text-[#344054] border border-[#D0D5DD] shadow-2xs hover:bg-[#F9FAFB] hover:border-[#98A2B3] active:bg-[#F2F4F7] disabled:opacity-55",
  ghost:
    "bg-transparent text-[#475467] border border-transparent hover:bg-[#F2F4F7] hover:text-[#101828] active:bg-[#EAECF0] disabled:opacity-50",
  danger:
    "bg-[#DC2626] text-white border border-transparent shadow-xs hover:bg-[#B91C1C] active:bg-[#991B1B] disabled:opacity-55",
};

const SIZE_STYLES: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-[13px] gap-1.5",
  md: "h-10 px-4 text-[14px] gap-2",
  lg: "h-12 px-5 text-[14.5px] gap-2",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  leftIcon,
  rightIcon,
  fullWidth = false,
  disabled,
  className = "",
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-[10px] font-semibold transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed ${
        VARIANT_STYLES[variant]
      } ${SIZE_STYLES[size]} ${fullWidth ? "w-full" : ""} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : leftIcon}
      <span>{children}</span>
      {!loading && rightIcon}
    </button>
  );
}

/** Official Google Identity Services button adhering strictly to Google Brand Guidelines (white surface, official multi-color G). */
export function GoogleMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

type GoogleButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  loading?: boolean;
  label?: string;
  fullWidth?: boolean;
};

export function GoogleButton({
  loading = false,
  label = "Tiếp tục với Google",
  fullWidth = true,
  disabled,
  className = "",
  ...rest
}: GoogleButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={`inline-flex h-12 items-center justify-center gap-3 rounded-[10px] border border-[#D0D5DD] bg-white px-4 text-[14.5px] font-semibold text-[#1D2939] shadow-2xs transition-colors duration-150 hover:border-[#98A2B3] hover:bg-[#F9FAFB] active:bg-[#F2F4F7] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${
        fullWidth ? "w-full" : ""
      } ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin text-[#475467]" aria-hidden="true" />
      ) : (
        <GoogleMark className="h-5 w-5 shrink-0" />
      )}
      <span>{loading ? "Đang kết nối Google…" : label}</span>
    </button>
  );
}
