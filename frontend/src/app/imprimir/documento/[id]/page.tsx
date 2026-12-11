"use client";

import { useParams } from "next/navigation";
import { ClinicLogo, dateTimeFull, PrintPage, QR, verifyHost } from "@/components/print/PrintKit";
import { ErrorBox, Loading } from "@/components/ui";
import { dateBR, DOC_TYPE_LABEL, longDateBR } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { DocPayload, SignedDoc } from "@/lib/types";

const PRIORITY: Record<string, string> = { ELETIVO: "Eletivo", PRIORITARIO: "Prioritário", URGENTE: "Urgente" };

function Body({ p }: { p: DocPayload }) {
  const c = p.content;
  const pat = <><strong>{p.patient.name}</strong>, portador(a) do CPF <strong>{p.patient.cpf}</strong></>;
  switch (p.kind) {
    case "ATESTADO":
      return (
        <>
          <p>
            Atesto que o(a) paciente {pat}, esteve sob cuidados médicos no dia <strong>{dateBR(p.appointment_date)}</strong> e
            deverá permanecer em repouso pelo período de <strong>{c.days} dia(s)</strong>
            {c.start_date && c.start_date !== p.appointment_date ? <>, a partir de <strong>{dateBR(c.start_date)}</strong></> : null}.
          </p>
          {c.observation && <p className="mt-3">{c.observation}</p>}
          {c.include_cid && c.cid10 && <p className="mt-6 font-bold">CID: {c.cid10}</p>}
        </>
      );
    case "DECLARACAO_COMPARECIMENTO":
      return (
        <>
          <p>Declaro, para os devidos fins, que o(a) paciente {pat}, compareceu a este serviço no dia <strong>{dateBR(c.date)}</strong>, no período das <strong>{c.start_time}</strong> às <strong>{c.end_time}</strong>, para atendimento médico.</p>
          {c.observation && <p className="mt-3">{c.observation}</p>}
        </>
      );
    case "SOLICITACAO_EXAME":
      return (
        <>
          <p>Paciente: {pat} · {p.patient.age} anos.</p>
          <p className="mt-4 font-semibold">Solicito:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-6">
            {c.items.map((i: { name: string; notes?: string }, k: number) => <li key={k}><strong>{i.name}</strong>{i.notes ? ` — ${i.notes}` : ""}</li>)}
          </ol>
          <p className="mt-4"><strong>Indicação clínica:</strong> {c.clinical_indication}</p>
        </>
      );
    default:
      return (
        <>
          <p>Encaminho o(a) paciente {pat}, {p.patient.age} anos, para avaliação em <strong>{c.specialty_name}</strong>{c.professional ? <> ({c.professional})</> : null}.</p>
          <p className="mt-3"><strong>Prioridade:</strong> {PRIORITY[c.priority]}</p>
          <p className="mt-3"><strong>Motivo:</strong> {c.reason}</p>
          {c.clinical_summary && <p className="mt-3 whitespace-pre-wrap"><strong>Resumo clínico:</strong> {c.clinical_summary}</p>}
        </>
      );
  }
}

/** Modelo de impressão de atestado e demais documentos (baseado no modelo Atestado_Medico). */
export default function DocumentPrint() {
  const { id } = useParams<{ id: string }>();
  const { data: doc, error, isLoading } = useApi<SignedDoc>(`/clinical/documents/${id}`);
  if (isLoading) return <Loading />;
  if (error || !doc) return <div className="p-6"><ErrorBox error={error} /></div>;
  const p = doc.payload;
  const sig = doc.signature;
  const simulated = sig?.is_simulated;

  return (
    <PrintPage doc={doc}>
      <div className="flex min-h-[273mm] flex-col">
        <header className="flex items-start justify-between gap-6 border-b border-slate-200 pb-5">
          <div className="max-w-[45%]">
            <div className="mb-2 flex items-center gap-2">
              <ClinicLogo name={p.clinic.name} />
              <span className="text-xl font-bold text-brand-700">{p.clinic.name}</span>
            </div>
            <p className="text-xs font-bold">{p.clinic.name}</p>
            {p.clinic.address && <p className="text-xs text-slate-600">{p.clinic.address}</p>}
            {p.clinic.phone && <p className="text-xs text-slate-600">Telefone: {p.clinic.phone}</p>}
          </div>
          <div className="flex gap-4 rounded-md border border-slate-300 p-3">
            <div className="text-center">
              {sig ? <QR value={sig.verify_url} size={80} /> : <div className="h-20 w-20 bg-slate-100" />}
              <p className="mt-1 text-[9px] font-semibold text-slate-500">Código de verificação</p>
              <p className="mt-0.5 rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-bold">{sig?.verification_code ?? "—"}</p>
            </div>
            <div className="max-w-56 space-y-2 text-[11px]">
              {sig ? (
                <>
                  <p>Documento assinado digitalmente em <strong>{dateTimeFull(sig.signed_at)}</strong> por <strong>{sig.signer_name}</strong>.</p>
                  {simulated ? (
                    <p className="font-semibold text-red-700">Assinatura SIMULADA (desenvolvimento) — sem validade jurídica.</p>
                  ) : (
                    <p>Para validar a assinatura, acesse <strong>validar.iti.gov.br</strong>, leia o QR Code e utilize o código.</p>
                  )}
                  <p>Para acessar o documento digital: <strong>{verifyHost(sig.verify_url)}</strong> · código de acesso <strong>{sig.access_code}</strong></p>
                </>
              ) : (
                <p className="font-semibold text-red-700">Documento ainda não assinado.</p>
              )}
            </div>
          </div>
        </header>

        <h1 className="my-8 text-center text-lg font-bold">{DOC_TYPE_LABEL[p.kind]}</h1>
        <div className="text-[13px] leading-relaxed"><Body p={p} /></div>
        {p.replaces_verification_code && <p className="mt-4 text-xs text-slate-600">Este documento substitui o documento {p.replaces_verification_code}.</p>}

        <div className="flex-1" />

        <section className="mt-16 text-right">
          <p className="font-bold">{p.doctor.name}</p>
          <p>{p.doctor.specialty}</p>
          <p>CRM {p.doctor.crm}/{p.doctor.crm_uf}</p>
          <p className="mt-6 text-slate-600">{p.clinic.city ?? ""}{p.clinic.city ? ", " : ""}{longDateBR(p.issued_date)}.</p>
        </section>

        <footer className="mt-10 flex items-center gap-4 border-t border-slate-200 pt-4 text-[10px] text-slate-600">
          <div className="text-center font-black leading-none text-slate-800">ICP<br /><span className="text-[9px]">Brasil</span></div>
          {simulated ? (
            <p>Documento emitido em ambiente de desenvolvimento com <strong>assinatura simulada</strong>. Não possui validade jurídica.</p>
          ) : (
            <p>Assinado eletronicamente com certificado digital <strong>ICP-Brasil</strong>, nos termos da <strong>MP nº 2.200-2/2001</strong>, <strong>Resolução CFM nº 2.299/2021</strong> e <strong>Resolução CFM nº 2.381/2024</strong>.</p>
          )}
        </footer>
      </div>
    </PrintPage>
  );
}
