"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Loading, Modal, PageHeader, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import type { HealthPlan } from "@/lib/types";

export default function HealthPlansPage() {
  const { can } = useAuth();
  const [edit, setEdit] = useState<{ id?: string; name: string; ans_code: string } | null>(null);
  const { run, busy } = useAction();
  const { data, error, isLoading, mutate } = useApi<HealthPlan[]>("/health-plans?include_inactive=true");
  return (
    <div>
      <PageHeader title="Convênios" subtitle="Planos de saúde aceitos pela clínica (usados na agenda e no contas a receber)." actions={can("catalog.write") && <Button onClick={() => setEdit({ name: "", ans_code: "" })}>+ Novo convênio</Button>} />
      <Card>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : !data?.length ? <Empty title="Nenhum convênio cadastrado" /> : (
          <ul className="divide-y divide-slate-100">
            {data.map((h) => (
              <li key={h.id} className="flex items-center justify-between py-3">
                <div><p className="font-medium">{h.name} {!h.active && <Badge>Inativo</Badge>}</p><p className="text-sm text-slate-500">Registro ANS: {h.ans_code || "—"}</p></div>
                {can("catalog.write") && (
                  <div className="flex gap-3 text-sm">
                    <button className="text-brand-700 underline" onClick={() => setEdit({ id: h.id, name: h.name, ans_code: h.ans_code ?? "" })}>Editar</button>
                    <button className="text-slate-600 underline" onClick={() => run(async () => { await api(`/health-plans/${h.id}/active`, { method: "PATCH", body: { active: !h.active } }); mutate(); })}>{h.active ? "Inativar" : "Reativar"}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Editar convênio" : "Novo convênio"} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
        if (!edit) return;
        const body = { name: edit.name, ans_code: edit.ans_code || null };
        await api(edit.id ? `/health-plans/${edit.id}` : "/health-plans", { method: edit.id ? "PUT" : "POST", body });
        setEdit(null);
        mutate();
      }, "Convênio salvo")}>Salvar</Button></>}>
        {edit && (
          <div className="grid gap-3">
            <TextField label="Nome" required value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} />
            <TextField label="Registro ANS (opcional)" value={edit.ans_code} onChange={(v) => setEdit({ ...edit, ans_code: v })} />
          </div>
        )}
      </Modal>
    </div>
  );
}
