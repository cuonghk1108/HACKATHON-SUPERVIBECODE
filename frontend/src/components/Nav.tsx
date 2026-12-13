"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Duyệt lời hẹn", icon: "M4 5h16v11H8l-4 4zM8 9h8M8 12h5" },
  { href: "/dashboard", label: "Dòng tiền và công nợ", icon: "M4 19V5M4 19h16M8 15l4-4 3 3 5-6" },
  { href: "/login", label: "Tài khoản", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0" },
];

/** Sidebar nav that marks the current page. */
export function Nav() {
  const path = usePathname();
  return (
    <nav>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={l.icon} /></svg>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
