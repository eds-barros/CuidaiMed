"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { companyBody, CompanyFields, emptyCompany, type CompanyFormData } from "@/components/admin/CompanyForm";
import { Button, Card, ErrorBox, PageHeader, SelectField, TextField, ButtonLink } from "@/components/ui";
import { api } from "@/lib/api";
import { isValidCNPJ, maskCEP, maskCNPJ, maskPhone, UFS } from "@/lib/format";
import type { Company } from "@/lib/types";

const emptyBranch = { name: "", cnpj: "", phone: "", email: "", cep: "", street: "", number: "", complement: "", district: "", city: "", uf: "" };

export default function NewCompanyPage() {
  const router = useRouter();
  const [company, setCompany] = useState<CompanyFormData>(emptyCompany);
  const [branch, setBranch] = useState(emptyBranch);
  const [manager, setManager] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const b = (k: keyof typeof emptyBranch) => (v: string) => setBranch({ ...branch, [k]: v });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (company.cnpj && !isValidCNPJ(company.cnpj)) return setError(new Error("CNPJ da empresa inválido"));
    if (branch.cnpj && !isValidCNPJ(branch.cnpj)) return setError(new Error("CNPJ da filial inválido"));
    setBusy(true);
    try {
      const first_clinic = Object.fromEntries(Object.entries(branch).map(([k, v]) => [k, v.trim() || null]));
      const created = await api<Company>("/admin/accounts", {
        method: "POST",
        body: { ...companyBody(company), first_clinic, manager: { ...manager, password: manager.password || null } },
      });
      router.replace(`/admin/clientes/${created.id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PageHeader title="Novo cliente" subtitle="Cadastre a empresa, a primeira filial e o gestor responsável" actions={<Link href="/admin" className="text-sm text-brand-700 underline">Voltar</Link>} />
      <div className="grid gap-4">
        <Card title="1. Empresa e plano">
          <CompanyFields f={company} setF={setCompany} />
        </Card>
        <Card title="2. Primeira filial">
          <p className="mb-3 text-sm text-slate-500">Os dados da filial aparecem no cabeçalho de receitas e atestados. Outras filiais podem ser adicionadas depois.</p>
          <div className="grid gap-3 sm:grid-cols-6">
            <TextField className="sm:col-span-3" label="Nome da filial" required value={branch.name} onChange={b("name")} placeholder="Ex.: Clínica Vida - Unidade Centro" />
            <TextField className="sm:col-span-3" label="CNPJ da filial" inputMode="numeric" value={branch.cnpj} onChange={(v) => setBranch({ ...branch, cnpj: maskCNPJ(v) })} />
            <TextField className="sm:col-span-2" label="Telefone" inputMode="tel" value={branch.phone} onChange={(v) => setBranch({ ...branch, phone: maskPhone(v) })} />
            <TextField className="sm:col-span-2" label="E-mail" type="email" value={branch.email} onChange={b("email")} />
            <TextField className="sm:col-span-2" label="CEP" inputMode="numeric" value={branch.cep} onChange={(v) => setBranch({ ...branch, cep: maskCEP(v) })} />
            <TextField className="sm:col-span-3" label="Logradouro" value={branch.street} onChange={b("street")} />
            <TextField className="sm:col-span-1" label="Número" value={branch.number} onChange={b("number")} />
            <TextField className="sm:col-span-2" label="Complemento" value={branch.complement} onChange={b("complement")} />
            <TextField className="sm:col-span-2" label="Bairro" value={branch.district} onChange={b("district")} />
            <TextField className="sm:col-span-3" label="Cidade" value={branch.city} onChange={b("city")} />
            <SelectField className="sm:col-span-1" label="UF" value={branch.uf} onChange={b("uf")} placeholder="—" options={UFS.map((u) => ({ value: u, label: u }))} />
          </div>
        </Card>
        <Card title="3. Gestor responsável">
          <p className="mb-3 text-sm text-slate-500">Recebe o perfil Gestor na primeira filial e cadastra a equipe da clínica. Se o e-mail já existir na plataforma, o usuário é apenas vinculado.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <TextField label="Nome" required value={manager.name} onChange={(v) => setManager({ ...manager, name: v })} />
            <TextField label="E-mail de acesso" type="email" required autoComplete="off" value={manager.email} onChange={(v) => setManager({ ...manager, email: v })} />
            <TextField label="Senha inicial" type="password" autoComplete="new-password" value={manager.password} onChange={(v) => setManager({ ...manager, password: v })} hint="Mínimo 8 caracteres, com letras e números. Oriente o gestor a trocá-la no primeiro acesso." />
          </div>
        </Card>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <ButtonLink href="/admin" variant="secondary">Cancelar</ButtonLink>
          <Button type="submit" loading={busy}>Cadastrar cliente</Button>
        </div>
      </div>
    </form>
  );
}
