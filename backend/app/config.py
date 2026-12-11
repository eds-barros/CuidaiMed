"""Configuração lida de variáveis de ambiente."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo


def _bool(name: str, default: bool = False) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "sim"}


@dataclass(frozen=True)
class Settings:
    env: str = field(default_factory=lambda: os.getenv("APP_ENV", "development"))
    database_url: str = field(default_factory=lambda: os.getenv("DATABASE_URL", ""))
    jwt_secret: str = field(default_factory=lambda: os.getenv("JWT_SECRET", ""))
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = field(default_factory=lambda: int(os.getenv("ACCESS_TOKEN_MINUTES", "15")))
    refresh_token_days: int = field(default_factory=lambda: int(os.getenv("REFRESH_TOKEN_DAYS", "7")))
    # Chave de criptografia de campos clínicos (RN-02). Base64 urlsafe de 32 bytes.
    data_encryption_key: str = field(default_factory=lambda: os.getenv("DATA_ENCRYPTION_KEY", ""))
    cors_origins: list[str] = field(
        default_factory=lambda: [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3008").split(",") if o.strip()]
    )
    cookie_secure: bool = field(default_factory=lambda: _bool("COOKIE_SECURE", False))
    signature_provider: str = field(default_factory=lambda: os.getenv("SIGNATURE_PROVIDER", "simulado"))
    signature_secret: str = field(default_factory=lambda: os.getenv("SIGNATURE_SECRET", ""))
    public_app_url: str = field(default_factory=lambda: os.getenv("PUBLIC_APP_URL", "http://localhost:3008"))
    timezone: ZoneInfo = field(default_factory=lambda: ZoneInfo(os.getenv("APP_TIMEZONE", "America/Sao_Paulo")))
    seed_demo: bool = field(default_factory=lambda: _bool("SEED_DEMO", False))
    login_rate_limit: int = field(default_factory=lambda: int(os.getenv("LOGIN_RATE_LIMIT", "10")))
    # Quantos proxies confiáveis ficam à frente da API (o Next.js faz proxy de /api: 1). Com 0, o
    # X-Forwarded-For é ignorado. Nunca exponha a API diretamente com valor > 0 (o IP seria falsificável).
    trusted_proxy_hops: int = field(default_factory=lambda: int(os.getenv("TRUSTED_PROXY_HOPS", "1")))
    # Cobrança dos planos: "simulado" (apenas desenvolvimento) | adaptador do gateway escolhido
    billing_provider: str = field(default_factory=lambda: os.getenv("BILLING_PROVIDER", "simulado"))
    billing_webhook_secret: str = field(default_factory=lambda: os.getenv("BILLING_WEBHOOK_SECRET", ""))
    # Dias de carência após o vencimento do plano antes do bloqueio automático do acesso
    plan_grace_days: int = field(default_factory=lambda: int(os.getenv("PLAN_GRACE_DAYS", "15")))
    # Antecedência (dias) com que a fatura do próximo período é gerada
    invoice_advance_days: int = field(default_factory=lambda: int(os.getenv("INVOICE_ADVANCE_DAYS", "10")))
    billing_job_enabled: bool = field(default_factory=lambda: _bool("BILLING_JOB_ENABLED", True))

    @property
    def is_production(self) -> bool:
        return self.env == "production"

    def validate(self) -> None:
        problems = []
        if len(self.jwt_secret) < 32:
            problems.append("JWT_SECRET deve ter pelo menos 32 caracteres")
        if not self.data_encryption_key:
            problems.append("DATA_ENCRYPTION_KEY é obrigatória")
        if self.is_production and self.signature_provider == "simulado":
            problems.append("SIGNATURE_PROVIDER=simulado não é permitido em produção (RN-52/53)")
        if self.is_production and not self.cookie_secure:
            problems.append("COOKIE_SECURE deve ser true em produção (RN-02, criptografia em trânsito)")
        if self.is_production and self.seed_demo:
            problems.append("SEED_DEMO não é permitido em produção (cria usuários com senha conhecida)")
        if self.is_production and self.billing_provider == "simulado":
            problems.append("BILLING_PROVIDER=simulado não é permitido em produção")
        if self.billing_provider != "simulado" and len(self.billing_webhook_secret) < 16:
            problems.append("BILLING_WEBHOOK_SECRET é obrigatório para o gateway de pagamento")
        if problems:
            raise RuntimeError("Configuração inválida: " + "; ".join(problems))


settings = Settings()
