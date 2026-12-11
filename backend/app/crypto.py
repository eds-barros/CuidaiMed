"""Criptografia de campos clínicos em repouso (RN-02).

AES-256-GCM com nonce aleatório por valor. Formato: "v1:" + base64(nonce || ciphertext+tag).
A chave vem de DATA_ENCRYPTION_KEY (32 bytes em base64 urlsafe).
"""
from __future__ import annotations

import base64
import json
import os
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .config import settings

_PREFIX = "v1:"


def _key() -> bytes:
    raw = settings.data_encryption_key
    try:
        key = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
    except Exception as exc:  # pragma: no cover
        raise RuntimeError("DATA_ENCRYPTION_KEY inválida") from exc
    if len(key) != 32:
        raise RuntimeError("DATA_ENCRYPTION_KEY deve decodificar para 32 bytes")
    return key


def encrypt_str(value: str | None) -> str | None:
    if value is None:
        return None
    nonce = os.urandom(12)
    ct = AESGCM(_key()).encrypt(nonce, value.encode("utf-8"), None)
    return _PREFIX + base64.b64encode(nonce + ct).decode()


def decrypt_str(value: str | None) -> str | None:
    if value is None:
        return None
    if not value.startswith(_PREFIX):
        raise ValueError("valor não criptografado no formato esperado")
    blob = base64.b64decode(value[len(_PREFIX):])
    return AESGCM(_key()).decrypt(blob[:12], blob[12:], None).decode("utf-8")


def encrypt_json(data: Any) -> str:
    return encrypt_str(json.dumps(data, ensure_ascii=False, default=str))  # type: ignore[return-value]


def decrypt_json(value: str | None) -> Any:
    if value is None:
        return None
    return json.loads(decrypt_str(value))  # type: ignore[arg-type]
