"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { dateBR, dateTimeBR } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, Loading, Modal, SelectField, TextField, useAction } from "../ui";

export interface Summary {
  problems: { id: string; description: string; cid10: string | null; status: string; onset_date: string | null; created_by_name: string; created_at: string }[];
  allergies: { id: string; substance: string; reaction: string | null; severity: string; created_by_name: string }[];
  last_vitals: Record<string, number | string | null> | null;
  current_medications: { medication: string; dosage: string; issued_at: string }[];
}

const SEV: Record<string, string> = { LEVE: "Leve", MODERADA: "Moderada", GRAVE: "Grave", NAO_INFORMADA: "Gravidade não informada" };

/** Acesso rápido aos problemas de saúde, alergias e intervenções atuais. */
export function ClinicalSummary({ patientId, canWrite }: { patientId: string; canWrite: boolean }) {
  const { data, isLoading, mutate } = useApi<Summary>(`/clinical/patients/${patientId}/summary`);
  const [problem, setProblem] = useState<{ description: string; cid10: string; onset_date: string } | null>(null);
  const [allergy, setAllergy] = useState<{ substance: string; reaction: string; severity: string } | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const { run, busy } = useAction();
  if (isLoading || !data) return <Loading />;
  const active = data.problems.filter((p) => p.status === "ATIVO");
  const resolved = data.problems.filter((p) => p.status !== "ATIVO");
  const v = data.last_vitals;

  return (
    <div className="space-y-4">
      <Card title="Alergias" actions={canWrite && <Button size="sm" variant="secondary" onClick={() => setAllergy({ substance: "", reaction: "", severity: "NAO_INFORMADA" })}>+ Alergia</Button>}>
        {data.allergies.length === 0 ? <p className="text-sm text-slate-500">Nenhuma alergia registrada.</p> : (
          <ul className="space-y-2">
            {data.allergies.map((a) => (
              <li key={a.id} className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <span><strong className="text-red-800">⚠ {a.substance}</strong>{a.reaction && <span className="text-red-700"> — {a.reaction}</span>}</span>
                  {canWrite && <button className="text-xs text-slate-500 underline" onClick={() => run(async () => { await api(`/clinical/allergies/${a.id}/inactivate`, { method: "PATCH" }); mutate(); })}>Inativar</button>}
                </div>
                <p className="text-xs text-red-700">{SEV[a.severity]}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Problemas de saúde ativos" actions={canWrite && <Button size="sm" variant="secondary" onClick={() => setProblem({ description: "", cid10: "", onset_date: "" })}>+ Problema</Button>}>
        {active.length === 0 ? <p className="text-sm text-slate-500">Nenhum problema ativo.</p> : (
          <ul className="space-y-2">
            {active.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-2 text-sm">
                <span>
                  <strong>{p.description}</strong> {p.cid10 && <Badge tone="blue">CID {p.cid10}</Badge>}
                  <span className="block text-xs text-slate-500">{p.onset_date ? `Desde ${dateBR(p.onset_date)} · ` : ""}por {p.created_by_name}</span>
                </span>
                {canWrite && <button className="shrink-0 text-xs text-brand-700 underline" onClick={() => run(async () => { await api(`/clinical/problems/${p.id}`, { method: "PATCH", body: { status: "RESOLVIDO" } }); mutate(); }, "Problema marcado como resolvido")}>Resolver</button>}
              </li>
            ))}
          </ul>
        )}
        {resolved.length > 0 && (
          <div className="mt-3">
            <button className="text-xs text-slate-500 underline" onClick={() => setShowResolved(!showResolved)}>{showResolved ? "Ocultar" : "Ver"} resolvidos ({resolved.length})</button>
            {showResolved && (
              <ul className="mt-2 space-y-1 text-sm text-slate-500">
                {resolved.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2">
                    <span className="line-through">{p.description}</span>
                    {canWrite && <button className="text-xs underline" onClick={() => run(async () => { await api(`/clinical/problems/${p.id}`, { method: "PATCH", body: { status: "ATIVO" } }); mutate(); })}>Reativar</button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>

      <Card title="Medicamentos em uso (última receita)">
        {data.current_medications.length === 0 ? <p className="text-sm text-slate-500">Sem receita assinada.</p> : (
          <ul className="space-y-1 text-sm">
            {data.current_medications.map((m, i) => <li key={i}><strong>{m.medication}</strong> — {m.dosage}</li>)}
            <li className="text-xs text-slate-500">Receita de {dateTimeBR(data.current_medications[0].issued_at)}</li>
          </ul>
        )}
      </Card>

      {v && (
        <Card title="Últimos sinais vitais">
          <p className="mb-2 text-xs text-slate-500">{dateTimeBR(String(v.date))}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            {v.pa_sistolica && <><dt className="text-slate-500">PA</dt><dd>{v.pa_sistolica}/{v.pa_diastolica} mmHg</dd></>}
            {v.frequencia_cardiaca && <><dt className="text-slate-500">FC</dt><dd>{v.frequencia_cardiaca} bpm</dd></>}
            {v.temperatura && <><dt className="text-slate-500">Temp.</dt><dd>{String(v.temperatura).replace(".", ",")} °C</dd></>}
            {v.saturacao_o2 && <><dt className="text-slate-500">SpO₂</dt><dd>{v.saturacao_o2}%</dd></>}
            {v.peso_kg && <><dt className="text-slate-500">Peso</dt><dd>{String(v.peso_kg).replace(".", ",")} kg</dd></>}
            {v.imc && <><dt className="text-slate-500">IMC</dt><dd>{String(v.imc).replace(".", ",")}</dd></>}
          </dl>
        </Card>
      )}

      <Modal open={!!problem} onClose={() => setProblem(null)} title="Novo problema de saúde" footer={<><Button variant="secondary" onClick={() => setProblem(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
        await api(`/clinical/patients/${patientId}/problems`, { method: "POST", body: { description: problem!.description, cid10: problem!.cid10 || null, onset_date: problem!.onset_date || null } });
        setProblem(null);
        mutate();
      }, "Problema registrado")}>Salvar</Button></>}>
        {problem && (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Descrição" className="sm:col-span-2" required value={problem.description} onChange={(x) => setProblem({ ...problem, description: x })} placeholder="Ex.: Hipertensão arterial sistêmica" />
            <TextField label="CID-10" value={problem.cid10} onChange={(x) => setProblem({ ...problem, cid10: x.toUpperCase() })} placeholder="I10" />
            <TextField label="Início" type="date" value={problem.onset_date} onChange={(x) => setProblem({ ...problem, onset_date: x })} />
          </div>
        )}
      </Modal>
      <Modal open={!!allergy} onClose={() => setAllergy(null)} title="Nova alergia" footer={<><Button variant="secondary" onClick={() => setAllergy(null)}>Cancelar</Button><Button loading={busy} onClick={() => run(async () => {
        await api(`/clinical/patients/${patientId}/allergies`, { method: "POST", body: { substance: allergy!.substance, reaction: allergy!.reaction || null, severity: allergy!.severity } });
        setAllergy(null);
        mutate();
      }, "Alergia registrada")}>Salvar</Button></>}>
        {allergy && (
          <div className="grid gap-3">
            <TextField label="Substância / medicamento" required value={allergy.substance} onChange={(x) => setAllergy({ ...allergy, substance: x })} />
            <TextField label="Reação" value={allergy.reaction} onChange={(x) => setAllergy({ ...allergy, reaction: x })} />
            <SelectField label="Gravidade" value={allergy.severity} onChange={(x) => setAllergy({ ...allergy, severity: x })} options={Object.entries(SEV).map(([value, label]) => ({ value, label }))} />
          </div>
        )}
      </Modal>
    </div>
  );
}
