"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getClinicId, refreshSession, setAccessToken, setClinicId, setUnauthorizedHandler } from "./api";
import type { Role, Session, SessionClinic } from "./types";

interface AuthState {
  loading: boolean;
  session: Session | null;
  clinic: SessionClinic | null;
  roles: Role[];
  perms: Set<string>;
  isDoctor: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: Record<string, string>) => Promise<void>;
  logout: () => Promise<void>;
  selectClinic: (id: string) => void;
  reload: () => Promise<void>;
  changePassword: (current_password: string, new_password: string) => Promise<void>;
  can: (perm: string) => boolean;
}

// Espelho da matriz do backend (app/permissions.py) — o backend continua sendo a autoridade.
const ROLE_PERMS: Record<Role, string[]> = {
  GESTOR: ["clinic.admin", "catalog.read", "catalog.write", "patient.read", "patient.write", "agenda.read", "agenda.write", "finance.receivable", "finance.payable", "audit.read"],
  SECRETARIA: ["catalog.read", "catalog.write", "patient.read", "patient.write", "agenda.read", "agenda.write", "finance.receivable"],
  MEDICO: ["catalog.read", "patient.read", "patient.write", "agenda.read", "agenda.write", "clinical.read", "clinical.write"],
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [clinicId, setClinic] = useState<string | null>(getClinicId());
  const router = useRouter();

  const apply = useCallback((data: Record<string, unknown> | null) => {
    if (!data) {
      setSession(null);
      return;
    }
    if (typeof data.access_token === "string") setAccessToken(data.access_token);
    const s = { user: data.user, clinics: data.clinics, blocked_accounts: data.blocked_accounts ?? [], billing_alerts: data.billing_alerts ?? [] } as Session;
    setSession(s);
    const current = getClinicId();
    const chosen = s.clinics.find((c) => c.id === current) ?? s.clinics[0] ?? null;
    setClinicId(chosen?.id ?? null);
    setClinic(chosen?.id ?? null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession(null);
      setAccessToken(null);
      router.replace("/login");
    });
    refreshSession()
      .then(apply)
      .finally(() => setLoading(false));
  }, [apply, router]);

  const clinic = session?.clinics.find((c) => c.id === clinicId) ?? null;
  const roles = clinic?.roles ?? [];
  const perms = useMemo(() => new Set(roles.flatMap((r) => ROLE_PERMS[r] ?? [])), [roles]);

  const value: AuthState = {
    loading,
    session,
    clinic,
    roles,
    perms,
    isDoctor: roles.includes("MEDICO") && !!session?.user.doctor_id,
    can: (p) => perms.has(p),
    login: async (email, password) => apply(await api("/auth/login", { method: "POST", body: { email, password } })),
    register: async (data) => apply(await api("/auth/register", { method: "POST", body: data })),
    logout: async () => {
      await api("/auth/logout", { method: "POST" }).catch(() => undefined);
      setAccessToken(null);
      setSession(null);
      router.replace("/login");
    },
    selectClinic: (id) => {
      setClinicId(id);
      setClinic(id);
      window.location.assign("/dashboard"); // recarrega garantindo que nenhum dado da clínica anterior permaneça em cache
    },
    reload: async () => apply(await api("/auth/me")),
    // A troca encerra as outras sessões e devolve uma sessão nova para esta aba.
    changePassword: async (current_password, new_password) =>
      apply(await api("/auth/change-password", { method: "POST", body: { current_password, new_password } })),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Página inicial conforme a situação do usuário. */
export function homePath(session: Session | null): string {
  if (!session) return "/login";
  if (session.user.must_change_password) return "/trocar-senha";
  if (session.user.platform_role) return "/admin";
  if (session.clinics.length === 0 && session.blocked_accounts.some((b) => b.can_pay)) return "/assinatura";
  return "/dashboard";
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth fora do AuthProvider");
  return v;
}
