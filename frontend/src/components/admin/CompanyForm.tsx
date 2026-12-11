"use client";

import { SelectField, TextAreaField, TextField, type Tone } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { maskCNPJ, maskPhone, money } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Company, Plan, PlanStatus } from "@/lib/types";

export const PLAN_STATUS_TONE: Record<PlanStatus, Tone> = { SEM_PLANO: "gray", EM_DIA: "green", VENCE_EM_BREVE: "amber", EM_CARENCIA: "red", BLOQUEADO: "red" };

/** Nível Administrador altera; Suporte só consulta (o backend também impõe a regra). */
export function useCanEditPlatform() {
  return useAuth().session?.user.platform_role === "ADMIN";
}

/** "usado/limite", ou só o usado quando o plano não tem limite. */
export function usage(used: number, max: number | null | undefined) {
  return max == null ? `${used}` : `${used}/${max}`;
}

export interface CompanyFormData {
  name: string; legal_name: string; cnpj: string; email: string; phone: string; responsible_name: string;
  notes: string; plan_id: string; plan_expires_on: string; billing_cycle: string; billing_email: string;
}

export const emptyCompany: CompanyFormData = {
  name: "", legal_name: "", cnpj: "", email: "", phone: "", responsible_name: "", notes: "", plan_id: "", plan_expires_on: "",
  billing_cycle: "MENSAL", billing_email: "",
};

export function companyToForm(c: Company): CompanyFormData {
  return {
    name: c.name, legal_name: c.legal_name ?? "", cnpj: c.cnpj ?? "", email: c.email ?? "", phone: c.phone ?? "",
    responsible_name: c.responsible_name ?? "", notes: c.notes ?? "", plan_id: c.plan?.id ?? "", plan_expires_on: c.plan_expires_on ?? "",
    billing_cycle: c.billing_cycle, billing_email: c.billing_email ?? "",
  };
}

/** Corpo da API: campos vazios viram null. */
export function companyBody(f: CompanyFormData) {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(f)) out[k] = v.trim() ? v.trim() : null;
  out.name = f.name.trim();
  return out;
}

function planLabel(p: Plan) {
  const filiais = p.max_clinics == null ? "filiais ilimitadas" : p.max_clinics === 1 ? "1 filial" : `até ${p.max_clinics} filiais`;
  const usuarios = p.max_users == null ? "usuários ilimitados" : p.max_users === 1 ? "1 usuário" : `até ${p.max_users} usuários`;
  const price = [p.monthly_price != null && `${money(p.monthly_price)}/mês`, p.annual_price != null && `${money(p.annual_price)}/ano`].filter(Boolean).join(" ou ");
  return `${p.name} — ${filiais}, ${usuarios}${price ? ` · ${price}` : ""}`;
}

export function CompanyFields({ f, setF, currentPlanId }: { f: CompanyFormData; setF: (f: CompanyFormData) => void; currentPlanId?: string | null }) {
  const plans = useApi<Plan[]>("/admin/plans");
  const set = (k: keyof CompanyFormData) => (v: string) => setF({ ...f, [k]: v });
  const options = (plans.data ?? [])
    .filter((p) => p.active || p.id === currentPlanId)
    .map((p) => ({ value: p.id, label: planLabel(p) + (p.active ? "" : " (inativo)") }));
  return (
    <div className="grid gap-3 sm:grid-cols-6">
      <TextField className="sm:col-span-3" label="Nome fantasia" required value={f.name} onChange={set("name")} />
      <TextField className="sm:col-span-3" label="Razão social" value={f.legal_name} onChange={set("legal_name")} />
      <TextField className="sm:col-span-2" label="CNPJ" inputMode="numeric" value={f.cnpj} onChange={(v) => setF({ ...f, cnpj: maskCNPJ(v) })} />
      <TextField className="sm:col-span-2" label="Telefone" inputMode="tel" value={f.phone} onChange={(v) => setF({ ...f, phone: maskPhone(v) })} />
      <TextField className="sm:col-span-2" label="E-mail da empresa" type="email" value={f.email} onChange={set("email")} />
      <TextField className="sm:col-span-3" label="Responsável pelo contrato" value={f.responsible_name} onChange={set("responsible_name")} />
      <div className="hidden sm:col-span-3 sm:block" />
      <SelectField className="sm:col-span-4" label="Plano" value={f.plan_id} onChange={set("plan_id")} placeholder="Sem plano (sem limites)" options={options} />
      <TextField className="sm:col-span-2" label="Vencimento do plano" type="date" value={f.plan_expires_on} onChange={set("plan_expires_on")} hint="Após 15 dias de carência o acesso é bloqueado" />
      <SelectField className="sm:col-span-2" label="Ciclo de cobrança" value={f.billing_cycle} onChange={set("billing_cycle")} options={[{ value: "MENSAL", label: "Mensal" }, { value: "ANUAL", label: "Anual" }]} />
      <TextField className="sm:col-span-4" label="E-mail para cobrança" type="email" value={f.billing_email} onChange={set("billing_email")} hint="Se vazio, usa o e-mail da empresa" />
      <TextAreaField className="sm:col-span-6" label="Observações internas" value={f.notes} onChange={set("notes")} rows={2} />
    </div>
  );
}
