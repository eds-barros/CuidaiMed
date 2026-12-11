"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Loading, useAction, type Tone } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { CYCLE_LABEL, dateBR, dateTimeBR, INVOICE_STATUS_LABEL, money, PAY_METHOD_LABEL, PLAN_STATUS_LABEL } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { AccountBilling, Invoice, PayMethod } from "@/lib/types";

const STATUS_TONE: Record<string, Tone> = { EM_DIA: "green", VENCE_EM_BREVE: "amber", EM_CARENCIA: "red", BLOQUEADO: "red", SEM_PLANO: "gray" };

/** Só abre links http(s) vindos do gateway (evita javascript: e afins). */
function isSafeUrl(url: string | null): url is string {
  if (!url) return false;
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function invoiceTone(i: Invoice): Tone {
  if (i.status === "PAGA") return "green";
  if (i.status === "CANCELADA") return "gray";
  return i.overdue ? "red" : "amber";
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="mb-1 text-sm font-medium">{label}</p>
      <div className="flex gap-2">
        <input readOnly value={value} aria-label={label} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
          {copied ? "Copiado" : "Copiar"}
        </Button>
      </div>
    </div>
  );
}

function PayInvoice({ invoice, methods, onChange }: { invoice: Invoice; methods: PayMethod[]; onChange: () => void }) {
  const { run, busy } = useAction();
  const [error, setError] = useState<unknown>(null);
  const { reload } = useAuth();
  const choose = (method: PayMethod) => run(async () => {
    setError(null);
    try { await api(`/billing/invoices/${invoice.id}/checkout`, { method: "POST", body: { method } }); onChange(); } catch (e) { setError(e); throw e; }
  });
  const card = invoice.payment_method === "CARTAO_CREDITO" || invoice.payment_method === "CARTAO_DEBITO";
  return (
    <div className="mt-3 grid gap-3 rounded-lg border border-slate-200 p-3">
      <div>
        <p className="mb-2 text-sm font-medium">Forma de pagamento</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Forma de pagamento">
          {methods.map((m) => (
            <Button key={m} size="sm" variant={invoice.payment_method === m ? "primary" : "secondary"} aria-pressed={invoice.payment_method === m} loading={busy} onClick={() => choose(m)}>
              {PAY_METHOD_LABEL[m]}
            </Button>
          ))}
        </div>
      </div>
      {invoice.pix_code && <CopyField label="PIX copia e cola" value={invoice.pix_code} />}
      {invoice.boleto_line && <CopyField label="Linha digitável do boleto" value={invoice.boleto_line} />}
      {isSafeUrl(invoice.checkout_url) && (
        <div className="flex flex-wrap items-center gap-3">
          <a href={invoice.checkout_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            {card ? "Pagar com cartão (página segura)" : "Abrir página de pagamento"}
          </a>
          <Button size="sm" variant="ghost" onClick={async () => { onChange(); await reload(); }}>Já paguei — atualizar</Button>
        </div>
      )}
      {card && <p className="text-xs text-slate-500">Os dados do cartão são digitados somente na página do meio de pagamento; o CuidaiMed não recebe nem guarda esses dados.</p>}
      {invoice.charge_expires_at && <p className="text-xs text-slate-500">Cobrança válida até {dateTimeBR(invoice.charge_expires_at)}.</p>}
      <ErrorBox error={error} />
    </div>
  );
}

export function BillingPanel({ accountId }: { accountId: string }) {
  const { data, error, isLoading, mutate } = useApi<AccountBilling>(`/billing/accounts/${accountId}`);
  const { run, busy } = useAction();
  const [actionError, setActionError] = useState<unknown>(null);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const open = data.invoices?.find((i) => i.status === "ABERTA");
  const price = (c: string) => (c === "ANUAL" ? data.plan?.annual_price : data.plan?.monthly_price);

  return (
    <div className="grid gap-4">
      {data.simulated && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Ambiente de demonstração: a cobrança usa um meio de pagamento <strong>simulado</strong>. Nenhum valor é cobrado de verdade.
        </p>
      )}
      <Card title={`Assinatura — ${data.name}`}>
        {!data.plan ? <p className="text-sm text-slate-600">Sua empresa não tem plano contratado. Fale com o suporte da plataforma.</p> : (
          <>
            <dl className="grid gap-3 text-sm sm:grid-cols-4">
              <div><dt className="text-slate-500">Plano</dt><dd className="font-medium">{data.plan.name}</dd></div>
              <div><dt className="text-slate-500">Situação</dt><dd><Badge tone={STATUS_TONE[data.plan_status]}>{PLAN_STATUS_LABEL[data.plan_status]}</Badge></dd></div>
              <div><dt className="text-slate-500">Vencimento</dt><dd className="font-medium">{dateBR(data.plan_expires_on)}</dd></div>
              <div><dt className="text-slate-500">{data.plan_status === "EM_CARENCIA" ? "Bloqueio do acesso em" : "Carência após o vencimento"}</dt>
                <dd className="font-medium">{data.plan_status === "EM_CARENCIA" ? dateBR(data.block_on) : `${data.grace_days} dias`}</dd></div>
            </dl>
            <fieldset className="mt-4">
              <legend className="mb-2 text-sm font-medium">Ciclo de cobrança (vale para as próximas faturas)</legend>
              <div className="flex flex-wrap gap-2">
                {(["MENSAL", "ANUAL"] as const).map((c) => (
                  <Button key={c} size="sm" variant={data.billing_cycle === c ? "primary" : "secondary"} aria-pressed={data.billing_cycle === c}
                    disabled={price(c) == null || busy} title={price(c) == null ? "Plano sem preço para este ciclo" : undefined}
                    onClick={() => run(async () => { await api(`/billing/accounts/${accountId}/cycle`, { method: "PUT", body: { cycle: c } }); mutate(); }, "Ciclo atualizado")}>
                    {CYCLE_LABEL[c]}{price(c) != null ? ` · ${money(price(c))}` : ""}
                  </Button>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </Card>

      <Card title="Faturas" actions={data.plan && !open && (
        <Button size="sm" loading={busy} onClick={() => run(async () => {
          setActionError(null);
          try { await api(`/billing/accounts/${accountId}/invoices`, { method: "POST" }); mutate(); } catch (e) { setActionError(e); throw e; }
        }, "Fatura gerada")}>Gerar fatura do próximo período</Button>
      )}>
        <ErrorBox error={actionError} />
        {!data.invoices?.length ? <Empty title="Nenhuma fatura ainda" /> : (
          <ul className="divide-y divide-slate-100">
            {data.invoices.map((i) => (
              <li key={i.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">Fatura nº {i.number} · {money(i.amount)}</p>
                    <p className="text-sm text-slate-500">
                      {i.plan_name} ({CYCLE_LABEL[i.cycle].toLowerCase()}) · {dateBR(i.period_start)} a {dateBR(i.period_end)} · vencimento {dateBR(i.due_date)}
                    </p>
                    {i.status === "PAGA" && <p className="text-xs text-slate-500">Paga em {dateTimeBR(i.paid_at)} ({PAY_METHOD_LABEL[i.payment_method ?? ""] ?? "—"})</p>}
                    {i.status === "CANCELADA" && <p className="text-xs text-slate-500">Cancelada: {i.canceled_reason}</p>}
                  </div>
                  <Badge tone={invoiceTone(i)}>{i.overdue ? "Vencida" : INVOICE_STATUS_LABEL[i.status]}</Badge>
                </div>
                {i.status === "ABERTA" && <PayInvoice invoice={i} methods={data.methods} onChange={() => mutate()} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
