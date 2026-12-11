"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorBox, TextField } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [f, setF] = useState({ account_name: "", clinic_name: "", name: "", email: "", password: "" });
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.password !== confirm) return setError(new Error("As senhas não conferem"));
    setBusy(true);
    setError(null);
    try {
      await register(f);
      router.replace("/dashboard");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-gradient-to-br from-brand-900 to-brand-600 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-8 shadow-xl">
        <h1 className="mb-1 text-2xl font-bold">Criar conta</h1>
        <p className="mb-6 text-sm text-slate-500">Você será o gestor da clínica. Depois cadastre médicos e secretárias.</p>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <TextField label="Nome da conta (empresa/grupo)" value={f.account_name} onChange={set("account_name")} required className="sm:col-span-2" />
          <TextField label="Nome da clínica" value={f.clinic_name} onChange={set("clinic_name")} required className="sm:col-span-2" />
          <TextField label="Seu nome" value={f.name} onChange={set("name")} required className="sm:col-span-2" />
          <TextField label="E-mail" type="email" value={f.email} onChange={set("email")} required className="sm:col-span-2" autoComplete="username" />
          <TextField label="Senha" type="password" value={f.password} onChange={set("password")} required hint="Mínimo 8 caracteres, com letras e números" autoComplete="new-password" />
          <TextField label="Confirmar senha" type="password" value={confirm} onChange={setConfirm} required autoComplete="new-password" />
          <div className="sm:col-span-2"><ErrorBox error={error} /></div>
          <Button type="submit" loading={busy} className="sm:col-span-2">Criar conta</Button>
        </form>
        <p className="mt-6 text-center text-sm">Já tem conta? <Link href="/login" className="text-brand-700 underline">Entrar</Link></p>
      </div>
    </main>
  );
}
