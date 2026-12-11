"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Modal, PageHeader, SelectField, Tabs, TextField, useAction } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { money, parseMoney, UFS, WEEKDAYS } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { Doctor, Specialty } from "@/lib/types";

function DoctorFormModal({ open, onClose, onSaved, initial, specs }: { open: boolean; onClose: () => void; onSaved: () => void; initial: Doctor | null; specs: Specialty[] }) {
  const [f, setF] = useState(() => ({ name: initial?.name ?? "", crm: initial?.crm ?? "", crm_uf: initial?.crm_uf ?? "SP", specialty_id: initial?.specialty?.id ?? "", rqe: initial?.rqe ?? "", email: initial?.email ?? "", phone: initial?.phone ?? "" }));
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function submit(linkExisting = false) {
    setBusy(true);
    setError(null);
    try {
      const body = { ...f, rqe: f.rqe || null, email: f.email || null, phone: f.phone || null };
      if (initial) await api(`/doctors/${initial.id}`, { method: "PUT", body: { name: body.name, specialty_id: body.specialty_id, rqe: body.rqe, email: body.email, phone: body.phone } });
      else await api("/doctors", { method: "POST", body: { ...body, link_existing: linkExisting } });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.message.includes("Confirme")) setLink(err.message);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? "Editar médico" : "Novo médico"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={() => submit(false)}>Salvar</Button></>}
    >
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
        <TextField label="Nome" className="sm:col-span-2" required value={f.name} onChange={set("name")} />
        <TextField label="CRM" required value={f.crm} onChange={set("crm")} disabled={!!initial} inputMode="numeric" />
        <SelectField label="UF do CRM" value={f.crm_uf} onChange={set("crm_uf")} disabled={!!initial} options={UFS.map((u) => ({ value: u, label: u }))} />
        <SelectField label="Especialidade" className="sm:col-span-2" required value={f.specialty_id} onChange={set("specialty_id")} placeholder="Selecione" options={specs.map((s) => ({ value: s.id, label: s.name }))} />
        <TextField label="RQE (opcional)" value={f.rqe} onChange={set("rqe")} />
        <TextField label="Telefone" value={f.phone} onChange={set("phone")} />
        <TextField label="E-mail" type="email" className="sm:col-span-2" value={f.email} onChange={set("email")} />
      </form>
      {link && (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p>{link}</p>
          <Button className="mt-2" size="sm" loading={busy} onClick={() => submit(true)}>Vincular médico existente a esta clínica</Button>
        </div>
      )}
      <div className="mt-3"><ErrorBox error={error} /></div>
    </Modal>
  );
}

function ScheduleModal({ doctor, onClose, onSaved }: { doctor: Doctor; onClose: () => void; onSaved: () => void }) {
  const l = doctor.clinic_link!;
  const [days, setDays] = useState<number[]>(l.work_days);
  const [start, setStart] = useState(l.work_start);
  const [end, setEnd] = useState(l.work_end);
  const [slot, setSlot] = useState(String(l.slot_minutes));
  const [price, setPrice] = useState(l.consultation_price != null ? String(l.consultation_price) : "");
  const { run, busy } = useAction();
  return (
    <Modal
      open
      onClose={onClose}
      title={`Horário de atendimento — ${doctor.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button loading={busy} onClick={() => run(async () => {
            await api(`/doctors/${doctor.id}/schedule`, { method: "PUT", body: { work_days: days, work_start: start, work_end: end, slot_minutes: Number(slot), consultation_price: price ? Number(parseMoney(price)) : null } });
            onSaved();
          }, "Horário salvo")}>Salvar</Button>
        </>
      }
    >
      <fieldset className="mb-4">
        <legend className="mb-2 text-sm font-medium">Dias de atendimento</legend>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((w, i) => (
            <label key={i} className="flex items-center gap-1.5 rounded border px-2 py-1 text-sm">
              <input type="checkbox" checked={days.includes(i)} onChange={(e) => setDays(e.target.checked ? [...days, i] : days.filter((d) => d !== i))} /> {w}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Início" type="time" value={start} onChange={setStart} />
        <TextField label="Fim" type="time" value={end} onChange={setEnd} />
        <TextField label="Duração padrão da consulta (min)" type="number" min={5} value={slot} onChange={setSlot} />
        <TextField label="Valor da consulta particular (R$)" inputMode="decimal" value={price} onChange={setPrice} />
      </div>
    </Modal>
  );
}

export default function DoctorsPage() {
  const { can } = useAuth();
  const [view, setView] = useState<"lista" | "especialidade">("especialidade");
  const [specialtyId, setSpecialtyId] = useState("");
  const [q, setQ] = useState("");
  const [inactive, setInactive] = useState(false);
  const [form, setForm] = useState<{ open: boolean; doctor: Doctor | null }>({ open: false, doctor: null });
  const [schedule, setSchedule] = useState<Doctor | null>(null);
  const { run } = useAction();
  const specs = useApi<Specialty[]>("/specialties?with_counts=true");
  const list = useApi<Doctor[]>(`/doctors${qs({ specialty_id: specialtyId, q, include_inactive: inactive || undefined })}`);
  const groups = useApi<{ specialty: Specialty; doctors: Doctor[] }[]>(view === "especialidade" ? "/doctors/by-specialty" : null);
  const refresh = () => { list.mutate(); groups.mutate(); specs.mutate(); };

  const row = (d: Doctor) => (
    <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <p className="font-medium">{d.name} {!d.clinic_link?.active && <Badge>Inativo</Badge>}</p>
        <p className="text-sm text-slate-500">CRM {d.crm}/{d.crm_uf}{d.rqe ? ` · RQE ${d.rqe}` : ""} · {d.specialty?.name}</p>
        {d.clinic_link && (
          <p className="text-xs text-slate-500">
            {d.clinic_link.work_days.map((x) => WEEKDAYS[x].slice(0, 3)).join(", ")} · {d.clinic_link.work_start}–{d.clinic_link.work_end} · {d.clinic_link.slot_minutes} min · {money(d.clinic_link.consultation_price)}
            {d.user_id && " · com acesso ao sistema"}
          </p>
        )}
      </div>
      {can("catalog.write") && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setSchedule(d)}>Horários</Button>
          <Button size="sm" variant="secondary" onClick={() => setForm({ open: true, doctor: d })}>Editar</Button>
          <Button size="sm" variant={d.clinic_link?.active ? "ghost" : "success"} onClick={() => run(async () => { await api(`/doctors/${d.id}/active`, { method: "PATCH", body: { active: !d.clinic_link?.active } }); refresh(); }, d.clinic_link?.active ? "Médico inativado" : "Médico reativado")}>
            {d.clinic_link?.active ? "Inativar" : "Reativar"}
          </Button>
        </div>
      )}
    </li>
  );

  return (
    <div>
      <PageHeader title="Médicos" subtitle="Médicos vinculados a esta clínica. CRM + UF é único no sistema." actions={can("catalog.write") && <Button onClick={() => setForm({ open: true, doctor: null })}>+ Novo médico</Button>} />
      <Tabs value={view} onChange={setView} tabs={[{ value: "especialidade", label: "Por especialidade" }, { value: "lista", label: "Lista e busca" }]} />
      {view === "lista" ? (
        <Card>
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <Input aria-label="Buscar" placeholder="Nome ou CRM" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
            <SelectField label="Especialidade" className="min-w-60" value={specialtyId} onChange={setSpecialtyId} placeholder="Todas" options={(specs.data ?? []).map((s) => ({ value: s.id, label: `${s.name}${s.doctor_count ? ` (${s.doctor_count})` : ""}` }))} />
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Incluir inativos</label>
          </div>
          <ErrorBox error={list.error} />
          {list.isLoading ? <Loading /> : !list.data?.length ? <Empty title="Nenhum médico encontrado" /> : <ul className="divide-y divide-slate-100">{list.data.map(row)}</ul>}
        </Card>
      ) : groups.isLoading ? <Loading /> : !groups.data?.length ? (
        <Empty title="Nenhum médico ativo cadastrado" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.data.map((g) => (
            <Card key={g.specialty.id} title={<>{g.specialty.name} <span className="text-sm font-normal text-slate-500">· {g.doctors.length} médico(s)</span></>}>
              <ul className="divide-y divide-slate-100">{g.doctors.map(row)}</ul>
            </Card>
          ))}
        </div>
      )}
      {form.open && specs.data && (
        <DoctorFormModal open initial={form.doctor} specs={specs.data} onClose={() => setForm({ open: false, doctor: null })} onSaved={() => { setForm({ open: false, doctor: null }); refresh(); }} />
      )}
      {schedule && <ScheduleModal doctor={schedule} onClose={() => setSchedule(null)} onSaved={() => { setSchedule(null); refresh(); }} />}
    </div>
  );
}
