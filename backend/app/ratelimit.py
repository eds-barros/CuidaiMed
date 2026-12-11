"""Limitador de tentativas em memória (janela deslizante), com teto de memória.

Adequado para uma instância da API. Com várias réplicas, troque por um armazenamento compartilhado
(ex.: Redis) mantendo esta interface.
"""
from __future__ import annotations

import time
from collections import OrderedDict, deque

MAX_KEYS = 50_000  # evita crescimento ilimitado de memória com chaves únicas


class RateLimiter:
    def __init__(self, limit: int, window_seconds: int):
        self.limit = limit
        self.window = window_seconds
        self._hits: "OrderedDict[str, deque[float]]" = OrderedDict()

    def _queue(self, key: str) -> deque:
        q = self._hits.get(key)
        if q is None:
            q = deque()
            self._hits[key] = q
            while len(self._hits) > MAX_KEYS:
                self._hits.popitem(last=False)
        else:
            self._hits.move_to_end(key)
        now = time.monotonic()
        while q and now - q[0] > self.window:
            q.popleft()
        return q

    def blocked(self, key: str) -> bool:
        """Só consulta (não conta tentativa)."""
        return len(self._queue(key)) >= self.limit

    def hit(self, key: str) -> bool:
        """Conta uma tentativa; devolve True se o limite já tinha sido atingido."""
        q = self._queue(key)
        if len(q) >= self.limit:
            return True
        q.append(time.monotonic())
        return False

    def reset(self, key: str) -> None:
        self._hits.pop(key, None)
