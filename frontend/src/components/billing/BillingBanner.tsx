"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { dateBR } from "@/lib/format";

/** Aviso para gestores: plano vencendo ou vencido em carência, com a data do bloqueio. */
export function BillingBanner() {
  const { session } = useAuth();
  const alerts = session?.billing_alerts ?? [];
  if (!alerts.length) return null;
  return (
    <div className="mb-4 flex flex-col gap-2">
      {alerts.map((a) => {
        const grace = a.status === "EM_CARENCIA";
        return (
          <div key={a.account_id} role={grace ? "alert" : "status"}
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm ${grace ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
            <span>
              {grace
                ? <>O plano de <strong>{a.name}</strong> venceu em {dateBR(a.plan_expires_on)}. O acesso de toda a equipe será bloqueado em <strong>{dateBR(a.block_on)}</strong>.</>
                : <>O plano de <strong>{a.name}</strong> vence em {dateBR(a.plan_expires_on)}.</>}
            </span>
            <Link href={`/assinatura?conta=${a.account_id}`} className="font-medium underline">Ver fatura e pagar</Link>
          </div>
        );
      })}
    </div>
  );
}
