"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ClinicalSummary } from "@/components/clinical/ClinicalSummary";
import type { RecordEntry } from "@/components/clinical/RecordForm";
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { ageLabel, dateTimeBR, DOC_STATUS_LABEL, DOC_TYPE_LABEL, SEX_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Appointment, PatientBrief } from "@/lib/types";

interface TimelineItem {
  appointment: Appointment;
  record: RecordEntry | null;
  prescriptions: { id: string; status: string; issued_at: string | null; items: { medication: string; dosage: string; quantity: string }[] }[];
  documents: { id: string; type: string; status: string; issued_at: string | null }[];
}

const FIELDS: [string, string][] = [
  ["queixa_principal", "Queixa principal"], ["historia_doenca_atual", "HDA"], ["exame_fisico", "Exame físico"],
  ["hipotese_diagnostica", "Hipótese diagnóstica"], ["conduta", "Conduta"],
];

export default function ProntuarioPage() {
  const { patientId } = useParams<{ patientId: string }>();
  const { isDoctor } = useAuth();
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const { data, error, isLoading } = useApi<{ patient: PatientBrief; items: TimelineItem[] }>(`/clinical/patients/${patientId}/timeline`);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const p = data.patient;
  const items = order === "asc" ? data.items : [...data.items].reverse();

  return (
    <div>
      <PageHeader title={`Prontuário — ${p.name}`} subtitle={`${ageLabel(p.age)} · ${SEX_LABEL[p.sex]} · CPF ${p.cpf}`} actions={<Link href={`/pacientes/${p.id}`} className="text-sm text-brand-700 underline">Cadastro do paciente</Link>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <Card title="Histórico em ordem cronológica" actions={<button className="text-sm text-brand-700 underline" onClick={() => setOrder(order === "asc" ? "desc" : "asc")}>{order === "desc" ? "Mais recentes primeiro" : "Mais antigos primeiro"} ⇅</button>}>
          {!items.length ? <Empty title="Sem atendimentos" /> : (
            <ol className="relative space-y-6 border-l-2 border-brand-100 pl-6">
              {items.map(({ appointment: a, record, prescriptions, documents }) => (
                <li key={a.id} className="relative">
                  <span className="absolute -left-[33px] top-1 h-4 w-4 rounded-full border-2 border-white bg-brand-500" aria-hidden />
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{dateTimeBR(a.start_at)}</strong>
                    <span className="text-sm text-slate-600">{a.type === "PROCEDIMENTO" ? `Exame: ${a.procedure?.name}` : "Consulta"} · {a.doctor?.name ?? "—"}{a.doctor?.specialty ? ` (${a.doctor.specialty.name})` : ""}</span>
                    <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                    {a.status === "REALIZADA" && <Link href={`/atendimento/${a.id}`} className="text-xs text-brand-700 underline">abrir</Link>}
                  </div>
                  {record?.current && (
                    <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
                      {FIELDS.map(([k, l]) => {
                        const v = (record.current!.content as Record<string, unknown>)[k];
                        return v ? <p key={k}><span className="font-semibold text-slate-600">{l}:</span> <span className="whitespace-pre-wrap">{String(v)}</span></p> : null;
                      })}
                      {record.current.content.cid10 && <p><span className="font-semibold text-slate-600">CID-10:</span> {record.current.content.cid10}</p>}
                      <p className="text-xs text-slate-500">Versão {record.current_version} · {record.current.author_name}</p>
                    </div>
                  )}
                  {prescriptions.map((rx) => (
                    <div key={rx.id} className="mt-2 text-sm">
                      <Badge tone="teal">Receita · {DOC_STATUS_LABEL[rx.status]}</Badge>{" "}
                      {rx.items.map((i) => i.medication).join("; ")}
                    </div>
                  ))}
                  {documents.map((d) => (
                    <div key={d.id} className="mt-1 text-sm"><Badge tone="purple">{DOC_TYPE_LABEL[d.type]} · {DOC_STATUS_LABEL[d.status]}</Badge></div>
                  ))}
                  {a.cancel_reason && <p className="mt-1 text-xs text-slate-500">Cancelada: {a.cancel_reason}</p>}
                </li>
              ))}
            </ol>
          )}
        </Card>
        <aside><ClinicalSummary patientId={p.id} canWrite={isDoctor} /></aside>
      </div>
    </div>
  );
}
