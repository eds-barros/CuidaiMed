"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { SignedDoc } from "@/lib/types";

export function QR({ value, size = 96 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string>("");
  useEffect(() => {
    QRCode.toDataURL(value, { margin: 0, width: size * 3, errorCorrectionLevel: "M" }).then(setSrc).catch(() => setSrc(""));
  }, [value, size]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="QR Code para verificação do documento" width={size} height={size} /> : <div style={{ width: size, height: size }} className="bg-slate-100" />;
}

export function dateTimeFull(iso: string) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));
}

export function ClinicLogo({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <div className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-brand-600 text-lg font-bold text-white print:bg-brand-600" aria-hidden>
      {initials || "✚"}
    </div>
  );
}

/** Página A4 com barra de ações e marcas d'água (rascunho / assinatura simulada). */
export function PrintPage({ doc, children }: { doc: SignedDoc; children: React.ReactNode }) {
  const signed = doc.available_to_patient;
  const simulated = doc.signature?.is_simulated;
  const watermark = !signed ? "RASCUNHO — NÃO ASSINADO" : simulated ? "ASSINATURA SIMULADA — SEM VALIDADE JURÍDICA" : doc.replaced_by_id ? "SUBSTITUÍDO POR CORREÇÃO" : null;
  return (
    <>
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 px-2">
        <button onClick={() => window.close()} className="text-sm text-slate-700 underline">Fechar</button>
        <div className="flex items-center gap-3">
          {!signed && <span className="text-sm text-red-700">Documento sem assinatura válida não pode ser entregue ao paciente (RN-53).</span>}
          <button onClick={() => window.print()} disabled={!signed} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Imprimir / salvar PDF</button>
        </div>
      </div>
      <article className="print-page relative mx-auto min-h-[297mm] w-[210mm] max-w-full overflow-hidden bg-white p-[12mm] text-[13px] leading-snug text-slate-900 shadow-xl">
        {watermark && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
            <span className="-rotate-30 select-none text-center text-4xl font-black uppercase tracking-wider text-red-500/15">{watermark}</span>
          </div>
        )}
        {children}
      </article>
    </>
  );
}

export function verifyHost(url: string) {
  try {
    const u = new URL(url);
    return `${u.host}/verificar`;
  } catch {
    return url;
  }
}
