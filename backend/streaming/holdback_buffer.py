from __future__ import annotations

from collections import deque


class HoldbackBuffer:
    """Keeps a bounded number of text chunks so a risk event can stop leakage."""

    def __init__(self, tokens: int = 1) -> None:
        if tokens < 0:
            raise ValueError("holdback tokens must be non-negative")
        self.limit = tokens
        self._buffer: deque[str] = deque()

    def push(self, text: str) -> list[str]:
        if self.limit == 0:
            return [text]
        self._buffer.append(text)
        if len(self._buffer) > self.limit:
            return [self._buffer.popleft()]
        return []

    def release_all(self) -> list[str]:
        values = list(self._buffer)
        self._buffer.clear()
        return values

    @property
    def count(self) -> int:
        return len(self._buffer)

    def discard(self) -> None:
        self._buffer.clear()

