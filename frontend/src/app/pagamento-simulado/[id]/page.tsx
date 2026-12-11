"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Button, ErrorBox, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { money, PAY_METHOD_LABEL } from "@/lib/format";
import { useApi } from "@/lib/hooks";

interface SimCharge { charge_id: string; company: string; number: number; amount: number; method: string | null; status: string }

/**
 * Página de checkout SIMULADA — faz o papel da página segura do gateway em desenvolvimento.
 * Com um gateway real, o cliente é levado à página do próprio gateway e esta página não existe.
 */
export default function SimulatedCheckout() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isLoading, mutate } = useApi<SimCharge>(`/billing/simulated/${id}`);
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (isLoading) return <Loading />;
  if (error || !data) return <main className="p-8"><ErrorBox error={error ?? new Error("Cobrança não encontrada")} /></main>;

  const send = async (outcome: "PAGO" | "FALHOU") => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ result: string }>(`/billing/simulated/${id}/pay`, { method: "POST", body: { outcome } });
      setResult(outcome === "PAGO" ? (r.result === "pago" ? "Pagamento aprovado." : "Esta cobrança já estava paga.") : "Pagamento recusado (simulação).");
      mutate();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <main className="grid min-h-screen place-items-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border-2 border-dashed border-amber-400 bg-white p-8 shadow">
        <p className="mb-4 rounded bg-amber-100 px-3 py-2 text-center text-xs font-semibold uppercase tracking-wide text-amber-900">Gateway simulado — nenhum valor é cobrado</p>
        <h1 className="text-xl font-bold">Pagamento da fatura nº {data.number}</h1>
        <p className="text-sm text-slate-600">{data.company}</p>
        <p className="my-4 text-3xl font-semibold tabular-nums">{money(data.amount)}</p>
        <p className="mb-4 text-sm">Forma de pagamento: <strong>{PAY_METHOD_LABEL[data.method ?? ""] ?? "—"}</strong></p>
        {data.status === "PAGA" || result ? (
          <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{result ?? "Esta fatura já está paga."} Você pode fechar esta aba e clicar em “Já paguei — atualizar”.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <Button loading={busy} onClick={() => send("PAGO")}>Aprovar pagamento</Button>
            <Button variant="secondary" disabled={busy} onClick={() => send("FALHOU")}>Recusar pagamento</Button>
          </div>
        )}
        <ErrorBox error={err} />
      </div>
    </main>
  );
}
