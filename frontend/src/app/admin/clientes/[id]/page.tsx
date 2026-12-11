"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AccessEditor, accessFromUser, accessBody, type AccessState } from "@/components/admin/AccessEditor";
import { companyBody, CompanyFields, companyToForm, emptyCompany, PLAN_STATUS_TONE, usage, useCanEditPlatform, type CompanyFormData } from "@/components/admin/CompanyForm";
import { InvoicesTable } from "@/components/admin/InvoicesTable";
import { ClinicForm, cleanClinic, type ClinicData } from "@/components/SettingsForms";
import { Badge, Button, Card, Empty, ErrorBox, Loading, Modal, PageHeader, Tabs, TextAreaField, TextField, useAction, ButtonLink } from "@/components/ui";
import { api } from "@/lib/api";
import { dateBR, dateTimeBR, isValidCNPJ, PLAN_STATUS_LABEL, ROLE_LABEL } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { CompanyClinic, CompanyDetail, CompanyUser } from "@/lib/types";

type Tab = "empresa" | "filiais" | "usuarios" | "cobranca";

function CompanyTab({ data, onSaved }: { data: CompanyDetail; onSaved: () => void }) {
  const [f, setF] = useState<CompanyFormData>(emptyCompany);
  const [error, setError] = useState<unknown>(null);
  const { run, busy } = useAction();
  const canEdit = useCanEditPlatform();
  useEffect(() => setF(companyToForm(data)), [data]);
  return (
    <Card title="Dados da empresa e plano">
      <form onSubmit={(e) => { e.preventDefault(); setError(null);
        if (f.cnpj && !isValidCNPJ(f.cnpj)) return setError(new Error("CNPJ inválido"));
        run(async () => {
          try { await api(`/admin/accounts/${data.id}`, { method: "PUT", body: companyBody(f) }); onSaved(); } catch (er) { setError(er); throw er; }
        }, "Dados da empresa salvos");
      }}>
        <fieldset disabled={!canEdit} className="disabled:opacity-80">
          <CompanyFields f={f} setF={setF} currentPlanId={data.plan?.id} />
        </fieldset>
        <ErrorBox error={error} />
        {canEdit && <div className="mt-4"><Button type="submit" loading={busy}>Salvar</Button></div>}
      </form>
    </Card>
  );
}

function BranchesTab({ data, onChange }: { data: CompanyDetail; onChange: () => void }) {
  const [editing, setEditing] = useState<CompanyClinic | null>(null);
  const [creating, setCreating] = useState(false);
  const [gestores, setGestores] = useState<string[]>([]);
  const { run } = useAction();
  const canEdit = useCanEditPlatform();
  const currentGestores = data.users.filter((u) => u.memberships.some((m) => m.active && m.roles.includes("GESTOR"))).map((u) => u.id);
  const limitReached = data.plan?.max_clinics != null && data.clinics_count >= data.plan.max_clinics;

  return (
    <Card
      title={`Filiais (${usage(data.clinics_count, data.plan?.max_clinics)} ativas)`}
      actions={canEdit && <Button disabled={limitReached} title={limitReached ? "Limite de filiais do plano atingido" : undefined} onClick={() => { setGestores(currentGestores); setCreating(true); }}>+ Nova filial</Button>}
    >
      {limitReached && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Limite de filiais do plano atingido. Altere o plano na aba Empresa para adicionar mais.</p>}
      <ul className="divide-y divide-slate-100">
        {data.clinics.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium">{c.name} {!c.active && <Badge tone="red">Inativa</Badge>}</p>
              <p className="text-sm text-slate-500">{[c.cnpj, c.city && `${c.city}${c.uf ? "/" + c.uf : ""}`, c.phone].filter(Boolean).join(" · ") || "Sem dados de contato"}</p>
              <p className="text-xs text-slate-500">{c.users_count} usuário(s) com acesso</p>
            </div>
            {canEdit && <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEditing(c)}>Editar</Button>
              <Button size="sm" variant="ghost" onClick={() => run(async () => {
                if (c.active && !confirm(`Inativar a filial ${c.name}? Os usuários perdem o acesso a ela; nenhum dado é excluído.`)) return;
                await api(`/admin/clinics/${c.id}/status`, { method: "POST", body: { active: !c.active } });
                onChange();
              }, c.active ? "Filial inativada" : "Filial reativada")}>
                {c.active ? "Inativar" : "Reativar"}
              </Button>
            </div>}
          </li>
        ))}
      </ul>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Editar filial`} wide>
        {editing && (
          <ClinicForm initial={editing as unknown as ClinicData} submitLabel="Salvar filial" onSubmit={async (d) => {
            await api(`/admin/clinics/${editing.id}`, { method: "PUT", body: cleanClinic(d) });
            setEditing(null);
            onChange();
          }} />
        )}
      </Modal>

      <Modal open={creating} onClose={() => setCreating(false)} title="Nova filial" wide>
        {creating && (
          <div className="grid gap-4">
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Gestores da nova filial</legend>
              {data.users.length === 0 ? <p className="text-sm text-slate-500">A empresa ainda não tem usuários.</p> : (
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {data.users.map((u) => (
                    <label key={u.id} className="flex items-center gap-1.5 text-sm">
                      <input type="checkbox" checked={gestores.includes(u.id)} onChange={() => setGestores(gestores.includes(u.id) ? gestores.filter((x) => x !== u.id) : [...gestores, u.id])} />
                      {u.name}
                    </label>
                  ))}
                </div>
              )}
              <p className="mt-1 text-xs text-slate-500">Os gestores atuais da empresa já vêm marcados. Os demais acessos podem ser dados na aba Usuários.</p>
            </fieldset>
            <ClinicForm initial={{ name: "" }} submitLabel="Criar filial" onSubmit={async (d) => {
              await api(`/admin/accounts/${data.id}/clinics`, { method: "POST", body: { ...cleanClinic(d), gestor_user_ids: gestores } });
              setCreating(false);
              onChange();
            }} />
          </div>
        )}
      </Modal>
    </Card>
  );
}

function UserModal({ data, user, onClose, onSaved }: { data: CompanyDetail; user: CompanyUser | null; onClose: () => void; onSaved: () => void }) {
  const isNew = !user;
  const [f, setF] = useState({ name: user?.name ?? "", email: user?.email ?? "", password: "" });
  const [access, setAccess] = useState<AccessState>(() => accessFromUser(data.clinics, user));
  const [error, setError] = useState<unknown>(null);
  const { run, busy } = useAction();

  const save = () => run(async () => {
    setError(null);
    const body = accessBody(access);
    try {
      if (isNew) {
        if (!body.length) throw new Error("Dê acesso a pelo menos uma filial");
        await api(`/admin/accounts/${data.id}/users`, { method: "POST", body: { ...f, password: f.password || null, access: body } });
      } else {
        if (!body.length && !confirm(`Remover todos os acessos de ${user!.name} nesta empresa?`)) return;
        await api(`/admin/accounts/${data.id}/users/${user!.id}`, { method: "PUT", body: { name: f.name, access: body } });
      }
      onSaved();
      onClose();
    } catch (er) { setError(er); throw er; }
  }, isNew ? "Usuário cadastrado" : "Acessos atualizados");

  return (
    <Modal open onClose={onClose} wide title={isNew ? "Novo usuário da empresa" : `Acessos de ${user!.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={save}>Salvar</Button></>}>
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Nome" required value={f.name} onChange={(v) => setF({ ...f, name: v })} />
          <TextField label="E-mail de acesso" type="email" required disabled={!isNew} value={f.email} onChange={(v) => setF({ ...f, email: v })} />
          {isNew && <TextField label="Senha inicial" type="password" autoComplete="new-password" value={f.password} onChange={(v) => setF({ ...f, password: v })} hint="Obrigatória para usuário novo na plataforma" />}
        </div>
        <AccessEditor clinics={data.clinics} userId={user?.id ?? null} value={access} onChange={setAccess} />
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function PasswordModal({ accountId, user, onClose }: { accountId: string; user: CompanyUser; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState<unknown>(null);
  const { run, busy } = useAction();
  return (
    <Modal open onClose={onClose} title={`Redefinir senha de ${user.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
        setError(null);
        try { await api(`/admin/accounts/${accountId}/users/${user.id}/password`, { method: "POST", body: { password: pw } }); onClose(); } catch (er) { setError(er); throw er; }
      }, "Senha redefinida")}>Redefinir</Button></>}>
      <div className="grid gap-3">
        <p className="text-sm text-slate-600">As sessões abertas do usuário serão encerradas. Informe a senha provisória por um canal seguro: o usuário terá de trocá-la no próximo acesso.</p>
        <TextField label="Nova senha" type="password" autoComplete="new-password" required value={pw} onChange={setPw} hint="Mínimo 8 caracteres, com letras e números" />
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function UsersTab({ data, onChange }: { data: CompanyDetail; onChange: () => void }) {
  const [editing, setEditing] = useState<CompanyUser | null | "new">(null);
  const [resetting, setResetting] = useState<CompanyUser | null>(null);
  const canEdit = useCanEditPlatform();
  const limitReached = data.plan?.max_users != null && data.users_count >= data.plan.max_users;
  return (
    <Card
      title={`Usuários (${usage(data.users_count, data.plan?.max_users)} ativos)`}
      actions={canEdit && <Button disabled={limitReached || !data.clinics.some((c) => c.active)} title={limitReached ? "Limite de usuários do plano atingido" : undefined} onClick={() => setEditing("new")}>+ Novo usuário</Button>}
    >
      {limitReached && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Limite de usuários do plano atingido. Altere o plano na aba Empresa ou inative acessos para liberar vagas.</p>}
      {!data.users.length ? <Empty title="Nenhum usuário" /> : (
        <ul className="divide-y divide-slate-100">
          {data.users.map((u) => {
            const active = u.memberships.filter((m) => m.active);
            return (
              <li key={u.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{u.name} {!active.length && <Badge>Sem acesso ativo</Badge>}</p>
                  <p className="text-sm text-slate-500">{u.email}{u.doctor ? ` · ${u.doctor.name} (CRM ${u.doctor.crm}/${u.doctor.crm_uf})` : ""}</p>
                  <ul className="mt-1 flex flex-col gap-0.5 text-sm">
                    {active.map((m) => (
                      <li key={m.id}>{m.clinic_name}: <span className="text-slate-600">{m.roles.map((r) => ROLE_LABEL[r]).join(", ")}</span></li>
                    ))}
                  </ul>
                  <p className="text-xs text-slate-500">Último acesso: {dateTimeBR(u.last_login_at)}</p>
                </div>
                {canEdit && <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>Editar acessos</Button>
                  <Button size="sm" variant="ghost" onClick={() => setResetting(u)}>Redefinir senha</Button>
                </div>}
              </li>
            );
          })}
        </ul>
      )}
      {editing && <UserModal data={data} user={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={onChange} />}
      {resetting && <PasswordModal accountId={data.id} user={resetting} onClose={() => setResetting(null)} />}
    </Card>
  );
}

function StatusModal({ data, onClose, onSaved }: { data: CompanyDetail; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const { run, busy } = useAction();
  const suspend = data.active;
  return (
    <Modal open onClose={onClose} title={suspend ? `Suspender ${data.name}` : `Reativar ${data.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant={suspend ? "danger" : "success"} loading={busy} onClick={() => run(async () => {
        setError(null);
        try { await api(`/admin/accounts/${data.id}/status`, { method: "POST", body: { active: !suspend, reason: reason || null } }); onSaved(); onClose(); } catch (er) { setError(er); throw er; }
      }, suspend ? "Empresa suspensa" : "Empresa reativada")}>{suspend ? "Suspender acesso" : "Reativar acesso"}</Button></>}>
      <div className="grid gap-3">
        <p className="text-sm text-slate-600">
          {suspend
            ? "Todos os usuários da empresa perdem o acesso imediatamente, em todas as filiais. Nenhum dado é excluído e o acesso pode ser reativado depois."
            : "Os usuários voltam a acessar as filiais ativas da empresa."}
        </p>
        {suspend && <TextAreaField label="Motivo da suspensão" required value={reason} onChange={setReason} rows={2} placeholder="Ex.: inadimplência, pedido do cliente" />}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export default function CompanyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isLoading, mutate } = useApi<CompanyDetail>(`/admin/accounts/${id}`);
  const [tab, setTab] = useState<Tab>("empresa");
  const [statusOpen, setStatusOpen] = useState(false);
  const canEdit = useCanEditPlatform();
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error ?? new Error("Empresa não encontrada")} />;

  return (
    <div>
      <PageHeader
        title={data.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {data.active ? <Badge tone="green">Ativa</Badge> : <Badge tone="red">Suspensa</Badge>}
            <Badge tone={PLAN_STATUS_TONE[data.plan_status]}>{data.plan?.name ?? "Sem plano"} · {PLAN_STATUS_LABEL[data.plan_status]}</Badge>
            {data.plan_expires_on && <span className="text-sm text-slate-500">vence {dateBR(data.plan_expires_on)}</span>}
            {data.plan_status === "EM_CARENCIA" && <span className="text-sm font-medium text-red-700">bloqueio em {dateBR(data.block_on)}</span>}
            <span className="text-sm text-slate-500">· cliente desde {dateBR(data.created_at)}</span>
          </span>
        }
        actions={
          <div className="flex gap-2">
            <ButtonLink href="/admin" variant="secondary">Voltar</ButtonLink>
            {canEdit && <Button variant={data.active ? "danger" : "success"} onClick={() => setStatusOpen(true)}>{data.active ? "Suspender" : "Reativar"}</Button>}
          </div>
        }
      />
      {!data.active && data.suspended_reason && (
        <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">Acesso suspenso. Motivo: {data.suspended_reason}</p>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: "empresa", label: "Empresa e plano" },
        { value: "filiais", label: `Filiais (${data.clinics.length})` },
        { value: "usuarios", label: `Usuários (${data.users.length})` },
        { value: "cobranca", label: "Cobrança" },
      ]} />
      {tab === "empresa" && <CompanyTab data={data} onSaved={() => mutate()} />}
      {tab === "filiais" && <BranchesTab data={data} onChange={() => mutate()} />}
      {tab === "usuarios" && <UsersTab data={data} onChange={() => mutate()} />}
      {tab === "cobranca" && <InvoicesTable accountId={data.id} onChange={() => mutate()} />}
      {statusOpen && <StatusModal data={data} onClose={() => setStatusOpen(false)} onSaved={() => mutate()} />}
    </div>
  );
}
