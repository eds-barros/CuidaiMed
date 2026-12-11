"use client";

import Link from "next/link";
import { useState } from "react";
import { PLAN_STATUS_TONE, usage, useCanEditPlatform } from "@/components/admin/CompanyForm";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Select, ButtonLink } from "@/components/ui";
import { dateBR, money, PLAN_STATUS_LABEL } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { AdminSummary, Company } from "@/lib/types";

const FILTERS = [
  { value: "todas", label: "Todas" },
  { value: "ativas", label: "Ativas" },
  { value: "suspensas", label: "Suspensas" },
  { value: "em_carencia", label: "Vencidas em carência" },
  { value: "bloqueadas", label: "Bloqueadas por vencimento" },
  { value: "vence_em_breve", label: "Vence em até 15 dias" },
  { value: "sem_plano", label: "Sem plano" },
];

function Stat({ label, value, onClick }: { label: string; value: number | string | undefined; onClick?: () => void }) {
  const body = (
    <>
      <span className="block text-2xl font-semibold tabular-nums">{value ?? "—"}</span>
      <span className="text-sm text-slate-500">{label}</span>
    </>
  );
  return onClick ? (
    <button onClick={onClick} className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-brand-400">{body}</button>
  ) : (
    <div className="rounded-xl border border-slate-200 bg-white p-4">{body}</div>
  );
}

export default function AdminCompaniesPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("todas");
  const [page, setPage] = useState(1);
  const canEdit = useCanEditPlatform();
  const summary = useApi<AdminSummary>("/admin/summary");
  const { data, error, isLoading } = useApi<{ total: number; items: Company[] }>(`/admin/accounts${qs({ q, status, page, page_size: 20 })}`, { keepPreviousData: true });
  const pages = data ? Math.max(1, Math.ceil(data.total / 20)) : 1;
  const filter = (s: string) => { setStatus(s); setPage(1); };

  return (
    <div>
      <PageHeader
        title="Clientes"
        subtitle="Empresas que usam a plataforma, com suas filiais e usuários"
        actions={canEdit && <ButtonLink href="/admin/clientes/novo">+ Novo cliente</ButtonLink>}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Empresas ativas" value={summary.data?.active} onClick={() => filter("ativas")} />
        <Stat label="Suspensas" value={summary.data?.suspended} onClick={() => filter("suspensas")} />
        <Stat label="Em carência" value={summary.data?.grace} onClick={() => filter("em_carencia")} />
        <Stat label="Bloqueadas por vencimento" value={summary.data?.blocked} onClick={() => filter("bloqueadas")} />
        <Stat label="Vencem em 15 dias" value={summary.data?.expiring} onClick={() => filter("vence_em_breve")} />
        <Stat label="Filiais ativas" value={summary.data?.clinics} />
        <Stat label="Usuários ativos" value={summary.data?.users} />
        <Stat label="Faturas em aberto" value={summary.data ? `${summary.data.invoices_open} · ${money(summary.data.invoices_open_amount)}` : undefined} />
        <Stat label="Faturas vencidas" value={summary.data?.invoices_overdue} />
        <Stat label="Recebido no mês" value={summary.data ? money(summary.data.received_month) : undefined} />
      </div>

      <Card>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="busca">Buscar</label>
          <Input id="busca" placeholder="Buscar por nome, razão social, CNPJ ou e-mail" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <label className="sr-only" htmlFor="situacao">Situação</label>
          <Select id="situacao" value={status} onChange={(e) => filter(e.target.value)} className="sm:max-w-56">
            {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </Select>
        </div>
        <ErrorBox error={error} />
        {isLoading && !data ? <Loading /> : !data?.items.length ? (
          <Empty title="Nenhum cliente encontrado" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Empresa</th>
                  <th className="py-2 pr-3 font-medium">CNPJ</th>
                  <th className="py-2 pr-3 font-medium">Plano</th>
                  <th className="py-2 pr-3 text-right font-medium">Filiais</th>
                  <th className="py-2 pr-3 text-right font-medium">Usuários</th>
                  <th className="py-2 font-medium">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3">
                      <Link href={`/admin/clientes/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.name}</Link>
                      {c.legal_name && <p className="text-xs text-slate-500">{c.legal_name}</p>}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">{c.cnpj ?? "—"}</td>
                    <td className="py-2.5 pr-3">
                      {c.plan?.name ?? "—"}
                      {c.plan_expires_on && <p className="text-xs text-slate-500">vence {dateBR(c.plan_expires_on)}</p>}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{usage(c.clinics_count, c.plan?.max_clinics)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{usage(c.users_count, c.plan?.max_users)}</td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {c.active ? <Badge tone="green">Ativa</Badge> : <Badge tone="red">Suspensa</Badge>}
                        {c.active && c.plan_status !== "EM_DIA" && <Badge tone={PLAN_STATUS_TONE[c.plan_status]}>{PLAN_STATUS_LABEL[c.plan_status]}</Badge>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
            <span>Página {page} de {pages}</span>
            <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
