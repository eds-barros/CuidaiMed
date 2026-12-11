"use client";

import Link from "next/link";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { ADDRESS_LABEL, ageFrom, ageLabel, isValidCPF, maskCEP, maskCPF, maskPhone, onlyDigits, UFS } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Address, HealthPlan, Patient } from "@/lib/types";
import { Button, ErrorBox, SelectField, TextAreaField, TextField } from "./ui";

export type AddressDraft = Omit<Address, "id" | "active"> & { id?: string };

export const emptyAddress = (): AddressDraft => ({ type: "RESIDENCIAL", cep: "", street: "", number: "", complement: "", district: "", city: "", uf: "SP", is_primary: false });

export function AddressFields({ value, onChange }: { value: AddressDraft; onChange: (a: AddressDraft) => void }) {
  const set = (k: keyof AddressDraft) => (v: string) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-3 sm:grid-cols-6">
      <SelectField label="Tipo" className="sm:col-span-2" value={value.type} onChange={set("type")} options={Object.entries(ADDRESS_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
      <TextField label="CEP" className="sm:col-span-2" required value={value.cep} onChange={(v) => set("cep")(maskCEP(v))} inputMode="numeric" />
      <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-2">
        <input type="checkbox" checked={value.is_primary} onChange={(e) => onChange({ ...value, is_primary: e.target.checked })} /> Endereço principal
      </label>
      <TextField label="Logradouro" className="sm:col-span-4" required value={value.street} onChange={set("street")} />
      <TextField label="Número" className="sm:col-span-2" required value={value.number} onChange={set("number")} />
      <TextField label="Complemento" className="sm:col-span-2" value={value.complement ?? ""} onChange={set("complement")} />
      <TextField label="Bairro" className="sm:col-span-2" required value={value.district} onChange={set("district")} />
      <TextField label="Cidade" className="sm:col-span-1" required value={value.city} onChange={set("city")} />
      <SelectField label="UF" className="sm:col-span-1" value={value.uf} onChange={set("uf")} options={UFS.map((u) => ({ value: u, label: u }))} />
    </div>
  );
}

/** Cadastro/edição de paciente. Na criação, verifica duplicidade por CPF antes de salvar (RN-31). */
export function PatientForm({ initial, onSaved, onCancel }: { initial?: Patient; onSaved: (p: Patient) => void; onCancel?: () => void }) {
  const editing = !!initial;
  const [f, setF] = useState({
    name: initial?.name ?? "",
    cpf: initial?.cpf ?? "",
    birth_date: initial?.birth_date ?? "",
    sex: initial?.sex ?? "NAO_INFORMADO",
    phone: initial ? maskPhone(initial.phone) : "",
    email: initial?.email ?? "",
    health_plan_id: initial?.health_plan_id ?? "",
    health_plan_card: initial?.health_plan_card ?? "",
    notes: initial?.notes ?? "",
  });
  const [addresses, setAddresses] = useState<AddressDraft[]>(editing ? [] : [{ ...emptyAddress(), is_primary: true }]);
  const [duplicate, setDuplicate] = useState<Patient | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const { data: plans } = useApi<HealthPlan[]>("/health-plans");
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function checkDuplicate() {
    if (editing || !isValidCPF(f.cpf)) return;
    const r = await api<{ duplicate: boolean; patient: Patient | null }>(`/patients/check-duplicate?cpf=${onlyDigits(f.cpf)}`);
    setDuplicate(r.duplicate ? r.patient : null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidCPF(f.cpf)) return setError(new Error("CPF inválido"));
    if (duplicate) return;
    setBusy(true);
    setError(null);
    try {
      const body = {
        ...f,
        cpf: onlyDigits(f.cpf),
        phone: onlyDigits(f.phone),
        email: f.email || null,
        health_plan_id: f.health_plan_id || null,
        health_plan_card: f.health_plan_card || null,
        notes: f.notes || null,
        addresses: addresses.filter((a) => a.street || a.cep).map((a) => ({ ...a, complement: a.complement || null })),
      };
      const saved = await api<Patient>(editing ? `/patients/${initial!.id}` : "/patients", { method: editing ? "PUT" : "POST", body });
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const d = (err.data as { detail?: { patient?: Patient } })?.detail;
        if (d?.patient) setDuplicate(d.patient);
      }
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const age = f.birth_date ? ageFrom(f.birth_date) : null;

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-6">
        <TextField label="Nome completo" className="sm:col-span-4" required value={f.name} onChange={set("name")} />
        <TextField
          label="CPF"
          className="sm:col-span-2"
          required
          value={f.cpf}
          onChange={(v) => { set("cpf")(maskCPF(v)); setDuplicate(null); }}
          onBlur={checkDuplicate}
          inputMode="numeric"
          error={f.cpf.length >= 14 && !isValidCPF(f.cpf) ? "CPF inválido" : undefined}
        />
        <TextField label="Data de nascimento" type="date" className="sm:col-span-2" required value={f.birth_date} onChange={set("birth_date")} hint={age !== null && age >= 0 ? `Idade: ${ageLabel(age)}` : undefined} />
        <SelectField label="Sexo" className="sm:col-span-2" value={f.sex} onChange={set("sex")} options={[{ value: "FEMININO", label: "Feminino" }, { value: "MASCULINO", label: "Masculino" }, { value: "OUTRO", label: "Outro" }, { value: "NAO_INFORMADO", label: "Não informado" }]} />
        <TextField label="Telefone / celular" className="sm:col-span-2" required value={f.phone} onChange={(v) => set("phone")(maskPhone(v))} inputMode="tel" />
        <TextField label="E-mail" type="email" className="sm:col-span-3" value={f.email} onChange={set("email")} />
        <SelectField label="Convênio" className="sm:col-span-3" value={f.health_plan_id} onChange={set("health_plan_id")} placeholder="Particular (sem convênio)" options={(plans ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        {f.health_plan_id && <TextField label="Nº da carteirinha" className="sm:col-span-3" value={f.health_plan_card} onChange={set("health_plan_card")} />}
        <TextAreaField label="Observações administrativas" className="sm:col-span-6" value={f.notes} onChange={set("notes")} />
      </div>

      {duplicate && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Já existe um paciente com este CPF nesta clínica — o cadastro duplicado foi bloqueado.</p>
          <p className="mt-1">{duplicate.name} · {ageLabel(duplicate.age)} · {duplicate.phone}</p>
          <Link href={`/pacientes/${duplicate.id}`} className="mt-2 inline-block font-medium underline">Abrir cadastro existente</Link>
        </div>
      )}

      {!editing && (
        <fieldset className="space-y-4">
          <legend className="text-base font-semibold">Endereços</legend>
          {addresses.map((a, i) => (
            <div key={i} className="rounded-lg border border-slate-200 p-4">
              <div className="mb-2 flex justify-between">
                <span className="text-sm font-medium">Endereço {i + 1}</span>
                {addresses.length > 1 && <button type="button" className="text-sm text-red-600 underline" onClick={() => setAddresses(addresses.filter((_, j) => j !== i))}>Remover</button>}
              </div>
              <AddressFields
                value={a}
                onChange={(na) => setAddresses(addresses.map((x, j) => (j === i ? na : na.is_primary ? { ...x, is_primary: false } : x)))}
              />
            </div>
          ))}
          <Button type="button" variant="secondary" onClick={() => setAddresses([...addresses, { ...emptyAddress(), type: "TRABALHO" }])}>+ Adicionar outro endereço</Button>
        </fieldset>
      )}

      <ErrorBox error={error} />
      <div className="flex gap-2">
        <Button type="submit" loading={busy} disabled={!!duplicate}>{editing ? "Salvar" : "Cadastrar paciente"}</Button>
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancelar</Button>}
      </div>
    </form>
  );
}
