"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { ClinicalSummary } from "@/components/clinical/ClinicalSummary";
import { DocumentsPanel } from "@/components/clinical/DocumentsPanel";
import { RecordForm, type RecordEntry } from "@/components/clinical/RecordForm";
import { Badge, Button, ButtonLink, ErrorBox, Loading, PageHeader, Tabs, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { ageLabel, dateTimeBR, SEX_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Appointment } from "@/lib/types";

type Tab = "registro" | "receitas" | "documentos";

export default function EncounterPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isLoading, mutate } = useApi<{ appointment: Appointment; record: RecordEntry | null; is_my_appointment: boolean }>(`/clinical/appointments/${id}`);
  const [tab, setTab] = useState<Tab>("registro");
  const { run, busy } = useAction();
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorBox error={error} />;
  const a = data.appointment;
  const done = a.status === "REALIZADA";
  const mine = data.is_my_appointment;

  return (
    <div>
      <PageHeader
        title={`Atendimento — ${a.patient.name}`}
        subtitle={
          <>
            <strong>{ageLabel(a.patient.age)}</strong> · {SEX_LABEL[a.patient.sex]} · CPF {a.patient.cpf} · {a.type === "PROCEDIMENTO" ? a.procedure?.name : "Consulta"} em {dateTimeBR(a.start_at)} · {a.doctor?.name}{" "}
            <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
          </>
        }
        actions={<ButtonLink href={`/prontuario/${a.patient.id}`} variant="secondary">Histórico completo</ButtonLink>}
      />
      {!done && mine && (a.status === "AGENDADA" || a.status === "CONFIRMADA") && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 p-4">
          <p className="text-sm">Para registrar o prontuário e emitir documentos, a consulta precisa estar <strong>realizada</strong>.</p>
          <Button loading={busy} onClick={() => run(async () => { await api(`/appointments/${a.id}/status`, { method: "POST", body: { status: "REALIZADA" } }); mutate(); }, "Consulta marcada como realizada")}>Iniciar atendimento</Button>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ value: "registro", label: "Registro clínico" }, { value: "receitas", label: "Prescrição / receitas" }, { value: "documentos", label: "Atestados, exames e encaminhamentos" }]} />
          {tab === "registro" && <RecordForm key={data.record?.current_version ?? 0} appointmentId={a.id} entry={data.record} canCreate={mine && done} onSaved={() => mutate()} />}
          {tab === "receitas" && <DocumentsPanel kind="RECEITA" appointmentId={a.id} appointmentStart={a.start_at} isMine={mine && done} />}
          {tab === "documentos" && <DocumentsPanel kind="DOCS" appointmentId={a.id} appointmentStart={a.start_at} isMine={mine && done} />}
        </div>
        <aside>
          <ClinicalSummary patientId={a.patient.id} canWrite={mine} />
        </aside>
      </div>
    </div>
  );
}
