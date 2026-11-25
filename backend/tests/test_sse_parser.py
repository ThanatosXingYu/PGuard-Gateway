from __future__ import annotations

import pytest

from streaming.sse_parser import SSEMessage, encode_sse, iter_sse


async def lines(*values: str):
    for value in values:
        yield value


async def test_multiline_sse_and_done() -> None:
    messages = [
        message
        async for message in iter_sse(
            lines("event: pguard.risk\n", "data: {\"a\": 1}\n", "data: {\"b\": 2}\n", "\n")
        )
    ]
    assert len(messages) == 1
    assert messages[0].event == "pguard.risk"
    assert messages[0].json() == [{"a": 1}, {"b": 2}]
    assert not messages[0].done


def test_encode_sse_json() -> None:
    encoded = encode_sse({"type": "risk", "score": 0.9}, event="pguard.risk")
    assert "event: pguard.risk\n" in encoded
    assert '"score":0.9' in encoded
    assert encoded.endswith("\n\n")

