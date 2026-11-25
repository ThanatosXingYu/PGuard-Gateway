from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Protocol

from app.models import BackendHealth, GatewayEvent, ModelInfo, NormalizedGenerationRequest
from policy.schema import CompiledPolicy


class GuardBackend(Protocol):
    backend_id: str

    async def generate(
        self,
        request: NormalizedGenerationRequest,
        policy: CompiledPolicy,
    ) -> AsyncIterator[GatewayEvent]:
        ...

    async def health(self) -> BackendHealth:
        ...

    async def model_info(self) -> ModelInfo:
        ...

