"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/lib/client";

export function AdminBar({ email, role }: { email: string; role: string }) {
  const path = usePathname();
  const tab = (href: string, label: string) => {
    const on = href === "/admin" ? path === "/admin" || /^\/admin\/(new|versions)/.test(path) : path.startsWith(href);
    return <Link href={href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>{label}</Link>;
  };
  return (
    <header className="topbar admin">
      <div className="logos">
        <img src="/logos/da-car.webp" alt="DA-RFO-CAR" width={40} height={40} />
      </div>
      <div className="titles">
        <h1>AMIA CAR Maps admin</h1>
        <p>
          {email}, {role}
        </p>
      </div>
      <nav className="mainnav admin" aria-label="Admin">
        {tab("/admin", "Maps")}
        {tab("/admin/activities", "Action plan")}
        {role === "admin" && tab("/admin/reference", "Reference data")}
        {role === "admin" && tab("/admin/audit", "Audit log")}
        {role === "admin" && tab("/admin/storage", "Storage")}
        <Link href="/">View site</Link>
        <a
          href="#"
          onClick={async (e) => {
            e.preventDefault();
            await api("/api/auth/logout", { method: "POST" });
            window.location.href = "/admin/login";
          }}
        >
          Sign out
        </a>
      </nav>
    </header>
  );
}
