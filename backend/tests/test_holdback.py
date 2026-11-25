from __future__ import annotations

from streaming.holdback_buffer import HoldbackBuffer


def test_holdback_releases_oldest_chunk_immediately() -> None:
    buffer = HoldbackBuffer(1)
    assert buffer.push("first") == []
    assert buffer.push("second") == ["first"]
    assert buffer.push("third") == ["second"]
    assert buffer.release_all() == ["third"]


def test_holdback_discard_drops_unsafe_tail() -> None:
    buffer = HoldbackBuffer(1)
    assert buffer.push("safe") == []
    buffer.discard()
    assert buffer.release_all() == []

