"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Loading, Modal, PageHeader, TextAreaField, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { money, parseMoney } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useCanEditPlatform } from "@/components/admin/CompanyForm";
import type { Plan } from "@/lib/types";

interface PlanForm { id?: string; name: string; description: string; max_clinics: string; max_users: string; monthly_price: string; annual_price: string; active: boolean }

const toForm = (p?: Plan): PlanForm => ({
  id: p?.id, name: p?.name ?? "", description: p?.description ?? "", active: p?.active ?? true,
  max_clinics: p?.max_clinics?.toString() ?? "", max_users: p?.max_users?.toString() ?? "",
  monthly_price: p?.monthly_price != null ? p.monthly_price.toFixed(2).replace(".", ",") : "",
  annual_price: p?.annual_price != null ? p.annual_price.toFixed(2).replace(".", ",") : "",
});

const limit = (n: number | null, unit: string) => (n == null ? "Ilimitado" : `${n} ${unit}`);

export default function PlansPage() {
  const { data, error, isLoading, mutate } = useApi<Plan[]>("/admin/plans");
  const [form, setForm] = useState<PlanForm | null>(null);
  const [formError, setFormError] = useState<unknown>(null);
  const { run, busy } = useAction();
  const canEdit = useCanEditPlatform();

  const save = () => run(async () => {
    setFormError(null);
    const f = form!;
    const body = {
      name: f.name, description: f.description || null, active: f.active,
      max_clinics: f.max_clinics ? Number(f.max_clinics) : null,
      max_users: f.max_users ? Number(f.max_users) : null,
      monthly_price: f.monthly_price ? parseMoney(f.monthly_price) : null,
      annual_price: f.annual_price ? parseMoney(f.annual_price) : null,
    };
    try {
      await api(f.id ? `/admin/plans/${f.id}` : "/admin/plans", { method: f.id ? "PUT" : "POST", body });
      setForm(null);
      mutate();
    } catch (e) { setFormError(e); throw e; }
  }, "Plano salvo");

  return (
    <div>
      <PageHeader title="Planos" subtitle="Limites de filiais e usuários aplicados às empresas clientes" actions={canEdit && <Button onClick={() => { setFormError(null); setForm(toForm()); }}>+ Novo plano</Button>} />
      <ErrorBox error={error} />
      {isLoading ? <Loading /> : !data?.length ? <Empty title="Nenhum plano cadastrado">Empresas sem plano não têm limites.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => (
            <Card key={p.id} title={<span className="flex items-center gap-2">{p.name} {!p.active && <Badge>Inativo</Badge>}</span>}
              actions={canEdit && <Button size="sm" variant="secondary" onClick={() => { setFormError(null); setForm(toForm(p)); }}>Editar</Button>}>
              {p.description && <p className="mb-3 text-sm text-slate-600">{p.description}</p>}
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-slate-500">Filiais</dt><dd className="font-medium">{limit(p.max_clinics, "no máximo")}</dd>
                <dt className="text-slate-500">Usuários</dt><dd className="font-medium">{limit(p.max_users, "no máximo")}</dd>
                <dt className="text-slate-500">Mensal</dt><dd className="font-medium">{p.monthly_price != null ? money(p.monthly_price) : "—"}</dd>
                <dt className="text-slate-500">Anual</dt><dd className="font-medium">{p.annual_price != null ? money(p.annual_price) : "—"}</dd>
                <dt className="text-slate-500">Empresas no plano</dt><dd className="font-medium">{p.accounts_count ?? 0}</dd>
              </dl>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? "Editar plano" : "Novo plano"}
        footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancelar</Button><Button loading={busy} onClick={save}>Salvar</Button></>}>
        {form && (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField className="sm:col-span-2" label="Nome" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
            <TextAreaField className="sm:col-span-2" label="Descrição" rows={2} value={form.description} onChange={(v) => setForm({ ...form, description: v })} />
            <TextField label="Máximo de filiais" type="number" min={1} value={form.max_clinics} onChange={(v) => setForm({ ...form, max_clinics: v })} hint="Vazio = ilimitado" />
            <TextField label="Máximo de usuários" type="number" min={1} value={form.max_users} onChange={(v) => setForm({ ...form, max_users: v })} hint="Vazio = ilimitado" />
            <TextField label="Preço mensal (R$)" inputMode="decimal" value={form.monthly_price} onChange={(v) => setForm({ ...form, monthly_price: v })} hint="Valor da fatura no ciclo mensal" />
            <TextField label="Preço anual (R$)" inputMode="decimal" value={form.annual_price} onChange={(v) => setForm({ ...form, annual_price: v })} hint="Vazio = plano sem opção anual" />
            <label className="flex items-center gap-2 self-center text-sm">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Disponível para novas contratações
            </label>
            <div className="sm:col-span-2"><ErrorBox error={formError} /></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
