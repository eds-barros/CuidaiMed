"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, ErrorBox, Loading, TextField } from "@/components/ui";
import { homePath, useAuth } from "@/lib/auth";

/** Troca obrigatória da senha provisória (definida por um gestor ou pela equipe da plataforma). */
export default function ForcedPasswordPage() {
  const { loading, session, changePassword, logout } = useAuth();
  const router = useRouter();
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!loading && !session) router.replace("/login");
    else if (session && !session.user.must_change_password) router.replace(homePath(session));
  }, [loading, session, router]);
  if (loading || !session?.user.must_change_password) return <Loading />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (f.next !== f.confirm) return setError(new Error("As senhas não conferem"));
    setBusy(true);
    try {
      await changePassword(f.current, f.next); // a sessão nova tira a pendência e o efeito redireciona
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-gradient-to-br from-brand-900 to-brand-600 p-4">
      <form onSubmit={submit} className="flex w-full max-w-md flex-col gap-4 rounded-2xl bg-white p-8 shadow-xl">
        <div>
          <h1 className="text-xl font-bold">Crie sua senha</h1>
          <p className="text-sm text-slate-600">Olá, {session.user.name}. Você entrou com uma senha provisória. Para continuar, defina uma senha pessoal.</p>
        </div>
        <TextField label="Senha provisória" type="password" autoComplete="current-password" required value={f.current} onChange={(v) => setF({ ...f, current: v })} />
        <TextField label="Nova senha" type="password" autoComplete="new-password" required value={f.next} onChange={(v) => setF({ ...f, next: v })} hint="Mínimo 8 caracteres, com letras e números" />
        <TextField label="Confirmar nova senha" type="password" autoComplete="new-password" required value={f.confirm} onChange={(v) => setF({ ...f, confirm: v })} />
        <ErrorBox error={error} />
        <Button type="submit" loading={busy}>Salvar e continuar</Button>
        <button type="button" onClick={logout} className="text-sm text-slate-600 underline">Sair</button>
      </form>
    </main>
  );
}
