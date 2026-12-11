"use client";

import { SelectField } from "@/components/ui";
import { ROLE_LABEL } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { CompanyClinic, CompanyUser } from "@/lib/types";

/** Acesso por filial: ligado/desligado, perfis e (para perfil Médico) o médico vinculado. */
export type AccessState = Record<string, { enabled: boolean; roles: string[]; doctor_id: string }>;

export function accessFromUser(clinics: CompanyClinic[], user: CompanyUser | null): AccessState {
  const out: AccessState = {};
  for (const c of clinics) {
    const m = user?.memberships.find((x) => x.clinic_id === c.id);
    out[c.id] = { enabled: !!m?.active, roles: m ? [...m.roles] : ["SECRETARIA"], doctor_id: "" };
  }
  return out;
}

export function accessBody(state: AccessState) {
  return Object.entries(state)
    .filter(([, v]) => v.enabled)
    .map(([clinic_id, v]) => ({ clinic_id, roles: v.roles, active: true, doctor_id: v.doctor_id || null }));
}

interface DoctorOption { id: string; name: string; crm: string; crm_uf: string; user_id: string | null }

function DoctorSelect({ clinicId, userId, value, onChange }: { clinicId: string; userId: string | null; value: string; onChange: (v: string) => void }) {
  const { data } = useApi<DoctorOption[]>(`/admin/clinics/${clinicId}/doctors`);
  const linked = data?.find((d) => userId && d.user_id === userId);
  if (linked) return <p className="text-xs text-slate-600">Médico vinculado: {linked.name} (CRM {linked.crm}/{linked.crm_uf})</p>;
  const options = (data ?? []).filter((d) => !d.user_id).map((d) => ({ value: d.id, label: `${d.name} — CRM ${d.crm}/${d.crm_uf}` }));
  return (
    <SelectField
      label="Médico vinculado"
      required
      value={value}
      onChange={onChange}
      placeholder={options.length ? "Selecione" : "Nenhum médico livre nesta filial"}
      options={options}
    />
  );
}

export function AccessEditor({ clinics, userId, value, onChange }: { clinics: CompanyClinic[]; userId: string | null; value: AccessState; onChange: (v: AccessState) => void }) {
  const set = (id: string, patch: Partial<AccessState[string]>) => onChange({ ...value, [id]: { ...value[id], ...patch } });
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Acesso por filial</legend>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {clinics.map((c) => {
          const v = value[c.id];
          if (!v) return null;
          return (
            <li key={c.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" checked={v.enabled} disabled={!c.active && !v.enabled} onChange={() => set(c.id, { enabled: !v.enabled })} />
                {c.name} {!c.active && <span className="text-xs font-normal text-red-700">(filial inativa)</span>}
              </label>
              {v.enabled && (
                <div className="flex flex-wrap gap-3" role="group" aria-label={`Perfis em ${c.name}`}>
                  {Object.entries(ROLE_LABEL).map(([r, l]) => (
                    <label key={r} className="flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        checked={v.roles.includes(r)}
                        onChange={() => set(c.id, { roles: v.roles.includes(r) ? v.roles.filter((x) => x !== r) : [...v.roles, r] })}
                      />
                      {l}
                    </label>
                  ))}
                </div>
              )}
              {v.enabled && v.roles.includes("MEDICO") && (
                <div className="sm:col-span-2">
                  <DoctorSelect clinicId={c.id} userId={userId} value={v.doctor_id} onChange={(d) => set(c.id, { doctor_id: d })} />
                  <p className="mt-1 text-xs text-slate-500">O médico (CRM, especialidade) é cadastrado pelo gestor da clínica em Médicos.</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
