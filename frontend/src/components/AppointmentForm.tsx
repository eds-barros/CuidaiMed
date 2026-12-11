"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { brasiliaISO, localDateKey, money, parseMoney, timeBR } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Appointment, Doctor, HealthPlan, PatientBrief, Procedure, Specialty } from "@/lib/types";
import { PatientPicker } from "./PatientPicker";
import { Button, cx, ErrorBox, Modal, SelectField, TextAreaField, TextField } from "./ui";

interface Slot { start: string; time: string; available: boolean }

export function AppointmentForm({ open, onClose, onSaved, initialDate, editing }: { open: boolean; onClose: () => void; onSaved: (a: Appointment) => void; initialDate: string; editing?: Appointment | null }) {
  const [type, setType] = useState<"CONSULTA" | "PROCEDIMENTO">("CONSULTA");
  const [patient, setPatient] = useState<PatientBrief | null>(null);
  const [specialtyId, setSpecialtyId] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [procedureId, setProcedureId] = useState("");
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState("");
  const [duration, setDuration] = useState("");
  const [paymentType, setPaymentType] = useState("PARTICULAR");
  const [planId, setPlanId] = useState("");
  const [price, setPrice] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [slots, setSlots] = useState<Slot[] | null>(null);

  const { data: specs } = useApi<Specialty[]>(open ? "/specialties?with_counts=true" : null);
  const { data: doctors } = useApi<Doctor[]>(open ? `/doctors${specialtyId ? `?specialty_id=${specialtyId}` : ""}` : null);
  const { data: procs } = useApi<Procedure[]>(open ? "/procedures" : null);
  const { data: plans } = useApi<HealthPlan[]>(open ? "/health-plans" : null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setType(editing.type);
      setPatient(editing.patient);
      setDoctorId(editing.doctor?.id ?? "");
      setSpecialtyId("");
      setProcedureId(editing.procedure?.id ?? "");
      setDate(localDateKey(editing.start_at));
      setTime(timeBR(editing.start_at));
      setDuration(String(Math.round((+new Date(editing.end_at) - +new Date(editing.start_at)) / 60000)));
      setPaymentType(editing.payment_type);
      setPlanId(editing.health_plan?.id ?? "");
      setPrice(editing.price != null ? String(editing.price) : "");
      setNotes(editing.notes ?? "");
    } else {
      setType("CONSULTA");
      setPatient(null);
      setDoctorId("");
      setProcedureId("");
      setDate(initialDate);
      setTime("");
      setDuration("");
      setPaymentType("PARTICULAR");
      setPlanId("");
      setPrice("");
      setNotes("");
    }
  }, [open, editing, initialDate]);

  // Plano do paciente como padrão
  useEffect(() => {
    if (!patient || editing) return;
    api<{ health_plan_id: string | null }>(`/patients/${patient.id}`).then((p) => {
      if (p.health_plan_id) {
        setPaymentType("CONVENIO");
        setPlanId(p.health_plan_id);
      }
    }).catch(() => undefined);
  }, [patient, editing]);

  // Horários livres do médico (RN-45)
  useEffect(() => {
    if (!open || !doctorId || !date) {
      setSlots(null);
      return;
    }
    const proc = procs?.find((p) => p.id === procedureId);
    const dur = duration || (type === "PROCEDIMENTO" && proc ? String(proc.duration_minutes) : "");
    api<{ slots: Slot[] }>(`/appointments/availability?doctor_id=${doctorId}&day=${date}${dur ? `&duration=${dur}` : ""}`)
      .then((r) => setSlots(r.slots))
      .catch(() => setSlots(null));
  }, [open, doctorId, date, duration, type, procedureId, procs]);

  const selectedProc = procs?.find((p) => p.id === procedureId);
  const selectedDoctor = doctors?.find((d) => d.id === doctorId);
  const defaultPrice = type === "PROCEDIMENTO" ? selectedProc?.price : selectedDoctor?.clinic_link?.consultation_price;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!patient) return setError(new Error("Selecione o paciente"));
    if (!time) return setError(new Error("Informe o horário"));
    setBusy(true);
    setError(null);
    try {
      const body = {
        type,
        patient_id: patient.id,
        doctor_id: doctorId || null,
        procedure_id: type === "PROCEDIMENTO" ? procedureId || null : null,
        start_at: brasiliaISO(date, time),
        duration_minutes: duration ? Number(duration) : null,
        payment_type: paymentType,
        health_plan_id: paymentType === "CONVENIO" ? planId || null : null,
        price: price !== "" ? Number(parseMoney(price)) : null,
        notes: notes || null,
      };
      const saved = await api<Appointment>(editing ? `/appointments/${editing.id}` : "/appointments", { method: editing ? "PUT" : "POST", body });
      onSaved(saved);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={editing ? "Remarcar / editar agendamento" : "Novo agendamento"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button form="appt-form" type="submit" loading={busy}>{editing ? "Salvar alterações" : "Agendar"}</Button>
        </>
      }
    >
      <form id="appt-form" onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        <fieldset className="md:col-span-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">Tipo</legend>
          <div className="flex gap-2">
            {(["CONSULTA", "PROCEDIMENTO"] as const).map((t) => (
              <button
                type="button"
                key={t}
                aria-pressed={type === t}
                onClick={() => setType(t)}
                className={cx("rounded-lg border px-4 py-2 text-sm", type === t ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-slate-300")}
              >
                {t === "CONSULTA" ? "Consulta" : "Exame / procedimento"}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="md:col-span-2">
          <PatientPicker value={patient} onChange={setPatient} required />
        </div>
        {type === "PROCEDIMENTO" && (
          <SelectField
            label="Exame / procedimento"
            required
            className="md:col-span-2"
            value={procedureId}
            onChange={setProcedureId}
            placeholder="Selecione"
            options={(procs ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.duration_minutes} min · ${money(p.price)})` }))}
          />
        )}
        <SelectField
          label="Especialidade"
          value={specialtyId}
          onChange={(v) => {
            setSpecialtyId(v);
            setDoctorId("");
          }}
          placeholder="Todas"
          options={(specs ?? []).filter((s) => (s.doctor_count ?? 0) > 0).map((s) => ({ value: s.id, label: `${s.name} (${s.doctor_count})` }))}
        />
        <SelectField
          label={type === "CONSULTA" ? "Médico" : "Médico responsável (opcional)"}
          required={type === "CONSULTA"}
          value={doctorId}
          onChange={setDoctorId}
          placeholder={type === "CONSULTA" ? "Selecione" : "Sem médico"}
          options={(doctors ?? []).map((d) => ({ value: d.id, label: `${d.name} — ${d.specialty?.name ?? ""}` }))}
        />
        <TextField label="Data" type="date" value={date} onChange={setDate} required />
        <TextField label="Horário" type="time" value={time} onChange={setTime} required step={300} />
        {slots && (
          <div className="md:col-span-2">
            <p className="mb-1 text-sm font-medium text-slate-700">Horários do médico neste dia</p>
            {slots.length === 0 ? (
              <p className="text-sm text-slate-500">Médico não atende nesta data.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {slots.map((s) => (
                  <button
                    type="button"
                    key={s.start}
                    disabled={!s.available}
                    onClick={() => setTime(s.time)}
                    aria-pressed={time === s.time}
                    className={cx(
                      "rounded-md border px-2 py-1 text-xs tabular-nums",
                      !s.available && "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through",
                      s.available && (time === s.time ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100"),
                    )}
                  >
                    {s.time}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <TextField label="Duração (min)" type="number" min={5} max={480} value={duration} onChange={setDuration} hint="Vazio = duração padrão do médico/exame" />
        <SelectField label="Pagamento" value={paymentType} onChange={setPaymentType} options={[{ value: "PARTICULAR", label: "Particular" }, { value: "CONVENIO", label: "Convênio / plano de saúde" }]} />
        {paymentType === "CONVENIO" && (
          <SelectField label="Convênio" required value={planId} onChange={setPlanId} placeholder="Selecione" options={(plans ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        )}
        <TextField label="Valor (R$)" inputMode="decimal" value={price} onChange={setPrice} hint={defaultPrice != null ? `Padrão: ${money(defaultPrice)}` : undefined} />
        <TextAreaField label="Observações" className="md:col-span-2" value={notes} onChange={setNotes} />
        {selectedProc?.preparation && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 md:col-span-2"><strong>Preparo:</strong> {selectedProc.preparation}</p>
        )}
        <div className="md:col-span-2"><ErrorBox error={error} /></div>
      </form>
    </Modal>
  );
}
