"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/format";
import { cx } from "./ui";

export interface NavItem { href: string; label: string; icon: string; perm?: string; anyPerm?: string[] }

const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "▦" },
  { href: "/agenda", label: "Agenda", icon: "🗓", perm: "agenda.read" },
  { href: "/pacientes", label: "Pacientes", icon: "👤", perm: "patient.read" },
  { href: "/medicos", label: "Médicos", icon: "🩺", perm: "catalog.read" },
  { href: "/especialidades", label: "Especialidades", icon: "✚", perm: "catalog.read" },
  { href: "/procedimentos", label: "Procedimentos e exames", icon: "🧪", perm: "catalog.read" },
  { href: "/convenios", label: "Convênios", icon: "🏥", perm: "catalog.read" },
  { href: "/financeiro", label: "Financeiro", icon: "R$", anyPerm: ["finance.receivable", "finance.payable"] },
  { href: "/auditoria", label: "Auditoria", icon: "🛡", perm: "audit.read" },
  { href: "/configuracoes", label: "Configurações", icon: "⚙" },
];

/** Layout com menu lateral. Com `items`, vira o layout do painel da plataforma (sem seletor de clínica). */
export function Shell({ children, items: custom, home = "/dashboard", area }: { children: React.ReactNode; items?: NavItem[]; home?: string; area?: string }) {
  const { session, clinic, roles, can, logout, selectClinic } = useAuth();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const items = custom ?? NAV.filter((n) => (!n.perm || can(n.perm)) && (!n.anyPerm || n.anyPerm.some(can)));

  // Item ativo = o de caminho mais específico que contém a rota atual.
  const activeHref = items
    .filter((n) => path === n.href || path.startsWith(n.href + "/"))
    .sort((x, y) => y.href.length - x.href.length)[0]?.href;

  const nav = (
    <nav aria-label="Menu principal" className="flex flex-col gap-0.5">
      {items.map((n) => {
        const active = n.href === activeHref;
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={() => setOpen(false)}
            aria-current={active ? "page" : undefined}
            className={cx(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition",
              active ? "bg-brand-600 text-white" : "text-brand-50/90 hover:bg-brand-700",
            )}
          >
            <span aria-hidden className="w-5 text-center text-xs">{n.icon}</span>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  const clinicSwitcher = area ? (
    <p className="mb-4 rounded-lg bg-brand-800 px-3 py-2 text-xs uppercase tracking-wide text-brand-100">{area}</p>
  ) : session && session.clinics.length > 0 && (
    <div className="mb-4">
      <label htmlFor="clinic-switch" className="mb-1 block text-xs uppercase tracking-wide text-brand-200">Clínica</label>
      <select
        id="clinic-switch"
        value={clinic?.id ?? ""}
        onChange={(e) => selectClinic(e.target.value)}
        className="w-full rounded-lg border border-brand-700 bg-brand-800 px-2 py-1.5 text-sm text-white"
      >
        {session.clinics.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <p className="mt-1 text-xs text-brand-200">{roles.map((r) => ROLE_LABEL[r]).join(" · ")}</p>
    </div>
  );

  const sidebar = (
    <div className="flex h-full flex-col bg-brand-900 p-4 text-white">
      <Link href={home} className="mb-6 flex items-center gap-2 px-1 text-xl font-bold">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-white text-brand-700">✚</span> CuidaiMed
      </Link>
      {clinicSwitcher}
      <div className="flex-1 overflow-y-auto">{nav}</div>
      <div className="mt-4 border-t border-brand-700 pt-3 text-sm">
        <p className="truncate font-medium">{session?.user.name}</p>
        <p className="truncate text-xs text-brand-200">{session?.user.email}</p>
        <button onClick={logout} className="mt-2 text-xs text-brand-100 underline hover:text-white">Sair</button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:flex">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Pular para o conteúdo
      </a>
      <aside className="no-print hidden w-64 shrink-0 lg:block">
        <div className="fixed inset-y-0 w-64">{sidebar}</div>
      </aside>
      <header className="no-print sticky top-0 z-30 flex items-center justify-between bg-brand-900 px-4 py-3 text-white lg:hidden">
        <button onClick={() => setOpen(true)} aria-label="Abrir menu" aria-expanded={open} className="rounded p-1 text-2xl leading-none">☰</button>
        <span className="font-bold">CuidaiMed</span>
        <span className="max-w-[40%] truncate text-xs text-brand-200">{area ?? clinic?.name}</span>
      </header>
      {open && (
        <div className="no-print fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85%]">{sidebar}</div>
        </div>
      )}
      <main id="conteudo" className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
