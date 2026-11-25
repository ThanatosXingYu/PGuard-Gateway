from __future__ import annotations

from collections.abc import AsyncIterable
from dataclasses import dataclass
import json
from typing import Any


@dataclass(frozen=True)
class SSEMessage:
    event: str | None
    data: str
    id: str | None = None

    def json(self) -> Any:
        values: list[Any] = []
        for line in self.data.splitlines():
            if not line.strip():
                continue
            try:
                values.append(json.loads(line))
            except json.JSONDecodeError as exc:
                raise ValueError(f"invalid SSE JSON: {line[:200]!r}") from exc
        if len(values) == 1:
            return values[0]
        return values

    @property
    def done(self) -> bool:
        return self.data.strip() == "[DONE]"


async def iter_sse(lines: AsyncIterable[str]) -> AsyncIterable[SSEMessage]:
    event: str | None = None
    event_id: str | None = None
    data: list[str] = []
    async for raw_line in lines:
        line = raw_line.rstrip("\r\n")
        if not line:
            if data:
                yield SSEMessage(event=event, data="\n".join(data), id=event_id)
            event = None
            event_id = None
            data = []
            continue
        if line.startswith(":"):
            continue
        field, separator, value = line.partition(":")
        if separator and value.startswith(" "):
            value = value[1:]
        if field == "event":
            event = value
        elif field == "id":
            event_id = value
        elif field == "data":
            data.append(value)
    if data:
        yield SSEMessage(event=event, data="\n".join(data), id=event_id)


def encode_sse(data: Any, event: str | None = None, event_id: str | None = None) -> str:
    lines: list[str] = []
    if event:
        lines.append(f"event: {event}")
    if event_id:
        lines.append(f"id: {event_id}")
    payload = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    lines.extend(f"data: {line}" for line in payload.splitlines() or [""])
    return "\n".join(lines) + "\n\n"

