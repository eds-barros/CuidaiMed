"use client";

import { addDays, addMonths, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { todayKey } from "@/lib/format";
import { cx } from "./ui";

export type DayCount = Record<string, { total: number; active: number; cancelled: number; no_show: number }>;

/** Calendário mensal visual: cada dia mostra a quantidade de agendamentos; clique seleciona o dia. */
export function MonthCalendar({ month, onMonth, selected, onSelect, counts }: { month: Date; onMonth: (d: Date) => void; selected: string; onSelect: (key: string) => void; counts?: DayCount }) {
  const start = startOfWeek(startOfMonth(month), { weekStartsOn: 0 });
  const end = endOfWeek(endOfMonth(month), { weekStartsOn: 0 });
  const days: Date[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  const today = todayKey();
  const monthIdx = month.getMonth();

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button className="rounded-md px-2 py-1 hover:bg-slate-100" onClick={() => onMonth(addMonths(month, -1))} aria-label="Mês anterior">‹</button>
        <h3 className="font-semibold capitalize">{format(month, "MMMM 'de' yyyy", { locale: ptBR })}</h3>
        <button className="rounded-md px-2 py-1 hover:bg-slate-100" onClick={() => onMonth(addMonths(month, 1))} aria-label="Próximo mês">›</button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs font-medium text-slate-500" aria-hidden>
        {["D", "S", "T", "Q", "Q", "S", "S"].map((d, i) => <div key={i} className="py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1" role="grid" aria-label="Calendário">
        {days.map((d) => {
          const key = format(d, "yyyy-MM-dd");
          const c = counts?.[key];
          const isSel = key === selected;
          const out = d.getMonth() !== monthIdx;
          const n = c ? c.active + c.no_show : 0;
          return (
            <button
              key={key}
              role="gridcell"
              aria-selected={isSel}
              aria-label={`${format(d, "d 'de' MMMM", { locale: ptBR })}: ${n} agendamento(s)`}
              onClick={() => onSelect(key)}
              className={cx(
                "flex aspect-square flex-col items-center justify-center rounded-lg text-sm transition",
                isSel ? "bg-brand-600 text-white" : "hover:bg-brand-50",
                out && !isSel && "text-slate-300",
                key === today && !isSel && "ring-2 ring-brand-400",
              )}
            >
              <span className="leading-none">{d.getDate()}</span>
              {n > 0 && (
                <span className={cx("mt-1 rounded-full px-1.5 text-[10px] font-semibold leading-4", isSel ? "bg-white text-brand-700" : "bg-brand-100 text-brand-800")}>{n}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
