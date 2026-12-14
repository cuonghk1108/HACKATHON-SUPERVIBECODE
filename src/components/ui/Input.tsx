"use client";

import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { AlertCircle, Eye, EyeOff, Search } from "lucide-react";

type BaseFieldProps = {
  label: string;
  error?: string;
  hint?: string;
  leftIcon?: ReactNode;
  rightSlot?: ReactNode;
};

export type InputProps = InputHTMLAttributes<HTMLInputElement> & BaseFieldProps;

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, leftIcon, rightSlot, id, className = "", ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id || autoId;
  const errId = `${fieldId}-err`;
  const hintId = `${fieldId}-hint`;

  return (
    <div className="w-full">
      <label htmlFor={fieldId} className="mb-1.5 block text-[13.5px] font-semibold text-[#344054]">
        {label}
      </label>
      <div className="relative flex items-center">
        {leftIcon && (
          <span className="pointer-events-none absolute left-3.5 text-[#667085]" aria-hidden="true">
            {leftIcon}
          </span>
        )}
        <input
          ref={ref}
          id={fieldId}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errId : hint ? hintId : undefined}
          className={`h-12 w-full rounded-[10px] border bg-white px-3.5 text-[14.5px] text-[#101828] placeholder:text-[#98A2B3] transition-colors duration-150 focus:outline-none ${
            leftIcon ? "pl-10" : ""
          } ${rightSlot ? "pr-11" : ""} ${
            error
              ? "border-[#DC2626] bg-[#FEF2F2]/30 focus:border-[#DC2626] focus:ring-2 focus:ring-[#DC2626]/15"
              : "border-[#D0D5DD] hover:border-[#98A2B3] focus:border-[#D71920] focus:ring-2 focus:ring-[#D71920]/15"
          } disabled:cursor-not-allowed disabled:bg-[#F2F4F7] disabled:text-[#667085] ${className}`}
          {...rest}
        />
        {rightSlot && <div className="absolute right-2.5 flex items-center">{rightSlot}</div>}
      </div>
      {error ? (
        <p id={errId} role="alert" className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[#DC2626]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1.5 text-[12px] text-[#667085]">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export type PasswordInputProps = Omit<InputProps, "type" | "rightSlot">;

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  props,
  ref,
) {
  const [visible, setVisible] = useState(false);

  return (
    <Input
      ref={ref}
      type={visible ? "text" : "password"}
      rightSlot={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
          aria-pressed={visible}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#667085] transition hover:bg-[#F2F4F7] hover:text-[#101828] cursor-pointer"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      }
      {...props}
    />
  );
});

export function SearchInput({
  value,
  onChange,
  placeholder = "Tìm kiếm...",
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#667085]" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-[10px] border border-[#D0D5DD] bg-white pl-9 pr-3 text-[13.5px] text-[#101828] placeholder:text-[#98A2B3] transition hover:border-[#98A2B3] focus:border-[#D71920] focus:outline-none focus:ring-2 focus:ring-[#D71920]/15"
      />
    </div>
  );
}
