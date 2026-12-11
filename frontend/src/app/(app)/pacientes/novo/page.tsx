"use client";

import { useRouter } from "next/navigation";
import { PatientForm } from "@/components/PatientForm";
import { Card, PageHeader, useToast } from "@/components/ui";

export default function NewPatientPage() {
  const router = useRouter();
  const toast = useToast();
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Novo paciente" subtitle="Antes de salvar verificamos se o CPF já está cadastrado nesta clínica." />
      <Card>
        <PatientForm
          onCancel={() => router.back()}
          onSaved={(p) => {
            toast("Paciente cadastrado");
            router.replace(`/pacientes/${p.id}`);
          }}
        />
      </Card>
    </div>
  );
}
