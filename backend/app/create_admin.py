"""Cria um administrador da plataforma (nível ADMIN do painel /admin).

Os demais membros da equipe (Suporte ou Administrador) são cadastrados no próprio painel, em Equipe.

Uso:
    python -m app.create_admin --email admin@empresa.com.br --name "Nome"
A senha é pedida no terminal (ou lida de CUIDAIMED_ADMIN_PASSWORD, para automação).
O primeiro administrador é sempre provisionado por aqui.
"""
from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import sys

from .db import db
from .security import hash_password, password_problems


async def main(email: str, name: str, password: str) -> int:
    problems = password_problems(password)
    if problems:
        print("Senha fraca: " + ", ".join(problems), file=sys.stderr)
        return 1
    await db.connect()
    try:
        email = email.lower()
        user = await db.user.find_unique(where={"email": email})
        if user:
            if await db.membership.count(where={"user_id": user.id}):
                print("Este e-mail já é usuário de clínica cliente. Use outro e-mail para o administrador.", file=sys.stderr)
                return 1
            await db.user.update(where={"id": user.id}, data={"platform_role": "ADMIN", "password_hash": hash_password(password), "active": True})
            print(f"Usuário {email} promovido a administrador da plataforma.")
        else:
            await db.user.create(data={"email": email, "name": name, "password_hash": hash_password(password), "platform_role": "ADMIN"})
            print(f"Administrador da plataforma {email} criado.")
        return 0
    finally:
        await db.disconnect()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", required=True)
    args = parser.parse_args()
    pw = os.getenv("CUIDAIMED_ADMIN_PASSWORD") or getpass.getpass("Senha: ")
    sys.exit(asyncio.run(main(args.email, args.name, pw)))
