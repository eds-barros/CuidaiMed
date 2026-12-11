"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, ButtonLink } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { ageLabel, dateBR, maskPhone } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { Patient } from "@/lib/types";

export default function PatientsPage() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [inactive, setInactive] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useApi<{ total: number; items: Patient[] }>(`/patients${qs({ q, include_inactive: inactive || undefined, page, page_size: 20 })}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / 20)) : 1;

  return (
    <div>
      <PageHeader title="Pacientes" subtitle={data ? `${data.total} paciente(s)` : undefined} actions={can("patient.write") && <ButtonLink href="/pacientes/novo">+ Novo paciente</ButtonLink>} />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Input aria-label="Buscar paciente" placeholder="Buscar por nome, CPF ou telefone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="max-w-md" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Incluir inativos</label>
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : !data?.items.length ? <Empty title="Nenhum paciente encontrado" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Nome</th><th className="pr-3">Idade</th><th className="pr-3">CPF</th><th className="pr-3">Nascimento</th><th className="pr-3">Telefone</th><th className="pr-3">Convênio</th><th></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2 pr-3"><Link href={`/pacientes/${p.id}`} className="font-medium text-brand-700 hover:underline">{p.name}</Link></td>
                    <td className="pr-3 whitespace-nowrap">{ageLabel(p.age)}</td>
                    <td className="pr-3 whitespace-nowrap tabular-nums">{p.cpf}</td>
                    <td className="pr-3">{dateBR(p.birth_date)}</td>
                    <td className="pr-3 whitespace-nowrap">{maskPhone(p.phone)}</td>
                    <td className="pr-3">{p.health_plan?.name ?? "Particular"}</td>
                    <td>{!p.active && <Badge>Inativo</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-sm">
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
            <span>Página {page} de {pages}</span>
            <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
