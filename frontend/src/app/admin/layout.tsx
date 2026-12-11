"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Shell, type NavItem } from "@/components/Shell";
import { Loading } from "@/components/ui";
import { homePath, useAuth } from "@/lib/auth";

const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "Clientes", icon: "🏢" },
  { href: "/admin/faturas", label: "Faturas", icon: "R$" },
  { href: "/admin/planos", label: "Planos", icon: "▤" },
  { href: "/admin/equipe", label: "Equipe", icon: "👥" },
  { href: "/admin/conta", label: "Minha conta", icon: "⚙" },
];

/** Painel da plataforma: equipe da plataforma (Suporte consulta; Administrador consulta e altera). */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { loading, session } = useAuth();
  const router = useRouter();
  const allowed = !!session?.user.platform_role && !session.user.must_change_password;
  useEffect(() => {
    if (!loading && !session) router.replace("/login");
    else if (!loading && session && !allowed) router.replace(homePath(session));
  }, [loading, session, allowed, router]);
  if (loading || !allowed) return <Loading label="Verificando sessão..." />;
  const level = session?.user.platform_role === "ADMIN" ? "Administrador" : "Suporte (somente consulta)";
  return <Shell items={ADMIN_NAV} home="/admin" area={`Plataforma · ${level}`}>{children}</Shell>;
}
