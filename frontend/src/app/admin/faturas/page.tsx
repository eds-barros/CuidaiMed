"use client";

import { InvoicesTable } from "@/components/admin/InvoicesTable";
import { PageHeader } from "@/components/ui";

export default function AdminInvoicesPage() {
  return (
    <div>
      <PageHeader title="Faturas" subtitle="Cobrança dos planos de todas as empresas clientes. As faturas do próximo período são geradas automaticamente 10 dias antes do vencimento." />
      <InvoicesTable />
    </div>
  );
}
