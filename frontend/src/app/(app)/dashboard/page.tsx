"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { ageLabel, dateBR, dateTimeBR, longDateBR, money, STATUS_LABEL, STATUS_TONE, timeBR } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Appointment, FinEntry } from "@/lib/types";

interface FinBlock { open_total: number; due_today: number; overdue_total: number; overdue_count: number; paid_this_month: number; overdue_items: FinEntry[] }
interface Dash {
  date: string;
  today: { total: number; by_status: Record<string, number>; appointments: Appointment[] };
  today_by_doctor: { doctor: string; specialty: string; total: number; done: number }[];
  no_show_30d: { no_shows: number; attended: number; rate: number };
  pending_confirmations: Appointment[];
  series_14d: { date: string; REALIZADA: number; FALTOU: number; CANCELADA: number; ABERTA: number }[];
  patients: { active: number; new_this_month: number };
  doctor?: { records_pending: number; unsigned_prescriptions: number; unsigned_documents: number };
  finance?: { receivable?: FinBlock; payable?: FinBlock; month_balance?: number };
}

// Paleta validada (scripts/validate_palette.js): realizadas × faltas.
const C_DONE = "#0d9488";
const C_MISS = "#d97706";

function Stat({ label, value, hint, href, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; href?: string; tone?: "warn" }) {
  const body = (
    <div className={`h-full rounded-xl border bg-white p-4 shadow-sm ${tone === "warn" ? "border-amber-300" : "border-slate-200"} ${href ? "transition hover:border-brand-400" : ""}`}>
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function AttendanceChart({ data }: { data: Dash["series_14d"] }) {
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...data.map((d) => d.REALIZADA + d.FALTOU));
  return (
    <Card
      title="Atendimentos realizados e faltas por dia (últimos 14 dias)"
      actions={<button className="text-sm text-brand-700 underline" onClick={() => setTable(!table)}>{table ? "Ver gráfico" : "Ver tabela"}</button>}
    >
      <div className="mb-3 flex gap-4 text-xs text-slate-600" aria-hidden={table}>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C_DONE }} /> Realizadas</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C_MISS }} /> Faltas</span>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate-500"><th className="py-1">Dia</th><th>Realizadas</th><th>Faltas</th><th>Canceladas</th></tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date} className="border-t border-slate-100"><td className="py-1">{dateBR(d.date)}</td><td>{d.REALIZADA}</td><td>{d.FALTOU}</td><td>{d.CANCELADA}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex h-44 items-end gap-1 border-b border-slate-200" role="img" aria-label="Gráfico de barras empilhadas de realizadas e faltas por dia; use 'Ver tabela' para os valores">
          {data.map((d) => {
            const total = d.REALIZADA + d.FALTOU;
            return (
              <div key={d.date} className="group relative flex h-full flex-1 flex-col items-center justify-end">
                <div className="pointer-events-none absolute -top-1 z-10 hidden -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow group-hover:block">
                  {dateBR(d.date)} · {d.REALIZADA} realizadas · {d.FALTOU} faltas
                </div>
                <div className="flex w-full max-w-7 flex-col justify-end gap-[2px]" style={{ height: `${(total / max) * 100}%` }}>
                  {d.FALTOU > 0 && <div className="rounded-t" style={{ background: C_MISS, flex: d.FALTOU }} />}
                  {d.REALIZADA > 0 && <div className={d.FALTOU > 0 ? "" : "rounded-t"} style={{ background: C_DONE, flex: d.REALIZADA }} />}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {!table && (
        <div className="mt-1 flex gap-1 text-[10px] text-slate-500">
          {data.map((d, i) => (
            <span key={d.date} className="flex-1 text-center">{i % 2 === 0 ? d.date.slice(8, 10) + "/" + d.date.slice(5, 7) : ""}</span>
          ))}
        </div>
      )}
    </Card>
  );
}

function ApptRow({ a, showDoctor = true }: { a: Appointment; showDoctor?: boolean }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="font-medium text-slate-800">
          <span className="mr-2 tabular-nums text-slate-500">{timeBR(a.start_at)}</span>
          {a.patient.name} <span className="text-sm font-normal text-slate-500">· {ageLabel(a.patient.age)}</span>
        </p>
        <p className="text-xs text-slate-500">
          {a.type === "PROCEDIMENTO" ? `Exame: ${a.procedure?.name}` : "Consulta"}
          {showDoctor && a.doctor ? ` · ${a.doctor.name}` : ""}
        </p>
      </div>
      <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
    </li>
  );
}

export default function DashboardPage() {
  const { session, clinic, isDoctor } = useAuth();
  const { data, error, isLoading } = useApi<Dash>("/dashboard", { refreshInterval: 60000 });
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const st = data.today.by_status;
  const rec = data.finance?.receivable;
  const pay = data.finance?.payable;

  return (
    <div className="space-y-6">
      <PageHeader title={`Olá, ${session?.user.name.split(" ")[0]}`} subtitle={`${clinic?.name} · ${longDateBR(data.date)}`} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Agendamentos hoje" value={data.today.total} hint={`${st.CONFIRMADA ?? 0} confirmados · ${st.REALIZADA ?? 0} realizados`} href="/agenda" />
        <Stat label="Confirmações pendentes (48h)" value={data.pending_confirmations.length} hint="Confirme por telefone/WhatsApp" href="/agenda" tone={data.pending_confirmations.length ? "warn" : undefined} />
        <Stat label="Taxa de faltas (30 dias)" value={`${data.no_show_30d.rate.toLocaleString("pt-BR")}%`} hint={`${data.no_show_30d.no_shows} faltas em ${data.no_show_30d.no_shows + data.no_show_30d.attended} atendimentos`} tone={data.no_show_30d.rate >= 15 ? "warn" : undefined} />
        <Stat label="Pacientes ativos" value={data.patients.active.toLocaleString("pt-BR")} hint={`${data.patients.new_this_month} novos este mês`} href="/pacientes" />
      </div>

      {isDoctor && data.doctor && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat label="Atendimentos sem registro no prontuário" value={data.doctor.records_pending} tone={data.doctor.records_pending ? "warn" : undefined} href="/agenda" />
          <Stat label="Receitas não assinadas" value={data.doctor.unsigned_prescriptions} tone={data.doctor.unsigned_prescriptions ? "warn" : undefined} />
          <Stat label="Documentos não assinados" value={data.doctor.unsigned_documents} tone={data.doctor.unsigned_documents ? "warn" : undefined} />
        </div>
      )}

      {data.finance && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {rec && <Stat label="A receber em aberto" value={money(rec.open_total)} hint={`${money(rec.due_today)} vence hoje`} href="/financeiro" />}
          {rec && <Stat label="Recebido no mês" value={money(rec.paid_this_month)} href="/financeiro" />}
          {rec && <Stat label="Recebimentos vencidos" value={money(rec.overdue_total)} hint={`${rec.overdue_count} lançamento(s)`} tone={rec.overdue_count ? "warn" : undefined} href="/financeiro" />}
          {pay && <Stat label="Contas a pagar vencidas" value={money(pay.overdue_total)} hint={`${pay.overdue_count} conta(s) · ${money(pay.open_total)} em aberto`} tone={pay.overdue_count ? "warn" : undefined} href="/financeiro?aba=pagar" />}
          {data.finance.month_balance !== undefined && <Stat label="Saldo do mês (recebido − pago)" value={money(data.finance.month_balance)} hint={pay ? `Pago no mês: ${money(pay.paid_this_month)}` : undefined} />}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Agenda de hoje" className="xl:col-span-2" actions={<Link href="/agenda" className="text-sm text-brand-700 underline">Abrir agenda</Link>}>
          {data.today.appointments.length === 0 ? (
            <Empty title="Nenhum agendamento hoje" />
          ) : (
            <ul className="divide-y divide-slate-100">{data.today.appointments.map((a) => <ApptRow key={a.id} a={a} />)}</ul>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Por médico hoje">
            {data.today_by_doctor.length === 0 ? (
              <p className="text-sm text-slate-500">Sem consultas hoje.</p>
            ) : (
              <ul className="space-y-3">
                {data.today_by_doctor.map((d) => (
                  <li key={d.doctor}>
                    <div className="flex justify-between text-sm"><span className="font-medium">{d.doctor}</span><span className="tabular-nums text-slate-600">{d.done}/{d.total}</span></div>
                    <p className="text-xs text-slate-500">{d.specialty}</p>
                    <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${d.total ? (d.done / d.total) * 100 : 0}%` }} /></div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Confirmações pendentes">
            {data.pending_confirmations.length === 0 ? (
              <p className="text-sm text-slate-500">Tudo confirmado nas próximas 48h.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.pending_confirmations.slice(0, 8).map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <p className="font-medium">{a.patient.name} <span className="font-normal text-slate-500">· {ageLabel(a.patient.age)}</span></p>
                    <p className="text-xs text-slate-500">{dateTimeBR(a.start_at)} · {a.patient.phone}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <AttendanceChart data={data.series_14d} />

      {(rec?.overdue_items.length || pay?.overdue_items.length) ? (
        <Card title="Lançamentos vencidos">
          <ul className="divide-y divide-slate-100 text-sm">
            {[...(rec?.overdue_items ?? []), ...(pay?.overdue_items ?? [])].map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  <Badge tone={e.kind === "RECEBER" ? "blue" : "purple"}>{e.kind === "RECEBER" ? "Receber" : "Pagar"}</Badge>{" "}
                  {e.description}
                </span>
                <span className="tabular-nums">{dateBR(e.due_date)} · <strong>{money(e.amount)}</strong></span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
