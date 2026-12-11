"use client";

import { useEffect, useState } from "react";
import { Button, Card, ErrorBox, SelectField, TextField, useAction } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { maskCEP, maskCNPJ, maskPhone, UFS } from "@/lib/format";

export interface ClinicData { [k: string]: string | null | boolean | string[] | undefined; name: string }

export const CLINIC_FIELDS: [string, string, string?][] = [
  ["name", "Nome da clínica"], ["cnpj", "CNPJ"], ["phone", "Telefone"], ["email", "E-mail"], ["cep", "CEP"], ["street", "Logradouro"],
  ["number", "Número"], ["complement", "Complemento"], ["district", "Bairro"], ["city", "Cidade"],
];

export function ClinicForm({ initial, onSubmit, submitLabel }: { initial: ClinicData; onSubmit: (d: ClinicData) => Promise<void>; submitLabel: string }) {
  const [f, setF] = useState<ClinicData>(initial);
  const { run, busy } = useAction();
  useEffect(() => setF(initial), [initial]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(() => onSubmit(f), "Dados salvos"); }} className="grid gap-3 sm:grid-cols-4">
      {CLINIC_FIELDS.map(([k, l]) => (
        <TextField key={k} label={l} required={k === "name"} className={k === "name" || k === "street" ? "sm:col-span-2" : ""} value={(f[k] as string) ?? ""} onChange={(v) => setF({ ...f, [k]: k === "cep" ? maskCEP(v) : k === "cnpj" ? maskCNPJ(v) : k === "phone" ? maskPhone(v) : v })} />
      ))}
      <SelectField label="UF" value={(f.uf as string) ?? ""} onChange={(v) => setF({ ...f, uf: v })} placeholder="—" options={UFS.map((u) => ({ value: u, label: u }))} />
      <div className="sm:col-span-4"><Button type="submit" loading={busy}>{submitLabel}</Button></div>
    </form>
  );
}

export function cleanClinic(d: ClinicData) {
  const out: Record<string, string | null> = {};
  for (const [k] of [...CLINIC_FIELDS, ["uf", ""]]) out[k] = (d[k] as string) || null;
  out.name = d.name;
  return out;
}

export function PasswordForm() {
  const { changePassword } = useAuth();
  const [f, setF] = useState({ current_password: "", new_password: "", confirm: "" });
  const [error, setError] = useState<unknown>(null);
  const { run, busy } = useAction();
  return (
    <Card title="Alterar minha senha">
      <form className="grid max-w-md gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
        setError(null);
        if (f.new_password !== f.confirm) return setError(new Error("As senhas não conferem"));
        try {
          await changePassword(f.current_password, f.new_password); // encerra as outras sessões; esta recebe uma nova
          setF({ current_password: "", new_password: "", confirm: "" });
        } catch (er) { setError(er); throw er; }
      }, "Senha alterada"); }}>
        <TextField label="Senha atual" type="password" required value={f.current_password} onChange={(v) => setF({ ...f, current_password: v })} autoComplete="current-password" />
        <TextField label="Nova senha" type="password" required value={f.new_password} onChange={(v) => setF({ ...f, new_password: v })} hint="Mínimo 8 caracteres, com letras e números" autoComplete="new-password" />
        <TextField label="Confirmar nova senha" type="password" required value={f.confirm} onChange={(v) => setF({ ...f, confirm: v })} autoComplete="new-password" />
        <ErrorBox error={error} />
        <Button type="submit" loading={busy}>Alterar senha</Button>
      </form>
    </Card>
  );
}

