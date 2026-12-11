"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { AddressFields, emptyAddress, type AddressDraft } from "@/components/PatientForm";
import { PatientForm } from "@/components/PatientForm";
import { Badge, Button, ButtonLink, Card, Empty, ErrorBox, Loading, Modal, PageHeader, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ADDRESS_LABEL, ageLabel, dateBR, dateTimeBR, maskPhone, money, SEX_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Address, Appointment, Patient } from "@/lib/types";

export default function PatientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data: p, error, isLoading, mutate } = useApi<Patient>(`/patients/${id}`);
  const appts = useApi<Appointment[]>(can("agenda.read") ? `/patients/${id}/appointments` : null);
  const [editOpen, setEditOpen] = useState(false);
  const [addr, setAddr] = useState<AddressDraft | null>(null);
  const { run, busy } = useAction();

  if (isLoading) return <Loading />;
  if (error || !p) return <ErrorBox error={error ?? "Paciente não encontrado"} />;

  async function saveAddress() {
    if (!addr) return;
    const body = { ...addr, complement: addr.complement || null };
    await run(async () => {
      await api(addr.id ? `/patients/${id}/addresses/${addr.id}` : `/patients/${id}/addresses`, { method: addr.id ? "PUT" : "POST", body });
      setAddr(null);
      mutate();
    }, "Endereço salvo");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={p.name}
        subtitle={<>{ageLabel(p.age)} · nascido(a) em {dateBR(p.birth_date)} · CPF {p.cpf} {!p.active && <Badge>Inativo</Badge>}</>}
        actions={
          <>
            {can("clinical.read") && <ButtonLink href={`/prontuario/${p.id}`}>Prontuário</ButtonLink>}
            {can("patient.write") && <Button variant="secondary" onClick={() => setEditOpen(true)}>Editar</Button>}
            {can("patient.write") && (
              <Button
                variant={p.active ? "danger" : "success"}
                loading={busy}
                onClick={() => run(async () => { await api(`/patients/${p.id}/active`, { method: "PATCH", body: { active: !p.active } }); mutate(); }, p.active ? "Paciente inativado" : "Paciente reativado")}
              >
                {p.active ? "Inativar" : "Reativar"}
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Dados">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-500">Idade</dt><dd className="font-medium">{ageLabel(p.age)}</dd>
            <dt className="text-slate-500">Sexo</dt><dd>{SEX_LABEL[p.sex]}</dd>
            <dt className="text-slate-500">Telefone</dt><dd>{maskPhone(p.phone)}</dd>
            <dt className="text-slate-500">E-mail</dt><dd className="break-all">{p.email || "—"}</dd>
            <dt className="text-slate-500">Convênio</dt><dd>{p.health_plan ? `${p.health_plan.name}${p.health_plan_card ? ` · ${p.health_plan_card}` : ""}` : "Particular"}</dd>
            <dt className="text-slate-500">Atendimentos</dt><dd>{p.stats?.appointments ?? 0} ({p.stats?.no_shows ?? 0} faltas)</dd>
          </dl>
          {p.notes && <p className="mt-3 rounded bg-slate-50 p-2 text-sm text-slate-600">{p.notes}</p>}
        </Card>

        <Card title="Endereços" className="lg:col-span-2" actions={can("patient.write") && <Button size="sm" onClick={() => setAddr(emptyAddress())}>+ Endereço</Button>}>
          {!p.addresses?.length ? <Empty title="Nenhum endereço cadastrado" /> : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {p.addresses.map((a: Address) => (
                <li key={a.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="mb-1 flex items-center gap-2">
                    <Badge tone="blue">{ADDRESS_LABEL[a.type]}</Badge>
                    {a.is_primary && <Badge tone="green">Principal</Badge>}
                  </div>
                  <p>{a.street}, {a.number}{a.complement ? ` - ${a.complement}` : ""}</p>
                  <p>{a.district} · {a.city}/{a.uf} · CEP {a.cep}</p>
                  {can("patient.write") && (
                    <div className="mt-2 flex gap-3 text-xs">
                      <button className="text-brand-700 underline" onClick={() => setAddr({ ...a, complement: a.complement ?? "" })}>Editar</button>
                      <button className="text-red-600 underline" onClick={() => run(async () => { await api(`/patients/${p.id}/addresses/${a.id}`, { method: "DELETE" }); mutate(); }, "Endereço removido")}>Remover</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {appts.data && (
        <Card title="Histórico de agendamentos">
          {appts.data.length === 0 ? <Empty title="Nenhum agendamento" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Data</th><th className="pr-3">Tipo</th><th className="pr-3">Médico</th><th className="pr-3">Status</th><th className="pr-3">Valor</th></tr></thead>
                <tbody>
                  {appts.data.map((a) => (
                    <tr key={a.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 whitespace-nowrap">{dateTimeBR(a.start_at)}</td>
                      <td className="pr-3">{a.type === "PROCEDIMENTO" ? a.procedure?.name : "Consulta"}</td>
                      <td className="pr-3">{a.doctor?.name ?? "—"}</td>
                      <td className="pr-3"><Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>{a.cancel_reason && <span className="ml-1 text-xs text-slate-500">({a.cancel_reason})</span>}</td>
                      <td className="pr-3">{money(a.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Editar paciente" wide>
        {editOpen && <PatientForm initial={p} onCancel={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); mutate(); }} />}
      </Modal>
      <Modal
        open={!!addr}
        onClose={() => setAddr(null)}
        title={addr?.id ? "Editar endereço" : "Novo endereço"}
        wide
        footer={<><Button variant="secondary" onClick={() => setAddr(null)}>Cancelar</Button><Button loading={busy} onClick={saveAddress}>Salvar</Button></>}
      >
        {addr && <AddressFields value={addr} onChange={setAddr} />}
      </Modal>
    </div>
  );
}
