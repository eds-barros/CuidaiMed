"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { BillingBanner } from "@/components/billing/BillingBanner";
import { Loading } from "@/components/ui";
import { homePath, useAuth } from "@/lib/auth";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { loading, session, clinic, logout } = useAuth();
  const router = useRouter();
  // Senha provisória, equipe da plataforma e gestor com acesso bloqueado têm outra página inicial.
  const target = session ? homePath(session) : "/login";
  const redirect = target !== "/dashboard";
  useEffect(() => {
    if (!loading && redirect) router.replace(target);
  }, [loading, redirect, target, router]);
  if (loading || !session || redirect) return <Loading label="Verificando sessão..." />;
  if (!clinic) {
    const blocked = session.blocked_accounts[0];
    return (
      <main className="mx-auto max-w-lg p-8">
        <h1 className="mb-2 text-xl font-semibold">{blocked ? "Acesso bloqueado" : "Sem clínica vinculada"}</h1>
        <p className="mb-4 text-slate-600">
          {!blocked
            ? "Seu usuário não está vinculado a nenhuma clínica ativa. Fale com o gestor da sua clínica."
            : blocked.reason === "SUSPENSA"
              ? "O acesso da sua empresa à plataforma está suspenso. Entre em contato com o suporte da plataforma."
              : "O plano da sua empresa venceu e o acesso foi bloqueado. Peça ao gestor da clínica para regularizar o pagamento."}
        </p>
        <button className="text-brand-700 underline" onClick={logout}>Sair</button>
      </main>
    );
  }
  return (
    <Shell>
      <BillingBanner />
      {children}
    </Shell>
  );
}
