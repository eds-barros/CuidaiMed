"use client";

import Link from "next/link";
import { useState } from "react";
import { useCanEditPlatform } from "@/components/admin/CompanyForm";
import { invoiceTone } from "@/components/billing/BillingPanel";
import { Badge, Button, Card, Empty, ErrorBox, Loading, Modal, Select, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { CYCLE_LABEL, dateBR, dateTimeBR, INVOICE_STATUS_LABEL, money, PAY_METHOD_LABEL } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { Invoice } from "@/lib/types";

const FILTERS = [
  { value: "abertas", label: "Em aberto" },
  { value: "vencidas", label: "Vencidas" },
  { value: "pagas", label: "Pagas" },
  { value: "canceladas", label: "Canceladas" },
  { value: "todas", label: "Todas" },
];

type Action = { kind: "cancel" | "paid"; invoice: Invoice } | null;

/** Faturas de uma empresa (accountId) ou de toda a plataforma. Ações só para o nível Administrador. */
export function InvoicesTable({ accountId, onChange }: { accountId?: string; onChange?: () => void }) {
  const [status, setStatus] = useState(accountId ? "todas" : "abertas");
  const [page, setPage] = useState(1);
  const { data, error, isLoading, mutate } = useApi<{ total: number; items: Invoice[] }>(
    `/admin/invoices${qs({ status, account_id: accountId, page, page_size: 30 })}`, { keepPreviousData: true },
  );
  const canEdit = useCanEditPlatform();
  const { run, busy } = useAction();
  const [action, setAction] = useState<Action>(null);
  const [text, setText] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const refresh = () => { mutate(); onChange?.(); };
  const pages = data ? Math.max(1, Math.ceil(data.total / 30)) : 1;
  const hasOpen = data?.items.some((i) => i.status === "ABERTA");

  const confirm = () => run(async () => {
    setErr(null);
    const a = action!;
    try {
      if (a.kind === "cancel") await api(`/admin/invoices/${a.invoice.id}/cancel`, { method: "POST", body: { reason: text } });
      else await api(`/admin/invoices/${a.invoice.id}/mark-paid`, { method: "POST", body: { note: text, paid_on: paidOn || null } });
      setAction(null);
      refresh();
    } catch (e) { setErr(e); throw e; }
  }, action?.kind === "cancel" ? "Fatura cancelada" : "Pagamento registrado");

  return (
    <Card
      title="Faturas"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="inv-status">Situação</label>
          <Select id="inv-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </Select>
          {canEdit && accountId && (
            <Button size="sm" loading={busy} disabled={hasOpen && status === "todas"} onClick={() => run(async () => {
              setErr(null);
              try { await api(`/admin/accounts/${accountId}/invoices`, { method: "POST" }); refresh(); } catch (e) { setErr(e); throw e; }
            }, "Fatura gerada")}>Gerar fatura</Button>
          )}
          {canEdit && !accountId && (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => run(async () => {
              const r = await api<{ created: number }>("/admin/billing/run", { method: "POST" });
              refresh();
              return r;
            }, "Rotina de cobrança executada")}>Gerar faturas do período</Button>
          )}
        </div>
      }
    >
      <ErrorBox error={!action ? err : null} />
      <ErrorBox error={error} />
      {isLoading && !data ? <Loading /> : !data?.items.length ? <Empty title="Nenhuma fatura" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-3 font-medium">Nº</th>
                {!accountId && <th className="py-2 pr-3 font-medium">Empresa</th>}
                <th className="py-2 pr-3 font-medium">Período</th>
                <th className="py-2 pr-3 font-medium">Vencimento</th>
                <th className="py-2 pr-3 text-right font-medium">Valor</th>
                <th className="py-2 pr-3 font-medium">Situação</th>
                {canEdit && <th className="py-2 font-medium"><span className="sr-only">Ações</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td className="py-2.5 pr-3 tabular-nums">{i.number}</td>
                  {!accountId && (
                    <td className="py-2.5 pr-3">
                      {i.account ? <Link className="text-brand-700 hover:underline" href={`/admin/clientes/${i.account.id}`}>{i.account.name}</Link> : "—"}
                    </td>
                  )}
                  <td className="py-2.5 pr-3">
                    {dateBR(i.period_start)} a {dateBR(i.period_end)}
                    <p className="text-xs text-slate-500">{i.plan_name} · {CYCLE_LABEL[i.cycle]}</p>
                  </td>
                  <td className="py-2.5 pr-3">{dateBR(i.due_date)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{money(i.amount)}</td>
                  <td className="py-2.5 pr-3">
                    <Badge tone={invoiceTone(i)}>{i.overdue ? "Vencida" : INVOICE_STATUS_LABEL[i.status]}</Badge>
                    {i.status === "PAGA" && <p className="text-xs text-slate-500">{dateTimeBR(i.paid_at)} · {PAY_METHOD_LABEL[i.payment_method ?? ""]}</p>}
                    {i.status === "ABERTA" && i.payment_method && <p className="text-xs text-slate-500">Cobrança: {PAY_METHOD_LABEL[i.payment_method]}</p>}
                    {i.status === "CANCELADA" && <p className="text-xs text-slate-500">{i.canceled_reason}</p>}
                  </td>
                  {canEdit && (
                    <td className="py-2.5 text-right">
                      {i.status === "ABERTA" && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="secondary" onClick={() => { setErr(null); setText(""); setPaidOn(""); setAction({ kind: "paid", invoice: i }); }}>Baixa manual</Button>
                          <Button size="sm" variant="ghost" onClick={() => { setErr(null); setText(""); setAction({ kind: "cancel", invoice: i }); }}>Cancelar</Button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
          <span>Página {page} de {pages}</span>
          <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</Button>
        </div>
      )}
      <Modal open={!!action} onClose={() => setAction(null)} title={action?.kind === "cancel" ? `Cancelar fatura nº ${action.invoice.number}` : `Baixa manual da fatura nº ${action?.invoice.number}`}
        footer={<><Button variant="secondary" onClick={() => setAction(null)}>Voltar</Button>
          <Button variant={action?.kind === "cancel" ? "danger" : "primary"} loading={busy} onClick={confirm}>{action?.kind === "cancel" ? "Cancelar fatura" : "Registrar pagamento"}</Button></>}>
        {action && (
          <div className="grid gap-3">
            <p className="text-sm text-slate-600">
              {action.kind === "cancel"
                ? "A fatura fica registrada como cancelada (nada é excluído) e a cobrança no meio de pagamento é cancelada. Depois é possível gerar outra."
                : `Use quando o pagamento de ${money(action.invoice.amount)} foi recebido fora do sistema (ex.: transferência). O vencimento do plano passa para ${dateBR(action.invoice.period_end)}.`}
            </p>
            <TextField label={action.kind === "cancel" ? "Motivo" : "Observação"} required value={text} onChange={setText} />
            {action.kind === "paid" && <TextField label="Data do recebimento" type="date" value={paidOn} onChange={setPaidOn} hint="Vazio = hoje" />}
            <ErrorBox error={err} />
          </div>
        )}
      </Modal>
    </Card>
  );
}
