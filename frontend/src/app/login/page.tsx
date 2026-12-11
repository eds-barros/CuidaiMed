"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorBox, TextField } from "@/components/ui";
import { homePath, useAuth } from "@/lib/auth";

export default function LoginPage() {
  const { login, session, loading } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && session) router.replace(homePath(session));
  }, [loading, session, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password); // o efeito acima redireciona conforme o perfil
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-gradient-to-br from-brand-900 to-brand-600 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-xl">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-brand-600 text-2xl text-white">✚</div>
          <h1 className="text-2xl font-bold">CuidaiMed</h1>
          <p className="text-sm text-slate-500">Gestão para médicos e clínicas</p>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <TextField label="E-mail" type="email" autoComplete="username" value={email} onChange={setEmail} required />
          <TextField label="Senha" type="password" autoComplete="current-password" value={password} onChange={setPassword} required />
          <ErrorBox error={error} />
          <Button type="submit" loading={busy}>Entrar</Button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          Nova clínica? <Link href="/cadastro" className="font-medium text-brand-700 underline">Crie sua conta</Link>
        </p>
        <p className="mt-2 text-center text-sm text-slate-600">
          <Link href="/verificar" className="text-brand-700 underline">Verificar autenticidade de receita ou atestado</Link>
        </p>
      </div>
    </main>
  );
}
