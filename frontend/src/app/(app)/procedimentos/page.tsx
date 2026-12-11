"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Loading, Modal, PageHeader, SelectField, TextAreaField, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { money, parseMoney, PROC_CATEGORY_LABEL } from "@/lib/format";
import { qs, useApi } from "@/lib/hooks";
import type { Procedure } from "@/lib/types";

type Draft = { id?: string; name: string; category: string; duration_minutes: string; price: string; preparation: string };
const empty: Draft = { name: "", category: "EXAME_LABORATORIAL", duration_minutes: "30", price: "0", preparation: "" };

export default function ProceduresPage() {
  const { can } = useAuth();
  const [category, setCategory] = useState("");
  const [inactive, setInactive] = useState(false);
  const [edit, setEdit] = useState<Draft | null>(null);
  const { run, busy } = useAction();
  const { data, error, isLoading, mutate } = useApi<Procedure[]>(`/procedures${qs({ category, include_inactive: inactive || undefined })}`);
  const catOptions = Object.entries(PROC_CATEGORY_LABEL).map(([value, label]) => ({ value, label }));

  const save = () => run(async () => {
    if (!edit) return;
    const body = { name: edit.name, category: edit.category, duration_minutes: Number(edit.duration_minutes), price: Number(parseMoney(edit.price)), preparation: edit.preparation || null };
    await api(edit.id ? `/procedures/${edit.id}` : "/procedures", { method: edit.id ? "PUT" : "POST", body });
    setEdit(null);
    mutate();
  }, "Procedimento salvo");

  return (
    <div>
      <PageHeader title="Procedimentos e exames" subtitle="Exames de sangue, raio-X, tomografia e outros. Agendados na mesma agenda das consultas." actions={can("catalog.write") && <Button onClick={() => setEdit({ ...empty })}>+ Novo procedimento</Button>} />
      <Card>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <SelectField label="Categoria" className="min-w-56" value={category} onChange={setCategory} placeholder="Todas" options={catOptions} />
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Incluir inativos</label>
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : !data?.length ? <Empty title="Nenhum procedimento" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Nome</th><th className="pr-3">Categoria</th><th className="pr-3">Duração</th><th className="pr-3">Valor</th><th className="pr-3">Preparo</th><th></th></tr></thead>
              <tbody>
                {data.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100 align-top">
                    <td className="py-2 pr-3 font-medium">{p.name} {!p.active && <Badge>Inativo</Badge>}</td>
                    <td className="pr-3">{PROC_CATEGORY_LABEL[p.category]}</td>
                    <td className="pr-3 whitespace-nowrap">{p.duration_minutes} min</td>
                    <td className="pr-3 whitespace-nowrap">{money(p.price)}</td>
                    <td className="pr-3 text-slate-500">{p.preparation ?? "—"}</td>
                    <td className="whitespace-nowrap">
                      {can("catalog.write") && (
                        <div className="flex gap-2 text-xs">
                          <button className="text-brand-700 underline" onClick={() => setEdit({ id: p.id, name: p.name, category: p.category, duration_minutes: String(p.duration_minutes), price: String(p.price), preparation: p.preparation ?? "" })}>Editar</button>
                          <button className="text-slate-600 underline" onClick={() => run(async () => { await api(`/procedures/${p.id}/active`, { method: "PATCH", body: { active: !p.active } }); mutate(); })}>{p.active ? "Inativar" : "Reativar"}</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Editar procedimento" : "Novo procedimento"} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancelar</Button><Button loading={busy} onClick={save}>Salvar</Button></>}>
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Nome" className="sm:col-span-2" required value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} />
            <SelectField label="Categoria" className="sm:col-span-2" value={edit.category} onChange={(v) => setEdit({ ...edit, category: v })} options={catOptions} />
            <TextField label="Duração (min)" type="number" min={5} value={edit.duration_minutes} onChange={(v) => setEdit({ ...edit, duration_minutes: v })} />
            <TextField label="Valor particular (R$)" inputMode="decimal" value={edit.price} onChange={(v) => setEdit({ ...edit, price: v })} />
            <TextAreaField label="Instruções de preparo" className="sm:col-span-2" value={edit.preparation} onChange={(v) => setEdit({ ...edit, preparation: v })} />
          </div>
        )}
      </Modal>
    </div>
  );
}
