"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PatientPicker } from "@/components/PatientPicker";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Modal, PageHeader, SelectField, Tabs, TextAreaField, TextField, useAction, type Tone } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ageLabel, dateBR, money, parseMoney, PAYMENT_METHOD_LABEL, todayKey } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { FinCategory, FinEntry, HealthPlan, PatientBrief } from "@/lib/types";

type Tab = "receber" | "pagar" | "resumo";
const STATUS: Record<string, { label: string; tone: Tone }> = { ABERTO: { label: "Em aberto", tone: "blue" }, PAGO: { label: "Pago", tone: "green" }, CANCELADO: { label: "Cancelado", tone: "gray" } };

function firstOfMonth() {
  return todayKey().slice(0, 8) + "01";
}
function lastOfMonth() {
  const [y, m] = todayKey().split("-").map(Number);
  return `${y}-${String(m).padStart(2, "0")}-${new Date(y, m, 0).getDate()}`;
}

function EntryForm({ kind, initial, onClose, onSaved }: { kind: "RECEBER" | "PAGAR"; initial: FinEntry | null; onClose: () => void; onSaved: () => void }) {
  const { data: cats } = useApi<FinCategory[]>(`/finance/categories?kind=${kind}`);
  const { data: plans } = useApi<HealthPlan[]>(kind === "RECEBER" ? "/health-plans" : null);
  const [f, setF] = useState({
    category_id: initial?.category.id ?? "",
    description: initial?.description ?? "",
    amount: initial ? String(initial.amount) : "",
    due_date: initial?.due_date ?? todayKey(),
    health_plan_id: initial?.health_plan?.id ?? "",
    supplier: initial?.supplier ?? "",
    document_number: initial?.document_number ?? "",
    notes: initial?.notes ?? "",
    installments: "1",
  });
  const [patient, setPatient] = useState<PatientBrief | null>(initial?.patient ?? null);
  const [error, setError] = useState<unknown>(null);
  const { run, busy } = useAction();
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const save = () =>
    run(async () => {
      setError(null);
      const body = {
        kind,
        category_id: f.category_id,
        description: f.description,
        amount: parseMoney(f.amount) || "0",
        due_date: f.due_date,
        patient_id: patient?.id ?? null,
        health_plan_id: f.health_plan_id || null,
        supplier: f.supplier || null,
        document_number: f.document_number || null,
        notes: f.notes || null,
        installments: Number(f.installments) || 1,
      };
      try {
        await api(initial ? `/finance/entries/${initial.id}` : "/finance/entries", { method: initial ? "PUT" : "POST", body });
        onSaved();
      } catch (e) {
        setError(e);
      }
    });

  return (
    <Modal open onClose={onClose} wide title={`${initial ? "Editar" : "Nova"} conta a ${kind === "RECEBER" ? "receber" : "pagar"}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={save}>Salvar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Categoria" required className="sm:col-span-2" value={f.category_id} onChange={set("category_id")} placeholder="Selecione" options={(cats ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        <TextField label="Descrição" required className="sm:col-span-2" value={f.description} onChange={set("description")} />
        <TextField label={!initial && Number(f.installments) > 1 ? "Valor total (R$)" : "Valor (R$)"} required inputMode="decimal" value={f.amount} onChange={set("amount")} placeholder="0,00" />
        <TextField label={!initial && Number(f.installments) > 1 ? "1º vencimento" : "Vencimento"} type="date" required value={f.due_date} onChange={set("due_date")} />
        {!initial && <TextField label="Parcelas (mensais)" type="number" min={1} max={36} value={f.installments} onChange={set("installments")} />}
        {kind === "RECEBER" ? (
          <>
            <div className="sm:col-span-2"><PatientPicker label="Paciente (opcional)" value={patient} onChange={setPatient} /></div>
            <SelectField label="Convênio (recebimento de plano de saúde)" value={f.health_plan_id} onChange={set("health_plan_id")} placeholder="Nenhum (particular)" options={(plans ?? []).map((p) => ({ value: p.id, label: p.name }))} />
          </>
        ) : (
          <TextField label="Fornecedor" value={f.supplier} onChange={set("supplier")} />
        )}
        <TextField label="Nº do documento / nota fiscal" value={f.document_number} onChange={set("document_number")} />
        <TextAreaField label="Observações" className="sm:col-span-2" value={f.notes} onChange={set("notes")} />
        <div className="sm:col-span-2"><ErrorBox error={error} /></div>
      </div>
    </Modal>
  );
}

function EntriesTab({ kind }: { kind: "RECEBER" | "PAGAR" }) {
  const [status, setStatus] = useState("ABERTO");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [q, setQ] = useState("");
  const [form, setForm] = useState<{ entry: FinEntry | null } | null>(null);
  const [paying, setPaying] = useState<FinEntry | null>(null);
  const [pay, setPay] = useState({ paid_at: todayKey(), paid_amount: "", payment_method: "PIX" });
  const [cancelling, setCancelling] = useState<FinEntry | null>(null);
  const [reason, setReason] = useState("");
  const { run, busy } = useAction();
  const { data, error, isLoading, mutate } = useApi<{ total: number; totals: { open: number; paid: number; overdue: number }; items: FinEntry[] }>(
    `/finance/entries${qs({ kind, status: overdue ? undefined : status, start, end, overdue: overdue || undefined, q, page_size: 200 })}`,
  );
  const today = todayKey();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card><p className="text-sm text-slate-500">Em aberto (filtro)</p><p className="text-xl font-bold">{money(data?.totals.open)}</p></Card>
        <Card><p className="text-sm text-slate-500">Vencido (filtro)</p><p className="text-xl font-bold text-red-700">{money(data?.totals.overdue)}</p></Card>
        <Card><p className="text-sm text-slate-500">{kind === "RECEBER" ? "Recebido" : "Pago"} (filtro)</p><p className="text-xl font-bold text-emerald-700">{money(data?.totals.paid)}</p></Card>
      </div>
      <Card actions={<Button onClick={() => setForm({ entry: null })}>+ Nova conta a {kind === "RECEBER" ? "receber" : "pagar"}</Button>}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <SelectField label="Status" value={status} onChange={setStatus} disabled={overdue} placeholder="Todos" options={Object.entries(STATUS).map(([v, s]) => ({ value: v, label: s.label }))} />
          <TextField label="Vencimento de" type="date" value={start} onChange={setStart} />
          <TextField label="até" type="date" value={end} onChange={setEnd} />
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Somente vencidas</label>
          <Input aria-label="Buscar" placeholder="Buscar descrição, fornecedor, nº doc." value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : !data?.items.length ? <Empty title="Nenhum lançamento" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Vencimento</th><th className="pr-3">Descrição</th><th className="pr-3">Categoria</th>
                  <th className="pr-3">{kind === "RECEBER" ? "Paciente / convênio" : "Fornecedor"}</th><th className="pr-3 text-right">Valor</th><th className="pr-3">Status</th><th></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((e) => {
                  const late = e.status === "ABERTO" && e.due_date < today;
                  return (
                    <tr key={e.id} className="border-b border-slate-100 align-top">
                      <td className={`py-2 pr-3 whitespace-nowrap ${late ? "font-semibold text-red-700" : ""}`}>{dateBR(e.due_date)}</td>
                      <td className="pr-3">{e.description}{e.document_number && <span className="block text-xs text-slate-500">Doc. {e.document_number}</span>}</td>
                      <td className="pr-3 text-slate-600">{e.category.name}</td>
                      <td className="pr-3">
                        {kind === "RECEBER" ? (
                          <>{e.patient ? <>{e.patient.name} <span className="text-xs text-slate-500">· {ageLabel(e.patient.age)}</span></> : "—"}{e.health_plan && <span className="block text-xs text-slate-500">{e.health_plan.name}</span>}</>
                        ) : e.supplier ?? "—"}
                      </td>
                      <td className="pr-3 text-right tabular-nums whitespace-nowrap">{money(e.amount)}</td>
                      <td className="pr-3">
                        <Badge tone={late ? "red" : STATUS[e.status].tone}>{late ? "Vencido" : STATUS[e.status].label}</Badge>
                        {e.status === "PAGO" && <span className="block text-xs text-slate-500">{dateBR(e.paid_at)} · {PAYMENT_METHOD_LABEL[e.payment_method ?? ""]}</span>}
                        {e.status === "CANCELADO" && <span className="block text-xs text-slate-500">{e.cancel_reason}</span>}
                      </td>
                      <td className="whitespace-nowrap">
                        <div className="flex gap-2 text-xs">
                          {e.status === "ABERTO" && <button className="font-medium text-emerald-700 underline" onClick={() => { setPaying(e); setPay({ paid_at: todayKey(), paid_amount: String(e.amount), payment_method: kind === "RECEBER" && e.health_plan ? "CONVENIO" : "PIX" }); }}>{kind === "RECEBER" ? "Receber" : "Pagar"}</button>}
                          {e.status === "ABERTO" && <button className="text-brand-700 underline" onClick={() => setForm({ entry: e })}>Editar</button>}
                          {e.status === "ABERTO" && <button className="text-red-600 underline" onClick={() => { setCancelling(e); setReason(""); }}>Cancelar</button>}
                          {e.status === "PAGO" && <button className="text-slate-600 underline" onClick={() => run(async () => { await api(`/finance/entries/${e.id}/reopen`, { method: "POST" }); mutate(); }, "Baixa estornada")}>Estornar</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {form && <EntryForm kind={kind} initial={form.entry} onClose={() => setForm(null)} onSaved={() => { setForm(null); mutate(); }} />}
      <Modal open={!!paying} onClose={() => setPaying(null)} title={kind === "RECEBER" ? "Registrar recebimento" : "Registrar pagamento"} footer={<><Button variant="secondary" onClick={() => setPaying(null)}>Cancelar</Button><Button variant="success" loading={busy} onClick={() => run(async () => {
        await api(`/finance/entries/${paying!.id}/pay`, { method: "POST", body: { paid_at: pay.paid_at, paid_amount: pay.paid_amount ? parseMoney(pay.paid_amount) : null, payment_method: pay.payment_method } });
        setPaying(null);
        mutate();
      }, "Baixa registrada")}>Confirmar</Button></>}>
        {paying && (
          <div className="grid gap-3 sm:grid-cols-2">
            <p className="text-sm sm:col-span-2">{paying.description} · <strong>{money(paying.amount)}</strong></p>
            <TextField label="Data" type="date" value={pay.paid_at} onChange={(v) => setPay({ ...pay, paid_at: v })} />
            <TextField label="Valor" inputMode="decimal" value={pay.paid_amount} onChange={(v) => setPay({ ...pay, paid_amount: v })} />
            <SelectField label="Forma de pagamento" className="sm:col-span-2" value={pay.payment_method} onChange={(v) => setPay({ ...pay, payment_method: v })} options={Object.entries(PAYMENT_METHOD_LABEL).map(([value, label]) => ({ value, label }))} />
          </div>
        )}
      </Modal>
      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="Cancelar lançamento" footer={<><Button variant="secondary" onClick={() => setCancelling(null)}>Voltar</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={() => run(async () => {
        await api(`/finance/entries/${cancelling!.id}/cancel`, { method: "POST", body: { reason } });
        setCancelling(null);
        mutate();
      }, "Lançamento cancelado")}>Cancelar lançamento</Button></>}>
        <p className="mb-3 text-sm text-slate-600">Lançamentos não são excluídos: ficam registrados como cancelados.</p>
        <TextAreaField label="Motivo" required value={reason} onChange={setReason} />
      </Modal>
    </div>
  );
}

function SummaryTab() {
  const [start, setStart] = useState(firstOfMonth());
  const [end, setEnd] = useState(lastOfMonth());
  const { data, error, isLoading } = useApi<{ received: number; paid: number; to_receive: number; to_pay: number; balance: number | null; by_category: { kind: string; category: string; status: string; total: number; n: number }[] }>(`/finance/summary${qs({ start, end })}`);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap gap-3">
          <TextField label="De" type="date" value={start} onChange={setStart} />
          <TextField label="Até" type="date" value={end} onChange={setEnd} />
        </div>
      </Card>
      <ErrorBox error={error} />
      {isLoading || !data ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Card><p className="text-sm text-slate-500">Recebido</p><p className="text-xl font-bold text-emerald-700">{money(data.received)}</p></Card>
            <Card><p className="text-sm text-slate-500">A receber</p><p className="text-xl font-bold">{money(data.to_receive)}</p></Card>
            <Card><p className="text-sm text-slate-500">Pago</p><p className="text-xl font-bold text-red-700">{money(data.paid)}</p></Card>
            <Card><p className="text-sm text-slate-500">A pagar</p><p className="text-xl font-bold">{money(data.to_pay)}</p></Card>
            {data.balance !== null && <Card><p className="text-sm text-slate-500">Saldo realizado</p><p className="text-xl font-bold">{money(data.balance)}</p></Card>}
          </div>
          <Card title="Por categoria">
            {!data.by_category.length ? <Empty title="Sem lançamentos no período" /> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2">Tipo</th><th>Categoria</th><th>Situação</th><th className="text-right">Qtde</th><th className="text-right">Total</th></tr></thead>
                <tbody>
                  {data.by_category.sort((a, b) => a.kind.localeCompare(b.kind) || b.total - a.total).map((r, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="py-1.5">{r.kind === "RECEBER" ? "Receita" : "Despesa"}</td><td>{r.category}</td><td>{r.status === "PAGO" ? "Realizado" : "Previsto"}</td>
                      <td className="text-right">{r.n}</td><td className="text-right tabular-nums">{money(r.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function FinancePage() {
  const { can } = useAuth();
  const params = useSearchParams();
  const tabs: { value: Tab; label: string }[] = [];
  if (can("finance.receivable")) tabs.push({ value: "receber", label: "Contas a receber" });
  if (can("finance.payable")) tabs.push({ value: "pagar", label: "Contas a pagar" });
  tabs.push({ value: "resumo", label: "Resumo" });
  const initial = (params.get("aba") as Tab) ?? tabs[0].value;
  const [tab, setTab] = useState<Tab>(tabs.some((t) => t.value === initial) ? initial : tabs[0].value);
  return (
    <div>
      <PageHeader title="Financeiro" subtitle="Recebimentos de consultas, exames e convênios; despesas com materiais, procedimentos, patrimônio e outras." />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === "receber" && <EntriesTab key="r" kind="RECEBER" />}
      {tab === "pagar" && <EntriesTab key="p" kind="PAGAR" />}
      {tab === "resumo" && <SummaryTab />}
    </div>
  );
}

export default function Page() {
  return <Suspense><FinancePage /></Suspense>;
}
