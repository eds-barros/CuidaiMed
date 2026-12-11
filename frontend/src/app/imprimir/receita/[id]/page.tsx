"use client";

import { useParams } from "next/navigation";
import { ClinicLogo, dateTimeFull, PrintPage, QR, verifyHost } from "@/components/print/PrintKit";
import { ErrorBox, Loading } from "@/components/ui";
import { dateBR } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { SignedDoc } from "@/lib/types";

const SEX: Record<string, string> = { MASCULINO: "M", FEMININO: "F", OUTRO: "Outro", NAO_INFORMADO: "—" };

/** Modelo de impressão da receita digital (baseado no modelo Receita_medica). */
export default function PrescriptionPrint() {
  const { id } = useParams<{ id: string }>();
  const { data: doc, error, isLoading } = useApi<SignedDoc>(`/clinical/prescriptions/${id}`);
  if (isLoading) return <Loading />;
  if (error || !doc) return <div className="p-6"><ErrorBox error={error} /></div>;
  const p = doc.payload;
  const sig = doc.signature;
  const items: { medication: string; dosage: string; quantity: string }[] = p.content.items ?? [];
  const simulated = sig?.is_simulated;

  return (
    <PrintPage doc={doc}>
      <div className="flex min-h-[273mm] flex-col">
        {/* Cabeçalho: logo · código da receita · QR + código de acesso */}
        <header className="flex items-start justify-between gap-4 border-b-2 border-slate-300 pb-3">
          <ClinicLogo name={p.clinic.name} />
          <div className="flex-1 text-center">
            <p className="text-sm">Código da Receita:</p>
            <p className="text-2xl font-bold tracking-wide">{sig?.verification_code ?? "— não assinada —"}</p>
            {sig && <p className="text-sm">consulte este documento em {verifyHost(sig.verify_url)}</p>}
          </div>
          <div className="w-28 text-center">
            {sig ? <QR value={sig.verify_url} size={88} /> : <div className="h-[88px] w-[88px] bg-slate-100" />}
            <p className="mt-1 text-[10px] text-slate-500">código de acesso</p>
            <p className="text-lg font-bold tracking-wider">{sig?.access_code ?? "——"}</p>
          </div>
        </header>

        {/* Médico e clínica */}
        <section className="grid grid-cols-2 gap-6 border-b border-slate-300 py-3">
          <div>
            <p className="font-bold">{p.doctor.name}</p>
            <p>CRM: {p.doctor.crm} {p.doctor.crm_uf}{p.doctor.rqe ? ` · RQE ${p.doctor.rqe}` : ""}</p>
            <p>Especialidade: {p.doctor.specialty}</p>
          </div>
          <div>
            <p className="font-bold">{p.clinic.name}</p>
            {p.clinic.address && <p>{p.clinic.address}</p>}
            {p.clinic.phone && <p>Tel: {p.clinic.phone}</p>}
            {p.clinic.email && <p>E-mail: {p.clinic.email}</p>}
          </div>
        </section>

        {/* Paciente */}
        <section className="grid grid-cols-2 gap-x-6 gap-y-1 border-b-[3px] border-slate-300 py-3">
          <p><strong>Paciente: {p.patient.name.toUpperCase()}</strong></p>
          <p><strong>CPF:</strong> {p.patient.cpf}</p>
          <p><strong>Sexo:</strong> {SEX[p.patient.sex]}</p>
          <p><strong>Idade:</strong> {p.patient.age} anos</p>
        </section>

        <h1 className="py-4 text-center text-lg font-bold">RECEITA DIGITAL</h1>

        <ol className="space-y-5">
          {items.map((it, i) => (
            <li key={i} className="grid grid-cols-[24px_1fr_auto] gap-x-2">
              <span className="font-bold">{i + 1}.</span>
              <div>
                <p className="font-bold">{it.medication}</p>
                <p className="mt-1 font-semibold">{it.dosage}</p>
              </div>
              <span className="whitespace-nowrap">[{it.quantity}]</span>
            </li>
          ))}
        </ol>
        {p.content.notes && <p className="mt-6 whitespace-pre-wrap">{p.content.notes}</p>}
        {p.replaces_verification_code && (
          <p className="mt-4 text-xs text-slate-600">Esta receita substitui a receita {p.replaces_verification_code}{p.correction_reason ? ` (motivo: ${p.correction_reason})` : ""}.</p>
        )}

        <div className="flex-1" />

        {/* Local, data e assinatura */}
        <section className="mt-10 flex flex-col items-end gap-2">
          <p>{p.clinic.city ?? ""}{p.clinic.city ? " , " : ""}{dateBR(p.issued_date)}</p>
          <div className="w-80">
            {sig && (
              <div className="flex items-center gap-2 rounded bg-slate-50 px-3 py-2">
                <span className="text-2xl" aria-hidden>🔑</span>
                <div>
                  <p className="text-sm font-bold">{sig.signer_name}</p>
                  <p className="text-[10px]">{simulated ? "Assinatura SIMULADA (ambiente de desenvolvimento)" : "Assinado com certificado digital ICP-Brasil"} - {dateTimeFull(sig.signed_at)}</p>
                </div>
              </div>
            )}
            <div className="mt-2 border-t border-slate-800 pt-1 text-sm font-semibold">{p.doctor.name}, {p.doctor.crm} {p.doctor.crm_uf}</div>
          </div>
        </section>

        <footer className="-mx-[12mm] -mb-[12mm] mt-8 bg-emerald-50 px-[12mm] py-4 text-sm">
          <p className="font-bold">ORIENTAÇÕES AO FARMACÊUTICO</p>
          {simulated ? (
            <p>Documento emitido em ambiente de desenvolvimento com assinatura simulada — <strong>sem validade jurídica, não dispensar</strong>.</p>
          ) : (
            <>
              <p>Esta receita foi assinada com certificado digital ICP-Brasil.</p>
              <p>Para validar a assinatura acesse <strong>validar.iti.gov.br</strong></p>
            </>
          )}
          {sig && <p>Confira a autenticidade em <strong>{verifyHost(sig.verify_url)}</strong> com o código da receita e o código de acesso.</p>}
        </footer>
      </div>
    </PrintPage>
  );
}
