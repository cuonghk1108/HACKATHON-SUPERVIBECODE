"use client";

import Image from "next/image";

type BrandLogoProps = {
  size?: "sm" | "md" | "lg";
  showText?: boolean;
  showTagline?: boolean;
  tone?: "light" | "dark";
  className?: string;
};

const SIZE_MAP = {
  sm: { box: "h-8 w-8 rounded-[9px]", px: 32, title: "text-[14px]", tag: "text-[11px]" },
  md: { box: "h-10 w-10 rounded-[11px]", px: 40, title: "text-[16px]", tag: "text-[11.5px]" },
  lg: { box: "h-12 w-12 rounded-[13px]", px: 48, title: "text-[19px]", tag: "text-[12px]" },
};

export function BrandLogo({
  size = "md",
  showText = true,
  showTagline = false,
  tone = "light",
  className = "",
}: BrandLogoProps) {
  const spec = SIZE_MAP[size];
  const isDark = tone === "dark";

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <div
        className={`relative shrink-0 overflow-hidden bg-[#101828] ring-1 ${
          isDark ? "ring-white/20" : "ring-[#EAECF0] shadow-xs"
        } ${spec.box}`}
      >
        <Image
          src="/brand/cashflow-guard-logo.png"
          alt="Logo CashFlow Guard AI"
          width={spec.px}
          height={spec.px}
          priority
          className="h-full w-full object-cover"
        />
      </div>
      {showText && (
        <div className="leading-tight min-w-0">
          <span
            className={`block whitespace-nowrap font-bold tracking-tight ${spec.title} ${
              isDark ? "text-white" : "text-[#101828]"
            }`}
          >
            CashFlow Guard{" "}
            <span className={isDark ? "text-[#F8C9CC]" : "text-[#D71920]"}>AI</span>
          </span>
          {showTagline && (
            <span
              className={`block truncate font-medium ${spec.tag} ${
                isDark ? "text-[#D0D5DD]" : "text-[#667085]"
              }`}
            >
              Kiểm soát dòng tiền · Chủ động tương lai
            </span>
          )}
        </div>
      )}
    </div>
  );
}
