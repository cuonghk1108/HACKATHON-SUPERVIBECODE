"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Duyệt lời hẹn" },
  { href: "/dashboard", label: "Dòng tiền và công nợ" },
  { href: "/login", label: "Tài khoản" },
];

/** Header nav that marks the current page. */
export function Nav() {
  const path = usePathname();
  return (
    <nav>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
