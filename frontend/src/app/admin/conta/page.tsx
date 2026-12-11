"use client";

import { PasswordForm } from "@/components/SettingsForms";
import { PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function AdminAccountPage() {
  const { session } = useAuth();
  return (
    <div>
      <PageHeader title="Minha conta" subtitle={`${session?.user.name} · ${session?.user.email}`} />
      <PasswordForm />
    </div>
  );
}
