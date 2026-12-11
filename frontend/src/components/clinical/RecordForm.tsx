"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { dateTimeBR } from "@/lib/format";
import { Badge, Button, Card, ErrorBox, Modal, TextAreaField, TextField, useAction } from "../ui";

export interface RecordContent {
  queixa_principal?: string | null;
  historia_doenca_atual?: string | null;
  antecedentes_pessoais?: string | null;
  antecedentes_familiares?: string | null;
  habitos_vida?: string | null;
  medicamentos_em_uso?: string | null;
  revisao_sistemas?: string | null;
  exame_fisico?: string | null;
  sinais_vitais?: Record<string, number | null>;
  hipotese_diagnostica?: string | null;
  cid10?: string | null;
  conduta?: string | null;
  observacoes?: string | null;
}
export interface RecordVersion { version: number; content: RecordContent; author_name: string; change_reason: string | null; created_at: string }
export interface RecordEntry { id: string; current_version: number; can_edit: boolean; current: RecordVersion | null; created_at: string; updated_at: string }

const TEXT_FIELDS: { key: keyof RecordContent; label: string; group: string; rows?: number }[] = [
  { key: "queixa_principal", label: "Queixa principal", group: "Anamnese", rows: 2 },
  { key: "historia_doenca_atual", label: "História da doença atual", group: "Anamnese", rows: 4 },
  { key: "antecedentes_pessoais", label: "Antecedentes pessoais", group: "Anamnese" },
  { key: "antecedentes_familiares", label: "Antecedentes familiares", group: "Anamnese" },
  { key: "habitos_vida", label: "Hábitos de vida", group: "Anamnese", rows: 2 },
  { key: "medicamentos_em_uso", label: "Medicamentos em uso", group: "Anamnese", rows: 2 },
  { key: "revisao_sistemas", label: "Revisão de sistemas", group: "Anamnese" },
  { key: "exame_fisico", label: "Exame físico (exame objetivo)", group: "Exame objetivo", rows: 4 },
  { key: "hipotese_diagnostica", label: "Hipótese diagnóstica / avaliação", group: "Avaliação" },
  { key: "conduta", label: "Conduta e plano terapêutico (outros métodos terapêuticos, orientações)", group: "Plano", rows: 4 },
  { key: "observacoes", label: "Observações", group: "Plano", rows: 2 },
];

const VITALS: { key: string; label: string; step?: string }[] = [
  { key: "pa_sistolica", label: "PA sistólica (mmHg)" },
  { key: "pa_diastolica", label: "PA diastólica (mmHg)" },
  { key: "frequencia_cardiaca", label: "FC (bpm)" },
  { key: "frequencia_respiratoria", label: "FR (irpm)" },
  { key: "temperatura", label: "Temperatura (°C)", step: "0.1" },
  { key: "saturacao_o2", label: "SpO₂ (%)" },
  { key: "peso_kg", label: "Peso (kg)", step: "0.1" },
  { key: "altura_cm", label: "Altura (cm)" },
  { key: "glicemia_capilar", label: "Glicemia capilar (mg/dL)" },
];

function ReadOnly({ c }: { c: RecordContent }) {
  const v = c.sinais_vitais ?? {};
  const vit = VITALS.filter((x) => v[x.key] != null);
  return (
    <div className="space-y-3 text-sm">
      {vit.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {vit.map((x) => <Badge key={x.key} tone="teal">{x.label.split(" (")[0]}: {String(v[x.key]).replace(".", ",")}</Badge>)}
          {v.imc != null && <Badge tone="teal">IMC: {String(v.imc).replace(".", ",")}</Badge>}
        </div>
      )}
      {TEXT_FIELDS.filter((f) => c[f.key]).map((f) => (
        <div key={f.key}>
          <p className="text-xs font-semibold uppercase text-slate-500">{f.label}</p>
          <p className="whitespace-pre-wrap">{String(c[f.key])}</p>
        </div>
      ))}
      {c.cid10 && <p><span className="text-xs font-semibold uppercase text-slate-500">CID-10:</span> {c.cid10}</p>}
    </div>
  );
}

/** Registro clínico da consulta (RN-60/62): criação e edição versionada pelo médico autor. */
export function RecordForm({ appointmentId, entry, canCreate, onSaved }: { appointmentId: string; entry: RecordEntry | null; canCreate: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(!entry && canCreate);
  const [c, setC] = useState<RecordContent>(() => entry?.current?.content ?? { sinais_vitais: {} });
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [versions, setVersions] = useState<RecordVersion[] | null>(null);
  const { run, busy } = useAction();

  const setV = (k: string, val: string) => setC({ ...c, sinais_vitais: { ...(c.sinais_vitais ?? {}), [k]: val === "" ? null : Number(val) } });

  async function save() {
    setError(null);
    const content = { ...c, sinais_vitais: Object.fromEntries(Object.entries(c.sinais_vitais ?? {}).filter(([k]) => k !== "imc")) };
    try {
      if (entry) await api(`/clinical/records/${entry.id}`, { method: "PUT", body: { content, change_reason: reason || null } });
      else await api(`/clinical/appointments/${appointmentId}/record`, { method: "POST", body: { content } });
      setEditing(false);
      setReason("");
      onSaved();
    } catch (e) {
      setError(e);
    }
  }

  if (!editing) {
    return (
      <Card
        title={<>Registro clínico {entry && <span className="text-sm font-normal text-slate-500">· versão {entry.current_version}</span>}</>}
        actions={
          <>
            {entry && <Button size="sm" variant="ghost" onClick={() => run(async () => setVersions(await api(`/clinical/records/${entry.id}/versions`)))}>Histórico de versões</Button>}
            {entry?.can_edit && <Button size="sm" variant="secondary" onClick={() => { setC(entry.current?.content ?? {}); setEditing(true); }}>Editar (nova versão)</Button>}
            {!entry && canCreate && <Button size="sm" onClick={() => setEditing(true)}>Registrar</Button>}
          </>
        }
      >
        {entry?.current ? (
          <>
            <p className="mb-3 text-xs text-slate-500">Última alteração por {entry.current.author_name} em {dateTimeBR(entry.current.created_at)}</p>
            <ReadOnly c={entry.current.content} />
          </>
        ) : (
          <p className="text-sm text-slate-500">{canCreate ? "Ainda não há registro para esta consulta." : "Sem registro clínico. Somente o médico da consulta registra, após a consulta estar 'realizada'."}</p>
        )}
        <Modal open={!!versions} onClose={() => setVersions(null)} title="Versões do registro (nenhuma é apagada)" wide>
          <ol className="space-y-4">
            {versions?.map((v) => (
              <li key={v.version} className="rounded-lg border border-slate-200 p-3">
                <p className="mb-2 text-sm font-semibold">Versão {v.version} · {v.author_name} · {dateTimeBR(v.created_at)}{v.change_reason && <span className="font-normal text-slate-500"> — motivo: {v.change_reason}</span>}</p>
                <ReadOnly c={v.content} />
              </li>
            ))}
          </ol>
        </Modal>
      </Card>
    );
  }

  const groups = Array.from(new Set(TEXT_FIELDS.map((f) => f.group)));
  return (
    <Card title={entry ? `Editar registro (gera versão ${entry.current_version + 1})` : "Registro clínico da consulta"}>
      <div className="space-y-6">
        {groups.map((g) => (
          <fieldset key={g} className="space-y-3">
            <legend className="mb-1 text-sm font-bold uppercase tracking-wide text-brand-700">{g}</legend>
            {g === "Exame objetivo" && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {VITALS.map((x) => (
                  <TextField key={x.key} label={x.label} type="number" step={x.step ?? "1"} value={c.sinais_vitais?.[x.key] ?? ""} onChange={(val) => setV(x.key, val)} />
                ))}
              </div>
            )}
            {TEXT_FIELDS.filter((f) => f.group === g).map((f) => (
              <TextAreaField key={f.key} label={f.label} rows={f.rows ?? 3} value={(c[f.key] as string) ?? ""} onChange={(val) => setC({ ...c, [f.key]: val || null })} />
            ))}
            {g === "Avaliação" && <TextField label="CID-10" className="max-w-40" value={c.cid10 ?? ""} onChange={(val) => setC({ ...c, cid10: val.toUpperCase() || null })} />}
          </fieldset>
        ))}
        {entry && <TextField label="Motivo da alteração" value={reason} onChange={setReason} hint="Fica registrado no histórico de versões" />}
        <ErrorBox error={error} />
        <div className="flex gap-2">
          <Button loading={busy} onClick={() => run(save)}>Salvar registro</Button>
          {entry && <Button variant="secondary" onClick={() => setEditing(false)}>Cancelar</Button>}
        </div>
      </div>
    </Card>
  );
}
