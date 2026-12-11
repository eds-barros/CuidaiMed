"use client";

import Link from "next/link";
import { addDays, endOfMonth, format, parseISO, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { useMemo, useState } from "react";
import { AppointmentForm } from "@/components/AppointmentForm";
import { MonthCalendar, type DayCount } from "@/components/MonthCalendar";
import { Badge, Button, Card, cx, Empty, ErrorBox, Loading, Modal, PageHeader, SelectField, Tabs, TextAreaField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ageLabel, CHANNEL_LABEL, dateBR, dateTimeBR, localDateKey, longDateBR, money, STATUS_LABEL, STATUS_TONE, timeBR, todayKey } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { Appointment, Doctor, Specialty } from "@/lib/types";

type View = "dia" | "semana" | "lista";

function ApptCard({ a, onOpen, compact }: { a: Appointment; onOpen: (a: Appointment) => void; compact?: boolean }) {
  const proc = a.type === "PROCEDIMENTO";
  return (
    <button
      onClick={() => onOpen(a)}
      className={cx(
        "w-full rounded-lg border-l-4 bg-white p-3 text-left shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-400",
        proc ? "border-l-violet-500" : "border-l-brand-500",
        a.status === "CANCELADA" && "opacity-60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-semibold tabular-nums text-slate-900">{timeBR(a.start_at)}–{timeBR(a.end_at)}</p>
        <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
      </div>
      <p className={cx("mt-1 font-medium text-slate-800", a.status === "CANCELADA" && "line-through")}>
        {a.patient.name} <span className="text-sm font-normal text-slate-500">· {ageLabel(a.patient.age)}</span>
      </p>
      {!compact && (
        <p className="text-xs text-slate-500">
          {proc ? <>🧪 {a.procedure?.name}</> : <>🩺 Consulta</>}
          {a.doctor && ` · ${a.doctor.name} (${a.doctor.specialty?.name ?? ""})`}
          {a.health_plan && ` · ${a.health_plan.name}`}
        </p>
      )}
    </button>
  );
}

function StatusActions({ a, onDone, onEdit }: { a: Appointment; onDone: (a: Appointment) => void; onEdit: () => void }) {
  const { isDoctor, session } = useAuth();
  const { run, busy } = useAction();
  const [mode, setMode] = useState<null | "cancel" | "confirm">(null);
  const [reason, setReason] = useState("");
  const [channel, setChannel] = useState("TELEFONE");
  const past = new Date(a.start_at) <= new Date();
  const open = a.status === "AGENDADA" || a.status === "CONFIRMADA";
  const startedToday = localDateKey(a.start_at) <= todayKey();
  const mine = isDoctor && a.doctor?.id === session?.user.doctor_id;

  const change = (status: string, extra: Record<string, string> = {}) =>
    run(async () => onDone(await api<Appointment>(`/appointments/${a.id}/status`, { method: "POST", body: { status, ...extra } })), `Status alterado para ${STATUS_LABEL[status]}`);

  if (mode === "cancel")
    return (
      <div className="space-y-3">
        <TextAreaField label="Motivo do cancelamento" required value={reason} onChange={setReason} />
        <div className="flex gap-2">
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={() => change("CANCELADA", { cancel_reason: reason })}>Confirmar cancelamento</Button>
          <Button variant="secondary" onClick={() => setMode(null)}>Voltar</Button>
        </div>
      </div>
    );
  if (mode === "confirm")
    return (
      <div className="space-y-3">
        <SelectField label="Confirmado por" value={channel} onChange={setChannel} options={Object.entries(CHANNEL_LABEL).map(([value, label]) => ({ value, label }))} />
        <div className="flex gap-2">
          <Button variant="success" loading={busy} onClick={() => change("CONFIRMADA", { confirmation_channel: channel })}>Registrar confirmação</Button>
          <Button variant="secondary" onClick={() => setMode(null)}>Voltar</Button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-wrap gap-2">
      {a.status === "AGENDADA" && <Button variant="success" onClick={() => setMode("confirm")}>Confirmar presença</Button>}
      {a.status === "CONFIRMADA" && <Button variant="secondary" loading={busy} onClick={() => change("AGENDADA")}>Desfazer confirmação</Button>}
      {open && startedToday && <Button loading={busy} onClick={() => change("REALIZADA")}>Marcar como realizada</Button>}
      {open && (
        <Button variant="secondary" disabled={!past} title={past ? "" : "Só após a data e hora da consulta (RN-43)"} loading={busy} onClick={() => change("FALTOU")}>
          Marcar falta
        </Button>
      )}
      {open && <Button variant="secondary" onClick={onEdit}>Remarcar</Button>}
      {open && <Button variant="danger" onClick={() => setMode("cancel")}>Cancelar</Button>}
      {mine && (a.status === "REALIZADA" || (open && startedToday)) && (
        <Link href={`/atendimento/${a.id}`} className="inline-flex items-center rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800">
          {a.status === "REALIZADA" ? "Abrir atendimento" : "Iniciar atendimento"}
        </Link>
      )}
    </div>
  );
}

export default function AgendaPage() {
  const { can } = useAuth();
  const [view, setView] = useState<View>("dia");
  const [selected, setSelected] = useState(todayKey());
  const [month, setMonth] = useState(() => parseISO(todayKey()));
  const [specialtyId, setSpecialtyId] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [type, setType] = useState("");
  const [hideCancelled, setHideCancelled] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Appointment | null>(null);
  const [detail, setDetail] = useState<Appointment | null>(null);

  const { data: specs } = useApi<Specialty[]>("/specialties?with_counts=true");
  const { data: doctors } = useApi<Doctor[]>(`/doctors${qs({ specialty_id: specialtyId })}`);

  const range = useMemo(() => {
    const d = parseISO(selected);
    if (view === "dia") return { start: selected, end: selected };
    if (view === "semana") {
      const s = startOfWeek(d, { weekStartsOn: 0 });
      return { start: format(s, "yyyy-MM-dd"), end: format(addDays(s, 6), "yyyy-MM-dd") };
    }
    return { start: format(startOfMonth(d), "yyyy-MM-dd"), end: format(endOfMonth(d), "yyyy-MM-dd") };
  }, [view, selected]);

  const filters = { doctor_id: doctorId, specialty_id: specialtyId, type };
  const list = useApi<Appointment[]>(`/appointments${qs({ ...filters, ...range })}`);
  const cal = useApi<DayCount>(`/appointments/calendar${qs({ month: format(month, "yyyy-MM"), doctor_id: doctorId, specialty_id: specialtyId })}`);

  const items = (list.data ?? []).filter((a) => !hideCancelled || a.status !== "CANCELADA");
  const refresh = () => {
    list.mutate();
    cal.mutate();
  };

  const byDay = useMemo(() => {
    const m: Record<string, Appointment[]> = {};
    for (const a of items) (m[localDateKey(a.start_at)] ||= []).push(a);
    return m;
  }, [items]);

  const dayStats = useMemo(() => {
    const s: Record<string, number> = {};
    for (const a of list.data ?? []) s[a.status] = (s[a.status] ?? 0) + 1;
    return s;
  }, [list.data]);

  return (
    <div>
      <PageHeader
        title="Agenda"
        subtitle="Consultas e exames na mesma agenda. Selecione o dia no calendário."
        actions={can("agenda.write") && <Button onClick={() => { setEditing(null); setFormOpen(true); }}>+ Novo agendamento</Button>}
      />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <Card>
            <MonthCalendar
              month={month}
              onMonth={setMonth}
              selected={selected}
              onSelect={(k) => {
                setSelected(k);
                if (view === "lista") setView("dia");
              }}
              counts={cal.data}
            />
            <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => { setSelected(todayKey()); setMonth(parseISO(todayKey())); }}>Ir para hoje</Button>
          </Card>
          <Card title="Filtros">
            <div className="space-y-3">
              <SelectField label="Especialidade" value={specialtyId} onChange={(v) => { setSpecialtyId(v); setDoctorId(""); }} placeholder="Todas" options={(specs ?? []).filter((s) => (s.doctor_count ?? 0) > 0).map((s) => ({ value: s.id, label: `${s.name} (${s.doctor_count})` }))} />
              <SelectField label="Médico" value={doctorId} onChange={setDoctorId} placeholder="Todos" options={(doctors ?? []).map((d) => ({ value: d.id, label: d.name }))} />
              <SelectField label="Tipo" value={type} onChange={setType} placeholder="Consultas e exames" options={[{ value: "CONSULTA", label: "Somente consultas" }, { value: "PROCEDIMENTO", label: "Somente exames/procedimentos" }]} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hideCancelled} onChange={(e) => setHideCancelled(e.target.checked)} /> Ocultar canceladas</label>
            </div>
          </Card>
        </div>

        <div className="min-w-0">
          <Tabs<View> value={view} onChange={setView} tabs={[{ value: "dia", label: "Dia" }, { value: "semana", label: "Semana" }, { value: "lista", label: "Lista do mês" }]} />
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              {view === "dia" && longDateBR(selected)}
              {view === "semana" && `Semana de ${dateBR(range.start)} a ${dateBR(range.end)}`}
              {view === "lista" && format(parseISO(selected), "MMMM 'de' yyyy", { locale: ptBR })}
            </h2>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {Object.entries(dayStats).map(([s, n]) => <Badge key={s} tone={STATUS_TONE[s]}>{STATUS_LABEL[s]}: {n}</Badge>)}
            </div>
          </div>
          <ErrorBox error={list.error} />
          {list.isLoading ? (
            <Loading />
          ) : view === "semana" ? (
            <div className="grid gap-3 md:grid-cols-7">
              {Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(range.start), i), "yyyy-MM-dd")).map((k) => (
                <div key={k} className="min-w-0">
                  <button onClick={() => { setSelected(k); setView("dia"); }} className={cx("mb-2 w-full rounded-md px-2 py-1 text-left text-sm font-semibold", k === todayKey() ? "bg-brand-600 text-white" : "bg-slate-100")}>
                    {format(parseISO(k), "EEE dd/MM", { locale: ptBR })}
                  </button>
                  <div className="space-y-2">
                    {(byDay[k] ?? []).map((a) => <ApptCard key={a.id} a={a} onOpen={setDetail} compact />)}
                    {!byDay[k] && <p className="px-1 text-xs text-slate-400">Livre</p>}
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <Empty title="Nenhum agendamento no período">Use “Novo agendamento” para marcar consultas ou exames.</Empty>
          ) : view === "dia" ? (
            <div className="space-y-2">{items.map((a) => <ApptCard key={a.id} a={a} onOpen={setDetail} />)}</div>
          ) : (
            <div className="space-y-5">
              {Object.keys(byDay).sort().map((k) => (
                <section key={k}>
                  <h3 className="mb-2 text-sm font-semibold capitalize text-slate-600">{format(parseISO(k), "EEEE, dd/MM", { locale: ptBR })} · {byDay[k].length}</h3>
                  <div className="space-y-2">{byDay[k].map((a) => <ApptCard key={a.id} a={a} onOpen={setDetail} />)}</div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      <AppointmentForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initialDate={selected}
        editing={editing}
        onSaved={(a) => {
          setFormOpen(false);
          setDetail(null);
          setSelected(localDateKey(a.start_at));
          refresh();
        }}
      />

      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail?.type === "PROCEDIMENTO" ? "Exame / procedimento" : "Consulta"} wide>
        {detail && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="text-xs uppercase text-slate-500">Paciente</p>
                <Link href={`/pacientes/${detail.patient.id}`} className="font-semibold text-brand-700 underline">{detail.patient.name}</Link>
                <p className="text-sm text-slate-600">{ageLabel(detail.patient.age)} · CPF {detail.patient.cpf} · {detail.patient.phone}</p>
              </div>
              <div>
                <p className="text-xs uppercase text-slate-500">Quando</p>
                <p className="font-semibold">{dateTimeBR(detail.start_at)} até {timeBR(detail.end_at)}</p>
                <Badge tone={STATUS_TONE[detail.status]}>{STATUS_LABEL[detail.status]}</Badge>
              </div>
              {detail.procedure && (
                <div>
                  <p className="text-xs uppercase text-slate-500">Exame / procedimento</p>
                  <p>{detail.procedure.name}</p>
                  {detail.procedure.preparation && <p className="text-xs text-amber-800">Preparo: {detail.procedure.preparation}</p>}
                </div>
              )}
              <div>
                <p className="text-xs uppercase text-slate-500">Médico</p>
                <p>{detail.doctor ? `${detail.doctor.name} — CRM ${detail.doctor.crm}/${detail.doctor.crm_uf}` : "—"}</p>
              </div>
              <div>
                <p className="text-xs uppercase text-slate-500">Pagamento</p>
                <p>{detail.payment_type === "CONVENIO" ? `Convênio: ${detail.health_plan?.name}` : "Particular"} · {money(detail.price)}</p>
              </div>
              {detail.confirmed_at && (
                <div>
                  <p className="text-xs uppercase text-slate-500">Confirmação</p>
                  <p>{dateTimeBR(detail.confirmed_at)} via {CHANNEL_LABEL[detail.confirmation_channel ?? ""] ?? "—"}</p>
                </div>
              )}
              {detail.cancel_reason && (
                <div className="sm:col-span-2">
                  <p className="text-xs uppercase text-slate-500">Motivo do cancelamento</p>
                  <p>{detail.cancel_reason} ({dateTimeBR(detail.cancelled_at)})</p>
                </div>
              )}
              {detail.notes && <p className="text-sm text-slate-600 sm:col-span-2">Obs.: {detail.notes}</p>}
            </div>
            {can("agenda.write") && (
              <StatusActions
                a={detail}
                onDone={(a) => { setDetail(a); refresh(); }}
                onEdit={() => { setEditing(detail); setFormOpen(true); }}
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
