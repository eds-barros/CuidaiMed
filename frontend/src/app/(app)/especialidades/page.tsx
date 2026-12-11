"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Modal, PageHeader, TextField, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import type { Doctor, Specialty } from "@/lib/types";

export default function SpecialtiesPage() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [onlyWith, setOnlyWith] = useState(false);
  const [edit, setEdit] = useState<{ id?: string; name: string } | null>(null);
  const [selected, setSelected] = useState<Specialty | null>(null);
  const { run, busy } = useAction();
  const { data, error, isLoading, mutate } = useApi<Specialty[]>("/specialties?with_counts=true&include_inactive=true");
  const doctors = useApi<Doctor[]>(selected ? `/doctors?specialty_id=${selected.id}` : null);
  const items = (data ?? []).filter((s) => s.name.toLowerCase().includes(q.toLowerCase()) && (!onlyWith || (s.doctor_count ?? 0) > 0));

  return (
    <div>
      <PageHeader
        title="Especialidades"
        subtitle="Lista padrão do CFM já incluída. A clínica pode cadastrar especialidades próprias."
        actions={can("catalog.write") && <Button onClick={() => setEdit({ name: "" })}>+ Nova especialidade</Button>}
      />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Input aria-label="Buscar especialidade" placeholder="Buscar (ex.: cardiologia, pediatria)" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyWith} onChange={(e) => setOnlyWith(e.target.checked)} /> Somente com médicos</label>
        </div>
        <ErrorBox error={error} />
        {isLoading ? <Loading /> : !items.length ? <Empty title="Nenhuma especialidade" /> : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                <button className="min-w-0 text-left" onClick={() => setSelected(s)}>
                  <span className={`font-medium ${s.active ? "" : "text-slate-400 line-through"}`}>{s.name}</span>
                  <span className="block text-xs text-slate-500">{s.doctor_count ?? 0} médico(s) · {s.system ? "Padrão CFM" : "Da clínica"}</span>
                </button>
                {!s.system && can("catalog.write") && (
                  <div className="flex shrink-0 gap-2 text-xs">
                    <button className="text-brand-700 underline" onClick={() => setEdit({ id: s.id, name: s.name })}>Editar</button>
                    <button className="text-slate-600 underline" onClick={() => run(async () => { await api(`/specialties/${s.id}`, { method: "PATCH", body: { active: !s.active } }); mutate(); })}>{s.active ? "Inativar" : "Reativar"}</button>
                  </div>
                )}
                {s.system && <Badge>CFM</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? "Editar especialidade" : "Nova especialidade"}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
          if (edit?.id) await api(`/specialties/${edit.id}`, { method: "PATCH", body: { name: edit.name } });
          else await api("/specialties", { method: "POST", body: { name: edit?.name } });
          setEdit(null);
          mutate();
        }, "Especialidade salva")}>Salvar</Button></>}
      >
        {edit && <TextField label="Nome" required value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} />}
      </Modal>
      <Modal open={!!selected} onClose={() => setSelected(null)} title={`Médicos — ${selected?.name ?? ""}`}>
        {doctors.isLoading ? <Loading /> : !doctors.data?.length ? <Empty title="Nenhum médico desta especialidade na clínica" /> : (
          <ul className="divide-y divide-slate-100">
            {doctors.data.map((d) => <li key={d.id} className="py-2"><p className="font-medium">{d.name}</p><p className="text-sm text-slate-500">CRM {d.crm}/{d.crm_uf}</p></li>)}
          </ul>
        )}
        <Link href="/medicos" className="mt-3 inline-block text-sm text-brand-700 underline">Ir para médicos</Link>
      </Modal>
    </div>
  );
}
