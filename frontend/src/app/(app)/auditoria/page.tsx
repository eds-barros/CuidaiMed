"use client";

import { useState } from "react";
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, SelectField } from "@/components/ui";
import { dateTimeBR } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";

interface Log { id: string; user_name: string | null; action: string; entity: string; entity_id: string | null; ip: string | null; created_at: string }
const ENTITIES = ["Prontuario", "RecordEntry", "Prescription", "ClinicalDocument", "Patient", "Appointment", "Doctor", "FinancialEntry", "Membership", "Clinic"];

export default function AuditPage() {
  const [entity, setEntity] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useApi<{ total: number; items: Log[] }>(`/audit-logs${qs({ entity, page, page_size: 50 })}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  return (
    <div>
      <PageHeader title="Auditoria" subtitle="Registro de acessos e alterações (usuário, ação, data e hora, entidade). Registros não podem ser apagados." />
      <Card>
        <SelectField label="Entidade" className="mb-4 max-w-xs" value={entity} onChange={(v) => { setEntity(v); setPage(1); }} placeholder="Todas" options={ENTITIES.map((e) => ({ value: e, label: e }))} />
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : !data?.items.length ? <Empty title="Sem registros" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Data e hora</th><th className="pr-3">Usuário</th><th className="pr-3">Ação</th><th className="pr-3">Entidade</th><th className="pr-3">ID</th><th>IP</th></tr></thead>
              <tbody>
                {data.items.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{dateTimeBR(l.created_at)}</td>
                    <td className="pr-3">{l.user_name ?? "—"}</td>
                    <td className="pr-3 font-mono text-xs">{l.action}</td>
                    <td className="pr-3">{l.entity}</td>
                    <td className="pr-3 font-mono text-xs text-slate-500">{l.entity_id?.slice(0, 8) ?? "—"}</td>
                    <td className="text-xs text-slate-500">{l.ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
            <span>{page} / {pages}</span>
            <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
