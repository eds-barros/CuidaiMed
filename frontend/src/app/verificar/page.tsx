"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Badge, Button, ErrorBox, TextField } from "@/components/ui";
import { dateBR, DOC_TYPE_LABEL } from "@/lib/format";
import type { DocPayload } from "@/lib/types";

interface Result {
  valid: boolean; is_simulated: boolean; replaced: boolean; doc_kind: string; verification_code: string; content_hash: string;
  signer_name: string; signer_crm: string; signer_crm_uf: string; certificate_subject: string | null; signed_at: string; document: DocPayload;
}

function VerifyForm() {
  const params = useSearchParams();
  const [code, setCode] = useState(params.get("codigo") ?? "");
  const [access, setAccess] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await fetch("/api/v1/public/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, access_code: access }) });
      const data = await r.json();
      if (!r.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Não foi possível verificar");
      setResult(data);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const d = result?.document;
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-8">
      <Link href="/login" className="mb-6 flex items-center gap-2 text-xl font-bold text-brand-700"><span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-white">✚</span> CuidaiMed</Link>
      <h1 className="text-2xl font-bold">Verificar autenticidade de documento</h1>
      <p className="mb-6 text-sm text-slate-600">Informe o código impresso na receita ou atestado e o código de acesso de 6 dígitos.</p>
      <form onSubmit={submit} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-[1fr_160px_auto] sm:items-end">
        <TextField label="Código do documento" required value={code} onChange={(v) => setCode(v.toUpperCase())} placeholder="ABC123-XYZ789" />
        <TextField label="Código de acesso" required value={access} onChange={(v) => setAccess(v.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" />
        <Button type="submit" loading={busy}>Verificar</Button>
      </form>
      <div className="mt-4"><ErrorBox error={error} /></div>
      {result && d && (
        <section className="mt-6 space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            {result.valid ? <Badge tone="green">✓ Assinatura íntegra</Badge> : <Badge tone="red">✗ Assinatura inválida</Badge>}
            {result.is_simulated && <Badge tone="red">Assinatura simulada — sem validade jurídica</Badge>}
            {result.replaced && <Badge tone="amber">Substituído por documento corrigido</Badge>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Documento</dt><dd>{DOC_TYPE_LABEL[result.doc_kind]}</dd>
            <dt className="text-slate-500">Emitido em</dt><dd>{dateBR(d.issued_date)}</dd>
            <dt className="text-slate-500">Médico</dt><dd>{result.signer_name} — CRM {result.signer_crm}/{result.signer_crm_uf}</dd>
            <dt className="text-slate-500">Paciente</dt><dd>{d.patient.name} ({d.patient.age} anos)</dd>
            <dt className="text-slate-500">Estabelecimento</dt><dd>{d.clinic.name}</dd>
            <dt className="text-slate-500">Hash SHA-256</dt><dd className="break-all font-mono text-xs">{result.content_hash}</dd>
          </dl>
          {result.doc_kind === "RECEITA" && (
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {d.content.items?.map((i: { medication: string; dosage: string; quantity: string }, k: number) => <li key={k}><strong>{i.medication}</strong> — {i.dosage} [{i.quantity}]</li>)}
            </ol>
          )}
          {result.doc_kind === "ATESTADO" && <p className="text-sm">Afastamento de {d.content.days} dia(s) a partir do atendimento em {dateBR(d.appointment_date)}.</p>}
          <p className="text-xs text-slate-500">A validação da cadeia ICP-Brasil do arquivo assinado pode ser feita também em validar.iti.gov.br.</p>
        </section>
      )}
    </main>
  );
}

export default function VerifyPage() {
  return <Suspense><VerifyForm /></Suspense>;
}
