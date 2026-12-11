"use client";

import { useState } from "react";
import { Badge, Button, Card, ErrorBox, Loading, Modal, PageHeader, SelectField, Tabs, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { BillingPanel } from "@/components/billing/BillingPanel";
import { ClinicForm, cleanClinic, PasswordForm, type ClinicData } from "@/components/SettingsForms";
import { dateBR, dateTimeBR, ROLE_LABEL } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Doctor } from "@/lib/types";

type Tab = "clinica" | "usuarios" | "nova" | "assinatura" | "senha";
interface Member { id: string; name: string; email: string; roles: string[]; active: boolean; doctor: { id: string; name: string; crm: string; crm_uf: string } | null; last_login_at: string | null }

function Members() {
  const { data, mutate, isLoading } = useApi<Member[]>("/members");
  const doctors = useApi<Doctor[]>("/doctors");
  const [form, setForm] = useState<{ name: string; email: string; password: string; roles: string[]; doctor_id: string } | null>(null);
  const { run, busy } = useAction();
  const [error, setError] = useState<unknown>(null);
  if (isLoading) return <Loading />;
  const toggle = (r: string) => form && setForm({ ...form, roles: form.roles.includes(r) ? form.roles.filter((x) => x !== r) : [...form.roles, r] });

  return (
    <Card title="Usuários e perfis" actions={<Button onClick={() => { setError(null); setForm({ name: "", email: "", password: "", roles: ["SECRETARIA"], doctor_id: "" }); }}>+ Adicionar usuário</Button>}>
      <ul className="divide-y divide-slate-100">
        {data?.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium">{m.name} {!m.active && <Badge>Inativo</Badge>}</p>
              <p className="text-sm text-slate-500">{m.email}{m.doctor ? ` · ${m.doctor.name} (CRM ${m.doctor.crm}/${m.doctor.crm_uf})` : ""}</p>
              <p className="text-xs text-slate-500">Último acesso: {dateTimeBR(m.last_login_at)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {m.roles.map((r) => <Badge key={r} tone="blue">{ROLE_LABEL[r]}</Badge>)}
              <Button size="sm" variant="ghost" onClick={() => run(async () => { await api(`/members/${m.id}`, { method: "PATCH", body: { active: !m.active } }); mutate(); }, m.active ? "Acesso inativado" : "Acesso reativado")}>
                {m.active ? "Inativar" : "Reativar"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!form} onClose={() => setForm(null)} title="Adicionar usuário à clínica" footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
        setError(null);
        try {
          await api("/members", { method: "POST", body: { ...form, password: form!.password || null, doctor_id: form!.doctor_id || null } });
          setForm(null);
          mutate();
        } catch (e) { setError(e); }
      })}>Salvar</Button></>}>
        {form && (
          <div className="grid gap-3">
            <TextField label="Nome" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
            <TextField label="E-mail" type="email" required value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
            <TextField label="Senha inicial" type="password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} hint="Obrigatória para usuário novo. Se o e-mail já existir, o usuário é apenas vinculado." autoComplete="new-password" />
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Perfis</legend>
              <div className="flex gap-3">
                {Object.entries(ROLE_LABEL).map(([r, l]) => <label key={r} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={form.roles.includes(r)} onChange={() => toggle(r)} /> {l}</label>)}
              </div>
            </fieldset>
            {form.roles.includes("MEDICO") && (
              <SelectField label="Médico vinculado (obrigatório para perfil Médico)" required value={form.doctor_id} onChange={(v) => setForm({ ...form, doctor_id: v })} placeholder="Selecione" options={(doctors.data ?? []).filter((d) => !d.user_id).map((d) => ({ value: d.id, label: `${d.name} — CRM ${d.crm}/${d.crm_uf}` }))} />
            )}
            <ErrorBox error={error} />
          </div>
        )}
      </Modal>
    </Card>
  );
}

interface AccountInfo {
  name: string; plan: string | null; max_clinics: number | null; max_users: number | null;
  plan_expires_on: string | null; clinics_count: number; users_count: number;
}

function PlanCard({ info }: { info: AccountInfo }) {
  const limit = (used: number, max: number | null) => (max == null ? `${used} (ilimitado)` : `${used} de ${max}`);
  return (
    <Card title={`Empresa: ${info.name}`} className="mb-4">
      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-slate-500">Plano</dt><dd className="font-medium">{info.plan ?? "Sem plano contratado"}</dd></div>
        <div><dt className="text-slate-500">Filiais ativas</dt><dd className="font-medium">{limit(info.clinics_count, info.max_clinics)}</dd></div>
        <div><dt className="text-slate-500">Usuários ativos</dt><dd className="font-medium">{limit(info.users_count, info.max_users)}</dd></div>
        <div><dt className="text-slate-500">Vencimento</dt><dd className="font-medium">{info.plan_expires_on ? dateBR(info.plan_expires_on) : "—"}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-slate-500">Para ampliar o plano ou alterar dados da empresa, fale com o suporte da plataforma.</p>
    </Card>
  );
}

export default function SettingsPage() {
  const { can, reload, clinic: current } = useAuth();
  const admin = can("clinic.admin");
  const [tab, setTab] = useState<Tab>(admin ? "clinica" : "senha");
  const clinic = useApi<ClinicData & { account?: AccountInfo | null }>(admin ? "/clinics/current" : null);
  const tabs: { value: Tab; label: string }[] = admin
    ? [{ value: "clinica", label: "Dados da clínica" }, { value: "usuarios", label: "Usuários e perfis" }, { value: "nova", label: "Nova clínica" }, { value: "assinatura", label: "Assinatura" }, { value: "senha", label: "Minha senha" }]
    : [{ value: "senha", label: "Minha senha" }];

  return (
    <div>
      <PageHeader title="Configurações" />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === "clinica" && clinic.data?.account && <PlanCard info={clinic.data.account} />}
      {tab === "clinica" && (clinic.data ? (
        <Card title="Dados da clínica (usados no cabeçalho de receitas e atestados)">
          <ClinicForm initial={clinic.data} submitLabel="Salvar" onSubmit={async (d) => { await api("/clinics/current", { method: "PUT", body: cleanClinic(d) }); clinic.mutate(); reload(); }} />
        </Card>
      ) : <Loading />)}
      {tab === "usuarios" && <Members />}
      {tab === "nova" && (
        <Card title="Adicionar clínica à conta">
          <p className="mb-4 text-sm text-slate-500">Cada clínica tem seus próprios médicos vinculados, pacientes, agenda e financeiro. Você será gestor da nova clínica.</p>
          <ClinicForm initial={{ name: "" }} submitLabel="Criar clínica" onSubmit={async (d) => { await api("/clinics", { method: "POST", body: cleanClinic(d) }); await reload(); }} />
        </Card>
      )}
      {tab === "assinatura" && current && <BillingPanel accountId={current.account_id} />}
      {tab === "senha" && <PasswordForm />}
    </div>
  );
}
