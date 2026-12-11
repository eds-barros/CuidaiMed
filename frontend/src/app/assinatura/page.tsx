"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { BillingPanel } from "@/components/billing/BillingPanel";
import { Empty, Loading, SelectField } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import type { AccountBilling } from "@/lib/types";

/** Assinatura e faturas da empresa. Fora do layout da clínica: funciona mesmo com o acesso às filiais bloqueado. */
function SubscriptionContent() {
  const { loading, session, logout } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const accounts = useApi<AccountBilling[]>(session && !session.user.must_change_password ? "/billing/accounts" : null);
  useEffect(() => {
    if (!loading && !session) router.replace("/login");
    else if (session?.user.must_change_password) router.replace("/trocar-senha");
  }, [loading, session, router]);
  if (loading || !session || accounts.isLoading) return <Loading />;
  const list = accounts.data ?? [];
  const selected = params.get("conta") && list.some((a) => a.id === params.get("conta")) ? params.get("conta")! : list[0]?.id;
  const blocked = session.clinics.length === 0;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-brand-900 px-4 py-3 text-white sm:px-8">
        <span className="flex items-center gap-2 text-lg font-bold"><span className="grid h-7 w-7 place-items-center rounded-md bg-white text-brand-700">✚</span> CuidaiMed</span>
        {blocked
          ? <button onClick={logout} className="text-sm underline">Sair</button>
          : <Link href="/dashboard" className="text-sm underline">Voltar ao sistema</Link>}
      </header>
      <main className="mx-auto max-w-4xl p-4 sm:p-8">
        <h1 className="mb-1 text-2xl font-semibold">Assinatura e pagamentos</h1>
        {blocked && session.blocked_accounts.some((b) => b.reason === "PLANO_VENCIDO") && (
          <p role="alert" className="my-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            O plano venceu e o acesso da equipe às clínicas está bloqueado. Assim que o pagamento for confirmado, o acesso é liberado automaticamente.
          </p>
        )}
        {list.length > 1 && (
          <SelectField className="mb-4 max-w-sm" label="Empresa" value={selected} onChange={(v) => router.replace(`/assinatura?conta=${v}`)}
            options={list.map((a) => ({ value: a.id, label: a.name }))} />
        )}
        {selected ? <BillingPanel key={selected} accountId={selected} /> : <Empty title="Você não é gestor de nenhuma empresa ativa" />}
      </main>
    </div>
  );
}

export default function SubscriptionPage() {
  return <Suspense fallback={<Loading />}><SubscriptionContent /></Suspense>;
}
