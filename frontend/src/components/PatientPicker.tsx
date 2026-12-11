"use client";

import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api";
import { ageLabel } from "@/lib/format";
import type { PatientBrief } from "@/lib/types";
import { Input } from "./ui";

/** Busca de paciente por nome, CPF ou telefone — sempre exibindo a idade. */
export function PatientPicker({ value, onChange, label = "Paciente", required }: { value: PatientBrief | null; onChange: (p: PatientBrief | null) => void; label?: string; required?: boolean }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PatientBrief[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) {
      setItems([]);
      return;
    }
    const t = setTimeout(() => {
      api<{ items: PatientBrief[] }>(`/patients?q=${encodeURIComponent(q)}&page_size=8`).then((r) => setItems(r.items)).catch(() => setItems([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  if (value) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-slate-700">{label}</span>
        <div className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
          <span>
            <strong>{value.name}</strong> · {ageLabel(value.age)} · CPF {value.cpf}
          </span>
          <button type="button" className="text-brand-700 underline" onClick={() => onChange(null)}>Trocar</button>
        </div>
      </div>
    );
  }
  return (
    <div className="relative flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-slate-700">
        {label}{required && <span className="text-red-600"> *</span>}
      </label>
      <Input
        id={id}
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls={`${id}-list`}
        placeholder="Digite nome, CPF ou telefone"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && items.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute top-full z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {items.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onMouseDown={() => onChange(p)}>
                <strong>{p.name}</strong> · {ageLabel(p.age)}
                <span className="block text-xs text-slate-500">CPF {p.cpf} · {p.phone}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
