"use client";

import { useState } from "react";
import { useCanEditPlatform } from "@/components/admin/CompanyForm";
import { Badge, Button, Card, Empty, ErrorBox, Loading, Modal, PageHeader, SelectField, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTimeBR } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { StaffMember } from "@/lib/types";

const ROLE = { ADMIN: "Administrador", SUPORTE: "Suporte (somente consulta)" } as const;

export default function StaffPage() {
  const { data, error, isLoading, mutate } = useApi<StaffMember[]>("/admin/staff");
  const canEdit = useCanEditPlatform();
  const { session } = useAuth();
  const { run, busy } = useAction();
  const [form, setForm] = useState<{ name: string; email: string; password: string; role: string } | null>(null);
  const [resetting, setResetting] = useState<StaffMember | null>(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<unknown>(null);

  const update = (m: StaffMember, body: Record<string, unknown>, msg: string) =>
    run(async () => { await api(`/admin/staff/${m.id}`, { method: "PUT", body }); mutate(); }, msg);

  return (
    <div>
      <PageHeader title="Equipe da plataforma" subtitle="Quem acessa este painel. Suporte consulta; Administrador consulta e altera. Nenhum nível acessa dados clínicos."
        actions={canEdit && <Button onClick={() => { setErr(null); setForm({ name: "", email: "", password: "", role: "SUPORTE" }); }}>+ Novo membro</Button>} />
      <ErrorBox error={error} />
      {isLoading ? <Loading /> : !data?.length ? <Empty title="Ninguém na equipe" /> : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {data.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">
                    {m.name} {m.id === session?.user.id && <span className="text-xs text-slate-500">(você)</span>}{" "}
                    <Badge tone={m.role === "ADMIN" ? "purple" : "blue"}>{ROLE[m.role]}</Badge>{" "}
                    {!m.active && <Badge tone="red">Inativo</Badge>}{" "}
                    {m.must_change_password && <Badge tone="amber">Senha provisória</Badge>}
                  </p>
                  <p className="text-sm text-slate-500">{m.email} · último acesso {dateTimeBR(m.last_login_at)}</p>
                </div>
                {canEdit && m.id !== session?.user.id && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => update(m, { role: m.role === "ADMIN" ? "SUPORTE" : "ADMIN" }, "Nível alterado")}>
                      Tornar {m.role === "ADMIN" ? "Suporte" : "Administrador"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setErr(null); setPw(""); setResetting(m); }}>Redefinir senha</Button>
                    <Button size="sm" variant="ghost" onClick={() => update(m, { active: !m.active }, m.active ? "Acesso inativado" : "Acesso reativado")}>
                      {m.active ? "Inativar" : "Reativar"}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title="Novo membro da equipe"
        footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
          setErr(null);
          try { await api("/admin/staff", { method: "POST", body: form }); setForm(null); mutate(); } catch (e) { setErr(e); throw e; }
        }, "Membro cadastrado")}>Salvar</Button></>}>
        {form && (
          <div className="grid gap-3">
            <TextField label="Nome" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
            <TextField label="E-mail" type="email" required autoComplete="off" value={form.email} onChange={(v) => setForm({ ...form, email: v })} hint="Use um e-mail exclusivo da equipe (sem vínculo com clínicas)" />
            <TextField label="Senha provisória" type="password" required autoComplete="new-password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} hint="Será trocada obrigatoriamente no primeiro acesso" />
            <SelectField label="Nível" value={form.role} onChange={(v) => setForm({ ...form, role: v })} options={[{ value: "SUPORTE", label: ROLE.SUPORTE }, { value: "ADMIN", label: ROLE.ADMIN }]} />
            <ErrorBox error={err} />
          </div>
        )}
      </Modal>

      <Modal open={!!resetting} onClose={() => setResetting(null)} title={`Redefinir senha de ${resetting?.name}`}
        footer={<><Button variant="secondary" onClick={() => setResetting(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
          setErr(null);
          try { await api(`/admin/staff/${resetting!.id}/password`, { method: "POST", body: { password: pw } }); setResetting(null); mutate(); } catch (e) { setErr(e); throw e; }
        }, "Senha redefinida")}>Redefinir</Button></>}>
        <div className="grid gap-3">
          <p className="text-sm text-slate-600">As sessões abertas serão encerradas e a troca será obrigatória no próximo acesso.</p>
          <TextField label="Senha provisória" type="password" required autoComplete="new-password" value={pw} onChange={setPw} />
          <ErrorBox error={err} />
        </div>
      </Modal>
    </div>
  );
}
