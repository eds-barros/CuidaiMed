// Cliente HTTP: access token só em memória; refresh token em cookie httpOnly (renovação automática).
let accessToken: string | null = null;
let clinicId: string | null = typeof window !== "undefined" ? window.localStorage.getItem("cm_clinic") : null;
let refreshing: Promise<boolean> | null = null;
let onUnauthorized: (() => void) | null = null;

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function setAccessToken(t: string | null) {
  accessToken = t;
}
export function setClinicId(id: string | null) {
  clinicId = id;
  if (typeof window !== "undefined") {
    if (id) window.localStorage.setItem("cm_clinic", id);
    else window.localStorage.removeItem("cm_clinic");
  }
}
export function getClinicId() {
  return clinicId;
}
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

let sessionRefresh: Promise<Record<string, unknown> | null> | null = null;

async function doRefresh(): Promise<Record<string, unknown> | null> {
  const r = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "same-origin" });
  if (!r.ok) return null;
  const data = await r.json();
  accessToken = data.access_token;
  return data;
}

/**
 * O refresh token é rotacionado a cada uso e o backend trata a reapresentação de um token já
 * usado como roubo (revoga a sessão). Por isso as renovações nunca podem correr em paralelo:
 * - na mesma aba, chamadas simultâneas compartilham a mesma requisição;
 * - entre abas (ex.: aba de impressão), o Web Locks API serializa, e a segunda aba já envia o cookie novo.
 */
export function refreshSession(): Promise<Record<string, unknown> | null> {
  if (!sessionRefresh) {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    const pending: Promise<Record<string, unknown> | null> = locks
      ? new Promise((resolve, reject) => {
          locks.request("cm_auth_refresh", () => doRefresh().then(resolve, reject)).catch(reject);
        })
      : doRefresh();
    sessionRefresh = pending.finally(() => {
      sessionRefresh = null;
    });
  }
  return sessionRefresh;
}

async function tryRefresh(): Promise<boolean> {
  if (!refreshing) refreshing = refreshSession().then((d) => !!d).finally(() => (refreshing = null));
  return refreshing;
}

function messageFrom(data: unknown, status: number): string {
  if (data && typeof data === "object" && "detail" in data) {
    const d = (data as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (d && typeof d === "object" && "message" in d) return String((d as { message: unknown }).message);
  }
  if (status === 403) return "Seu perfil não tem permissão para esta ação.";
  if (status >= 500) return "Erro no servidor. Tente novamente.";
  return "Não foi possível concluir a operação.";
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; retry?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
  if (clinicId) headers["X-Clinic-Id"] = clinicId;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`/api/v1${path}`, {
    method: opts.method || "GET",
    headers,
    credentials: "same-origin",
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && opts.retry !== false && !path.startsWith("/auth/login")) {
    if (await tryRefresh()) return api<T>(path, { ...opts, retry: false });
    onUnauthorized?.();
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, messageFrom(data, res.status), data);
  return data as T;
}

export const fetcher = <T,>(path: string) => api<T>(path);
