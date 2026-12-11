"use client";

import useSWR, { type SWRConfiguration } from "swr";
import { fetcher, getClinicId } from "./api";

/** GET com cache por clínica. Passe null para não buscar. */
export function useApi<T>(path: string | null, config?: SWRConfiguration<T>) {
  const key = path ? [path, getClinicId()] : null;
  return useSWR<T>(key, ([p]: [string]) => fetcher<T>(p), { revalidateOnFocus: false, ...config });
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}
