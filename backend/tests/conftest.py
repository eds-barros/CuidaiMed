import os
import subprocess

import pytest

# Testes de integração usam um banco separado.
if os.getenv("TEST_DATABASE_URL"):
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
os.environ.setdefault("JWT_SECRET", "x" * 48)
os.environ.setdefault("DATA_ENCRYPTION_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
os.environ.setdefault("SIGNATURE_PROVIDER", "simulado")
os.environ["LOGIN_RATE_LIMIT"] = "1000"

HAS_DB = bool(os.getenv("TEST_DATABASE_URL"))


@pytest.fixture(scope="session")
async def app_client():
    if not HAS_DB:
        pytest.skip("TEST_DATABASE_URL não definido — testes de integração ignorados")
    import httpx

    subprocess.run(["prisma", "migrate", "reset", "--force", "--skip-generate", "--skip-seed", "--schema", "prisma/schema.prisma"], check=True)
    from app.db import db
    from app.main import app
    from app.seed_defaults import seed_reference_data

    await db.connect()
    await seed_reference_data()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1") as client:
        yield client
    await db.disconnect()
