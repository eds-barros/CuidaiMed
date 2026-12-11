export type Role = "GESTOR" | "SECRETARIA" | "MEDICO";

export interface SessionClinic { id: string; name: string; account_id: string; roles: Role[] }
export type PlatformRole = "SUPORTE" | "ADMIN";
export interface SessionUser {
  id: string; name: string; email: string; doctor_id: string | null;
  platform_role: PlatformRole | null; must_change_password: boolean;
}
export interface BlockedAccount { account_id: string; name: string; is_manager: boolean; reason: "SUSPENSA" | "PLANO_VENCIDO"; can_pay: boolean }
export interface BillingAlert { account_id: string; name: string; is_manager: boolean; status: PlanStatus; plan_expires_on: string; block_on: string | null }
export interface Session { user: SessionUser; clinics: SessionClinic[]; blocked_accounts: BlockedAccount[]; billing_alerts: BillingAlert[] }

export interface PatientBrief {
  id: string; name: string; cpf: string; birth_date: string; age: number; sex: string; phone: string; active: boolean;
}
export interface Address {
  id: string; type: string; cep: string; street: string; number: string; complement?: string | null;
  district: string; city: string; uf: string; is_primary: boolean; active: boolean;
}
export interface HealthPlan { id: string; name: string; ans_code?: string | null; active: boolean }
export interface Patient extends PatientBrief {
  email?: string | null; health_plan_id?: string | null; health_plan?: HealthPlan | null; health_plan_card?: string | null;
  notes?: string | null; addresses?: Address[] | null; created_at: string; stats?: { appointments: number; no_shows: number };
}
export interface Specialty { id: string; name: string; active: boolean; system: boolean; doctor_count?: number }
export interface DoctorLink { active: boolean; work_days: number[]; work_start: string; work_end: string; slot_minutes: number; consultation_price: number | null }
export interface Doctor {
  id: string; name: string; crm: string; crm_uf: string; specialty: Specialty | null; active: boolean;
  rqe?: string | null; email?: string | null; phone?: string | null; user_id?: string | null; clinic_link?: DoctorLink | null;
}
export interface Procedure { id: string; name: string; category: string; duration_minutes: number; price: number; preparation?: string | null; active: boolean }
export interface Appointment {
  id: string; type: "CONSULTA" | "PROCEDIMENTO"; status: string; start_at: string; end_at: string;
  patient: PatientBrief; doctor: Doctor | null; procedure: Procedure | null; payment_type: string; health_plan: HealthPlan | null;
  price: number | null; notes: string | null; confirmed_at: string | null; confirmation_channel: string | null;
  cancel_reason: string | null; cancelled_at: string | null; completed_at: string | null; has_record: boolean;
}
export interface FinCategory { id: string; kind: "RECEBER" | "PAGAR"; name: string; active: boolean; system: boolean }
export interface FinEntry {
  id: string; kind: "RECEBER" | "PAGAR"; category: FinCategory; description: string; amount: number; due_date: string; status: string;
  paid_at: string | null; paid_amount: number | null; payment_method: string | null; patient: PatientBrief | null; appointment_id: string | null;
  health_plan: HealthPlan | null; supplier: string | null; document_number: string | null; notes: string | null; cancel_reason: string | null;
}
export interface SignatureInfo {
  verification_code: string; access_code: string; content_hash: string; provider: string; is_simulated: boolean;
  signer_name: string; signer_crm: string; signer_crm_uf: string; certificate_subject: string | null; signed_at: string; verify_url: string;
}
export interface DocPayload {
  kind: string; document_id: string; issued_date: string; appointment_date: string;
  clinic: { name: string; cnpj: string | null; phone: string | null; email: string | null; address: string; city: string | null; uf: string | null };
  doctor: { name: string; crm: string; crm_uf: string; specialty: string; rqe: string | null };
  patient: { name: string; cpf: string; birth_date: string; age: number; sex: string };
  content: Record<string, any>;
  replaces_verification_code: string | null; correction_reason: string | null;
}
export interface SignedDoc {
  id: string; kind: string; status: string; appointment_id: string; patient_id: string; doctor_id: string;
  content: Record<string, any>; replaces_id: string | null; replaced_by_id: string | null; correction_reason: string | null;
  signature_error: string | null; issued_at: string | null; created_at: string; can_edit: boolean;
  signature: SignatureInfo | null; payload: DocPayload; available_to_patient: boolean;
}

// ---- Painel da plataforma (/admin)
export interface Plan {
  id: string; name: string; description: string | null; max_clinics: number | null; max_users: number | null;
  monthly_price: number | null; annual_price: number | null; active: boolean; accounts_count?: number;
}
export type PlanStatus = "SEM_PLANO" | "EM_DIA" | "VENCE_EM_BREVE" | "EM_CARENCIA" | "BLOQUEADO";
export type BillingCycle = "MENSAL" | "ANUAL";
export interface Company {
  id: string; name: string; legal_name: string | null; cnpj: string | null; email: string | null; phone: string | null;
  responsible_name: string | null; notes: string | null; active: boolean; suspended_reason: string | null;
  plan: Plan | null; plan_expires_on: string | null; plan_status: PlanStatus; block_on: string | null; created_at: string;
  billing_cycle: BillingCycle; billing_email: string | null;
  clinics_count: number; users_count: number;
}
export interface CompanyClinic {
  id: string; name: string; cnpj: string | null; phone: string | null; email: string | null; city: string | null; uf: string | null;
  active: boolean; users_count: number; [k: string]: string | number | boolean | null;
}
export interface CompanyAccess { id: string; clinic_id: string; clinic_name: string; roles: Role[]; active: boolean }
export interface CompanyUser {
  id: string; name: string; email: string; active: boolean; last_login_at: string | null;
  doctor: { id: string; name: string; crm: string; crm_uf: string } | null; memberships: CompanyAccess[];
}
export interface CompanyDetail extends Company { clinics: CompanyClinic[]; users: CompanyUser[] }
export interface AdminSummary {
  accounts: number; active: number; suspended: number; grace: number; blocked: number; expiring: number; without_plan: number;
  clinics: number; users: number; invoices_open: number; invoices_open_amount: number; invoices_overdue: number; received_month: number;
}
export type InvoiceStatus = "ABERTA" | "PAGA" | "CANCELADA";
export type PayMethod = "PIX" | "BOLETO" | "CARTAO_CREDITO" | "CARTAO_DEBITO";
export interface Invoice {
  id: string; number: number; plan_name: string; cycle: BillingCycle; period_start: string; period_end: string; amount: number;
  due_date: string; status: InvoiceStatus; overdue: boolean; payment_method: PayMethod | "MANUAL" | null; checkout_url: string | null;
  pix_code: string | null; boleto_line: string | null; charge_expires_at: string | null; paid_at: string | null; paid_amount: number | null;
  canceled_reason: string | null; provider: string | null; created_at: string; account?: { id: string; name: string };
}
export interface AccountBilling {
  id: string; name: string; billing_cycle: BillingCycle; plan_expires_on: string | null; plan_status: PlanStatus; block_on: string | null;
  grace_days: number; methods: PayMethod[]; simulated: boolean;
  plan: { name: string; monthly_price: number | null; annual_price: number | null; max_clinics: number | null; max_users: number | null } | null;
  invoices?: Invoice[];
}
export interface StaffMember { id: string; name: string; email: string; role: PlatformRole; active: boolean; must_change_password: boolean; last_login_at: string | null }
