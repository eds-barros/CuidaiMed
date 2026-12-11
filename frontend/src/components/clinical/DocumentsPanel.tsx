"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { dateTimeBR, DOC_STATUS_LABEL, DOC_TYPE_LABEL, localDateKey } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Procedure, SignedDoc, Specialty } from "@/lib/types";
import { Badge, Button, Card, Empty, ErrorBox, Modal, SelectField, TextAreaField, TextField, useAction, type Tone } from "../ui";

const STATUS_TONE: Record<string, Tone> = { RASCUNHO: "gray", AGUARDANDO_ASSINATURA: "amber", ASSINADO: "green", FALHA_ASSINATURA: "red", DESCARTADO: "gray" };

type Item = { medication: string; dosage: string; quantity: string };
const emptyItem = (): Item => ({ medication: "", dosage: "", quantity: "1 caixa" });

function PrescriptionEditor({ initial, onSubmit, onCancel }: { initial?: { items: Item[]; notes?: string | null }; onSubmit: (b: { items: Item[]; notes: string | null }) => Promise<void>; onCancel: () => void }) {
  const [items, setItems] = useState<Item[]>(initial?.items?.length ? initial.items : [emptyItem()]);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const { run, busy } = useAction();
  const upd = (i: number, k: keyof Item, v: string) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <div className="space-y-4">
      {items.map((it, i) => (
        <fieldset key={i} className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold">Item {i + 1}</legend>
          <div className="grid gap-3 sm:grid-cols-4">
            <TextField label="Medicamento (nome, concentração, apresentação)" className="sm:col-span-3" required value={it.medication} onChange={(v) => upd(i, "medication", v)} />
            <TextField label="Quantidade" required value={it.quantity} onChange={(v) => upd(i, "quantity", v)} />
            <TextAreaField label="Posologia" className="sm:col-span-4" rows={2} required value={it.dosage} onChange={(v) => upd(i, "dosage", v)} placeholder="Ex.: Tomar 1 comprimido de 12/12h por 7 dias" />
          </div>
          {items.length > 1 && <button type="button" className="mt-2 text-sm text-red-600 underline" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remover item</button>}
        </fieldset>
      ))}
      <Button variant="secondary" size="sm" onClick={() => setItems([...items, emptyItem()])}>+ Medicamento</Button>
      <TextAreaField label="Orientações gerais (opcional)" value={notes} onChange={setNotes} />
      <div className="flex gap-2">
        <Button loading={busy} onClick={() => run(() => onSubmit({ items, notes: notes || null }))}>Salvar rascunho</Button>
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

function DocEditor({ type, initial, appointmentDate, onSubmit, onCancel }: { type: string; initial?: Record<string, any>; appointmentDate: string; onSubmit: (c: Record<string, any>) => Promise<void>; onCancel: () => void }) {
  const [c, setC] = useState<Record<string, any>>(
    initial ??
      ({
        ATESTADO: { days: 1, start_date: appointmentDate, include_cid: false, cid10: "", observation: "" },
        DECLARACAO_COMPARECIMENTO: { date: appointmentDate, start_time: "08:00", end_time: "09:00", observation: "" },
        SOLICITACAO_EXAME: { items: [{ procedure_id: null, name: "", notes: "" }], clinical_indication: "" },
        ENCAMINHAMENTO: { specialty_id: null, specialty_name: "", professional: "", reason: "", clinical_summary: "", priority: "ELETIVO" },
      } as Record<string, Record<string, any>>)[type],
  );
  const { run, busy } = useAction();
  const { data: procs } = useApi<Procedure[]>(type === "SOLICITACAO_EXAME" ? "/procedures" : null);
  const { data: specs } = useApi<Specialty[]>(type === "ENCAMINHAMENTO" ? "/specialties" : null);
  const set = (k: string, v: unknown) => setC({ ...c, [k]: v });

  return (
    <div className="space-y-4">
      {type === "ATESTADO" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Dias de afastamento/repouso" type="number" min={1} max={365} required value={c.days} onChange={(v) => set("days", Number(v))} />
          <TextField label="A partir de" type="date" value={c.start_date ?? ""} onChange={(v) => set("start_date", v)} />
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={c.include_cid} onChange={(e) => set("include_cid", e.target.checked)} />
            Incluir CID (somente com autorização expressa do paciente)
          </label>
          {c.include_cid && <TextField label="CID-10" value={c.cid10 ?? ""} onChange={(v) => set("cid10", v.toUpperCase())} />}
          <TextAreaField label="Observação" className="sm:col-span-2" value={c.observation ?? ""} onChange={(v) => set("observation", v)} />
        </div>
      )}
      {type === "DECLARACAO_COMPARECIMENTO" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Data" type="date" value={c.date} onChange={(v) => set("date", v)} />
          <TextField label="Das" type="time" value={c.start_time} onChange={(v) => set("start_time", v)} />
          <TextField label="Às" type="time" value={c.end_time} onChange={(v) => set("end_time", v)} />
          <TextAreaField label="Observação" className="sm:col-span-3" value={c.observation ?? ""} onChange={(v) => set("observation", v)} />
        </div>
      )}
      {type === "SOLICITACAO_EXAME" && (
        <div className="space-y-3">
          {c.items.map((it: any, i: number) => (
            <div key={i} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
              <SelectField
                label="Exame do catálogo"
                value={it.procedure_id ?? ""}
                onChange={(v) => {
                  const p = procs?.find((x) => x.id === v);
                  set("items", c.items.map((x: any, j: number) => (j === i ? { ...x, procedure_id: v || null, name: p?.name ?? x.name } : x)));
                }}
                placeholder="Outro (digitar)"
                options={(procs ?? []).map((p) => ({ value: p.id, label: p.name }))}
              />
              <TextField label="Exame" required value={it.name} onChange={(v) => set("items", c.items.map((x: any, j: number) => (j === i ? { ...x, name: v } : x)))} />
              <TextField label="Observação" className="sm:col-span-2" value={it.notes ?? ""} onChange={(v) => set("items", c.items.map((x: any, j: number) => (j === i ? { ...x, notes: v } : x)))} />
              {c.items.length > 1 && <button type="button" className="text-left text-sm text-red-600 underline" onClick={() => set("items", c.items.filter((_: any, j: number) => j !== i))}>Remover</button>}
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => set("items", [...c.items, { procedure_id: null, name: "", notes: "" }])}>+ Exame</Button>
          <TextAreaField label="Indicação clínica" required value={c.clinical_indication} onChange={(v) => set("clinical_indication", v)} />
        </div>
      )}
      {type === "ENCAMINHAMENTO" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Especialidade de destino"
            required
            value={c.specialty_id ?? ""}
            onChange={(v) => setC({ ...c, specialty_id: v || null, specialty_name: specs?.find((s) => s.id === v)?.name ?? "" })}
            placeholder="Selecione"
            options={(specs ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
          <SelectField label="Prioridade" value={c.priority} onChange={(v) => set("priority", v)} options={[{ value: "ELETIVO", label: "Eletivo" }, { value: "PRIORITARIO", label: "Prioritário" }, { value: "URGENTE", label: "Urgente" }]} />
          <TextField label="Profissional / serviço (opcional)" className="sm:col-span-2" value={c.professional ?? ""} onChange={(v) => set("professional", v)} />
          <TextAreaField label="Motivo do encaminhamento" className="sm:col-span-2" required value={c.reason} onChange={(v) => set("reason", v)} />
          <TextAreaField label="Resumo clínico" className="sm:col-span-2" rows={4} value={c.clinical_summary ?? ""} onChange={(v) => set("clinical_summary", v)} />
        </div>
      )}
      <div className="flex gap-2">
        <Button loading={busy} onClick={() => run(() => onSubmit(c))}>Salvar rascunho</Button>
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

function DocSummary({ d }: { d: SignedDoc }) {
  const c = d.content;
  if (d.kind === "RECEITA") return <ol className="list-decimal space-y-1 pl-5 text-sm">{c.items?.map((i: Item, k: number) => <li key={k}><strong>{i.medication}</strong> — {i.dosage} <span className="text-slate-500">[{i.quantity}]</span></li>)}</ol>;
  if (d.kind === "ATESTADO") return <p className="text-sm">{c.days} dia(s) de repouso{c.include_cid ? ` · CID ${c.cid10}` : ""}</p>;
  if (d.kind === "DECLARACAO_COMPARECIMENTO") return <p className="text-sm">Comparecimento das {c.start_time} às {c.end_time}</p>;
  if (d.kind === "SOLICITACAO_EXAME") return <p className="text-sm">{c.items?.map((i: any) => i.name).join(", ")}</p>;
  return <p className="text-sm">Para {c.specialty_name} — {c.reason}</p>;
}

/** Receitas e documentos da consulta: rascunho → assinatura digital → imutável → correção gera novo. */
export function DocumentsPanel({ appointmentId, appointmentStart, isMine, kind }: { appointmentId: string; appointmentStart: string; isMine: boolean; kind: "RECEITA" | "DOCS" }) {
  const { data, mutate, error } = useApi<{ prescriptions: SignedDoc[]; documents: SignedDoc[] }>(`/clinical/appointments/${appointmentId}/documents`);
  const [creating, setCreating] = useState<string | null>(null);
  const [editing, setEditing] = useState<SignedDoc | null>(null);
  const [signing, setSigning] = useState<SignedDoc | null>(null);
  const [credential, setCredential] = useState("");
  const [correcting, setCorrecting] = useState<SignedDoc | null>(null);
  const [reason, setReason] = useState("");
  const { run, busy } = useAction();
  const list = kind === "RECEITA" ? data?.prescriptions : data?.documents;
  const base = kind === "RECEITA" ? "/clinical/prescriptions" : "/clinical/documents";
  const apptDate = localDateKey(appointmentStart);

  async function sign(d: SignedDoc, poll = false) {
    const r = await api<SignedDoc>(`${base}/${d.id}/sign${poll ? "/status" : ""}`, { method: "POST", body: poll ? undefined : { credential: credential || null } });
    setSigning(null);
    setCredential("");
    mutate();
    if (r.status === "FALHA_ASSINATURA") throw new Error(r.signature_error ?? "Falha na assinatura");
  }

  return (
    <Card
      title={kind === "RECEITA" ? "Receitas" : "Atestados, solicitações de exame e encaminhamentos"}
      actions={
        isMine && !creating && !editing && (
          kind === "RECEITA" ? (
            <Button size="sm" onClick={() => setCreating("RECEITA")}>+ Nova receita</Button>
          ) : (
            <div className="flex flex-wrap gap-2">
              {["ATESTADO", "DECLARACAO_COMPARECIMENTO", "SOLICITACAO_EXAME", "ENCAMINHAMENTO"].map((t) => (
                <Button key={t} size="sm" variant="secondary" onClick={() => setCreating(t)}>+ {DOC_TYPE_LABEL[t]}</Button>
              ))}
            </div>
          )
        )
      }
    >
      <ErrorBox error={error} />
      {creating && (
        <div className="mb-6 rounded-lg bg-slate-50 p-4">
          <h3 className="mb-3 font-semibold">Nova(o) {DOC_TYPE_LABEL[creating]}</h3>
          {creating === "RECEITA" ? (
            <PrescriptionEditor onCancel={() => setCreating(null)} onSubmit={async (b) => { await api(`/clinical/appointments/${appointmentId}/prescriptions`, { method: "POST", body: b }); setCreating(null); mutate(); }} />
          ) : (
            <DocEditor type={creating} appointmentDate={apptDate} onCancel={() => setCreating(null)} onSubmit={async (content) => { await api(`/clinical/appointments/${appointmentId}/documents`, { method: "POST", body: { type: creating, content } }); setCreating(null); mutate(); }} />
          )}
        </div>
      )}
      {editing && (
        <div className="mb-6 rounded-lg bg-slate-50 p-4">
          <h3 className="mb-3 font-semibold">Editar rascunho — {DOC_TYPE_LABEL[editing.kind]}</h3>
          {editing.kind === "RECEITA" ? (
            <PrescriptionEditor initial={editing.content as any} onCancel={() => setEditing(null)} onSubmit={async (b) => { await api(`${base}/${editing.id}`, { method: "PUT", body: b }); setEditing(null); mutate(); }} />
          ) : (
            <DocEditor type={editing.kind} initial={editing.content} appointmentDate={apptDate} onCancel={() => setEditing(null)} onSubmit={async (content) => { await api(`${base}/${editing.id}`, { method: "PUT", body: { content } }); setEditing(null); mutate(); }} />
          )}
        </div>
      )}
      {!list?.length ? (
        !creating && <Empty title="Nenhum documento emitido nesta consulta" />
      ) : (
        <ul className="space-y-3">
          {list.map((d) => {
            const draft = d.status === "RASCUNHO" || d.status === "FALHA_ASSINATURA";
            const printHref = `/imprimir/${d.kind === "RECEITA" ? "receita" : "documento"}/${d.id}`;
            return (
              <li key={d.id} className="rounded-lg border border-slate-200 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm">{DOC_TYPE_LABEL[d.kind]}</strong>
                    <Badge tone={STATUS_TONE[d.status]}>{DOC_STATUS_LABEL[d.status]}</Badge>
                    {d.replaced_by_id && <Badge tone="amber">Substituído por correção</Badge>}
                    {d.replaces_id && <Badge tone="purple">Correção</Badge>}
                    {d.signature?.is_simulated && <Badge tone="red">Assinatura simulada</Badge>}
                  </div>
                  <span className="text-xs text-slate-500">{d.issued_at ? `Assinado em ${dateTimeBR(d.issued_at)}` : `Criado em ${dateTimeBR(d.created_at)}`}</span>
                </div>
                <DocSummary d={d} />
                {d.correction_reason && <p className="mt-1 text-xs text-slate-500">Motivo da correção: {d.correction_reason}</p>}
                {d.signature_error && <p className="mt-1 text-xs text-red-600">{d.signature_error}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {d.can_edit && draft && <Button size="sm" variant="secondary" onClick={() => setEditing(d)}>Editar</Button>}
                  {d.can_edit && draft && <Button size="sm" variant="success" onClick={() => setSigning(d)}>Assinar digitalmente</Button>}
                  {d.can_edit && d.status === "AGUARDANDO_ASSINATURA" && <Button size="sm" loading={busy} onClick={() => run(() => sign(d, true))}>Verificar assinatura</Button>}
                  {d.can_edit && draft && <Button size="sm" variant="ghost" onClick={() => run(async () => { await api(`${base}/${d.id}/discard`, { method: "POST" }); mutate(); }, "Rascunho descartado")}>Descartar</Button>}
                  {d.available_to_patient && <a href={printHref} target="_blank" rel="noopener" className="inline-flex items-center rounded-lg bg-brand-600 px-2.5 py-1.5 text-sm font-medium text-white hover:bg-brand-700">Imprimir / entregar ao paciente</a>}
                  {!d.available_to_patient && <a href={printHref} target="_blank" rel="noopener" className="inline-flex items-center rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm">Pré-visualizar</a>}
                  {d.can_edit && d.status === "ASSINADO" && !d.replaced_by_id && <Button size="sm" variant="secondary" onClick={() => setCorrecting(d)}>Corrigir (gera novo)</Button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={!!signing} onClose={() => setSigning(null)} title="Assinar com certificado ICP-Brasil em nuvem" footer={<><Button variant="secondary" onClick={() => setSigning(null)}>Cancelar</Button><Button variant="success" loading={busy} onClick={() => run(() => sign(signing!), "Documento assinado")}>Assinar</Button></>}>
        <p className="mb-3 text-sm text-slate-600">Após assinado, o documento não poderá ser alterado. Correções geram um novo documento vinculado a este.</p>
        <TextField label="PIN/OTP do certificado (se exigido pelo provedor)" type="password" autoComplete="off" value={credential} onChange={setCredential} />
      </Modal>
      <Modal open={!!correcting} onClose={() => setCorrecting(null)} title="Corrigir documento assinado" footer={<><Button variant="secondary" onClick={() => setCorrecting(null)}>Cancelar</Button><Button loading={busy} disabled={reason.trim().length < 3} onClick={() => run(async () => {
        await api(`${base}/${correcting!.id}/correct`, { method: "POST", body: { reason } });
        setCorrecting(null);
        setReason("");
        mutate();
      }, "Rascunho de correção criado — revise e assine")}>Criar correção</Button></>}>
        <p className="mb-3 text-sm text-slate-600">O documento original permanece válido e registrado; será criado um novo rascunho com o mesmo conteúdo para você ajustar e assinar.</p>
        <TextAreaField label="Motivo da correção" required value={reason} onChange={setReason} />
      </Modal>
    </Card>
  );
}
