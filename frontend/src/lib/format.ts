// Formatos brasileiros (pt-BR, BRL, fuso de Brasília).
export const TZ = "America/Sao_Paulo";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function money(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  return brl.format(Number(v));
}

/** "2026-12-10" → "10/12/2026" (sem conversão de fuso, é data pura). */
export function dateBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function dateTimeBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}

export function timeBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function longDateBR(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** Data local (Brasília) no formato AAAA-MM-DD de um instante ISO. */
export function localDateKey(iso: string | Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    typeof iso === "string" ? new Date(iso) : iso,
  );
  return parts;
}

export function todayKey(): string {
  return localDateKey(new Date());
}

/** Monta instante ISO a partir de data e hora locais de Brasília (UTC−03:00, sem horário de verão). */
export function brasiliaISO(date: string, time: string): string {
  return `${date}T${time}:00-03:00`;
}

export function onlyDigits(v: string): string {
  return (v || "").replace(/\D/g, "");
}

export function maskCPF(v: string): string {
  const d = onlyDigits(v).slice(0, 11);
  return d
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

export function maskCNPJ(v: string): string {
  const d = onlyDigits(v).slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

export function isValidCNPJ(v: string): boolean {
  const d = onlyDigits(v);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (size: number) => {
    const w = size === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = w.reduce((s, x, i) => s + Number(d[i]) * x, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export const PLAN_STATUS_LABEL: Record<string, string> = {
  SEM_PLANO: "Sem plano", EM_DIA: "Em dia", VENCE_EM_BREVE: "Vence em breve", EM_CARENCIA: "Vencido (em carência)", BLOQUEADO: "Bloqueado por vencimento",
};
export const PAY_METHOD_LABEL: Record<string, string> = {
  PIX: "PIX", BOLETO: "Boleto", CARTAO_CREDITO: "Cartão de crédito", CARTAO_DEBITO: "Cartão de débito", MANUAL: "Baixa manual",
};
export const INVOICE_STATUS_LABEL: Record<string, string> = { ABERTA: "Em aberto", PAGA: "Paga", CANCELADA: "Cancelada" };
export const CYCLE_LABEL: Record<string, string> = { MENSAL: "Mensal", ANUAL: "Anual" };

export function maskPhone(v: string): string {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length <= 10) return d.replace(/(\d{2})(\d)/, "($1) $2").replace(/(\d{4})(\d)/, "$1-$2");
  return d.replace(/(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d)/, "$1-$2");
}

export function maskCEP(v: string): string {
  return onlyDigits(v).slice(0, 8).replace(/(\d{5})(\d)/, "$1-$2");
}

export function isValidCPF(v: string): boolean {
  const c = onlyDigits(v);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(c[i]) * (size + 1 - i);
    let dig = (sum * 10) % 11;
    if (dig === 10) dig = 0;
    if (dig !== Number(c[size])) return false;
  }
  return true;
}

export function ageFrom(birthIso: string, ref: Date = new Date()): number {
  const [y, m, d] = birthIso.slice(0, 10).split("-").map(Number);
  const [ry, rm, rd] = localDateKey(ref).split("-").map(Number);
  let age = ry - y;
  if (rm < m || (rm === m && rd < d)) age--;
  return age;
}

export function ageLabel(age: number | null | undefined): string {
  if (age === null || age === undefined) return "";
  return age === 1 ? "1 ano" : `${age} anos`;
}

export const STATUS_LABEL: Record<string, string> = {
  AGENDADA: "Agendada",
  CONFIRMADA: "Confirmada",
  REALIZADA: "Realizada",
  FALTOU: "Faltou",
  CANCELADA: "Cancelada",
};

export const STATUS_TONE: Record<string, "blue" | "green" | "gray" | "red" | "amber" | "teal"> = {
  AGENDADA: "blue",
  CONFIRMADA: "teal",
  REALIZADA: "green",
  FALTOU: "red",
  CANCELADA: "gray",
};

export const ROLE_LABEL: Record<string, string> = { GESTOR: "Gestor", SECRETARIA: "Secretária", MEDICO: "Médico" };
export const SEX_LABEL: Record<string, string> = { MASCULINO: "Masculino", FEMININO: "Feminino", OUTRO: "Outro", NAO_INFORMADO: "Não informado" };
export const ADDRESS_LABEL: Record<string, string> = { RESIDENCIAL: "Residencial", TRABALHO: "Trabalho", OUTRO: "Outro" };
export const PROC_CATEGORY_LABEL: Record<string, string> = {
  EXAME_LABORATORIAL: "Exame laboratorial",
  EXAME_IMAGEM: "Exame de imagem",
  EXAME_CARDIOLOGICO: "Exame cardiológico",
  PROCEDIMENTO_CLINICO: "Procedimento clínico",
  OUTRO: "Outro",
};
export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  DINHEIRO: "Dinheiro",
  PIX: "Pix",
  CARTAO_CREDITO: "Cartão de crédito",
  CARTAO_DEBITO: "Cartão de débito",
  BOLETO: "Boleto",
  TRANSFERENCIA: "Transferência",
  CONVENIO: "Convênio",
  OUTRO: "Outro",
};
export const CHANNEL_LABEL: Record<string, string> = { TELEFONE: "Telefone", WHATSAPP: "WhatsApp", EMAIL: "E-mail", SMS: "SMS", PRESENCIAL: "Presencial" };
export const DOC_STATUS_LABEL: Record<string, string> = {
  RASCUNHO: "Rascunho",
  AGUARDANDO_ASSINATURA: "Aguardando assinatura",
  ASSINADO: "Assinado",
  FALHA_ASSINATURA: "Falha na assinatura",
  DESCARTADO: "Descartado",
};
export const DOC_TYPE_LABEL: Record<string, string> = {
  RECEITA: "Receita",
  ATESTADO: "Atestado médico",
  DECLARACAO_COMPARECIMENTO: "Declaração de comparecimento",
  SOLICITACAO_EXAME: "Solicitação de exames",
  ENCAMINHAMENTO: "Encaminhamento",
};
export const UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"];
export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** "1.234,56" → "1234.56"; "1234.56" permanece. */
export function parseMoney(v: string): string {
  const s = (v || "").trim().replace(/[R$\s]/g, "");
  return s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
}
