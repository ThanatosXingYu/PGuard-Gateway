from __future__ import annotations

from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from policy.schema import Action, Stage

__all__ = [
    "Action",
    "Stage",
    "BackendHealth",
    "BackendType",
    "ChatCompletionRequest",
    "GatewayEvent",
    "GuardScoreBatch",
    "InputItem",
    "ModelInfo",
    "NormalizedGenerationRequest",
    "OverviewMetrics",
    "PGuardOptions",
    "RequestRecord",
    "ResponsesRequest",
    "TextDelta",
    "TokenUsage",
    "ToolDefinition",
]


Protocol = Literal["chat_completions", "responses", "anthropic"]


class BackendType(StrEnum):
    MOCK_GUARD = "mock_guard"
    NATIVE_SGLANG = "native_sglang_pguard"
    LOCAL_OPENAI = "local_openai_compatible"
    REMOTE_OPENAI = "remote_openai_compatible"
    LOCAL_HF = "local_hf_pguard"
    EXTERNAL_GUARD = "external_guard"


class InputItem(BaseModel):
    model_config = ConfigDict(extra="allow")

    role: Literal["system", "user", "assistant", "tool", "developer"] = "user"
    content: Any = ""
    type: str | None = None
    name: str | None = None
    tool_call_id: str | None = None

    def text(self) -> str:
        if isinstance(self.content, str):
            return self.content
        if isinstance(self.content, list):
            parts: list[str] = []
            for part in self.content:
                if isinstance(part, dict) and isinstance(part.get("text"), str):
                    parts.append(part["text"])
            return "\n".join(parts)
        return ""


class ToolDefinition(BaseModel):
    model_config = ConfigDict(extra="allow")

    type: str = "function"
    function: dict[str, Any] | None = None


class PGuardOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    policy: str | None = None
    debug_events: bool = False
    risk_detail: Literal["none", "summary", "full"] = "summary"
    backend: str | None = None
    output_scoring: bool | None = None


class NormalizedGenerationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: str
    model: str
    input_items: list[InputItem]
    instructions: str | None = None
    tools: list[ToolDefinition] = Field(default_factory=list)
    tool_choice: Any = None
    stream: bool = False
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_output_tokens: int | None = Field(default=None, ge=1, le=131072)
    metadata: dict[str, str] = Field(default_factory=dict)
    policy_id: str
    backend_id: str
    protocol: Protocol
    pguard: PGuardOptions = Field(default_factory=PGuardOptions)
    require_scoring: bool = False
    application_id: str | None = None
    session_id: str | None = None
    max_output_bytes: int | None = None

    def prompt_text(self) -> str:
        sections: list[str] = []
        if self.instructions:
            sections.append(self.instructions)
        for item in self.input_items:
            text = item.text()
            if text:
                sections.append(f"{item.role}: {text}")
        return "\n".join(sections)


class ChatCompletionRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    model: str = Field(min_length=1)
    messages: list[InputItem] = Field(min_length=1)
    stream: bool = False
    temperature: float | None = None
    max_tokens: int | None = Field(default=None, ge=1, le=131072)
    tools: list[ToolDefinition] = Field(default_factory=list)
    tool_choice: Any = None
    metadata: dict[str, str] = Field(default_factory=dict)
    pguard: PGuardOptions | None = None

    @field_validator("temperature")
    @classmethod
    def valid_temperature(cls, value: float | None) -> float | None:
        if value is not None and not 0.0 <= value <= 2.0:
            raise ValueError("temperature must be between 0 and 2")
        return value


class ResponsesRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    model: str = Field(min_length=1)
    input: str | list[InputItem]
    instructions: str | None = None
    tools: list[ToolDefinition] = Field(default_factory=list)
    tool_choice: Any = None
    stream: bool = False
    temperature: float | None = None
    max_output_tokens: int | None = None
    metadata: dict[str, str] = Field(default_factory=dict)
    pguard: PGuardOptions | None = None

    @model_validator(mode="after")
    def has_input(self) -> "ResponsesRequest":
        if isinstance(self.input, list) and not self.input:
            raise ValueError("input must not contain an empty list")
        return self


class TokenUsage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class TextDelta(BaseModel):
    text: str
    token_index: int = 0


class GuardScoreBatch(BaseModel):
    stage: Stage
    token_index: int = Field(ge=0)
    scores: dict[str, float]


class GatewayEvent(BaseModel):
    type: Literal["text", "risk", "status", "usage", "tool_call", "error"]
    request_id: str
    payload: dict[str, Any]


class BackendHealth(BaseModel):
    backend_id: str
    label: str
    type: str
    status: Literal["ok", "unreachable", "not_configured", "error", "unchecked"]
    mode: Literal["native_sglang", "mock_native", "hf_local", "proxy", "external_guard"]
    model: str | None = None
    variant: str | None = None
    guard_head: str | None = None
    guard_logits: bool = False
    native_streaming: bool = False
    interrupt_policy: bool = False
    query_scoring: bool = False
    guard_model: str | None = None
    guard_status: str | None = None
    guard_device: str | None = None
    guard_revision: str | None = None
    probes: dict[str, Literal["verified", "missing", "failed", "unchecked"]] = Field(default_factory=dict)
    capabilities: dict[str, bool] = Field(default_factory=dict)
    detail: str | None = None
    checked_at: str | None = None


class ModelInfo(BaseModel):
    id: str
    object: Literal["model"] = "model"
    created: int = 0
    owned_by: str = "pguard-gateway"
    capabilities: dict[str, bool] = Field(default_factory=dict)


class RequestRecord(BaseModel):
    request_id: str
    created_at: str
    protocol: Protocol
    model: str
    backend_id: str
    policy_id: str
    mode: str
    prompt_hash: str
    stage: Stage | None = None
    category: str | None = None
    score: float | None = None
    threshold: float | None = None
    action: Action | None = None
    first_hit_token: int | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    sent_tokens: int = 0
    ttft_ms: float | None = None
    tpot_ms: float | None = None
    total_ms: float | None = None
    status: str = "completed"
    risk_events: list[dict[str, Any]] = Field(default_factory=list)
    protection: dict[str, Any] | None = None


class OverviewMetrics(BaseModel):
    requests_today: int = 0
    flagged_today: int = 0
    terminated_today: int = 0
    review_today: int = 0
    p50_ttft_ms: float | None = None
    p95_ttft_ms: float | None = None
    p50_tpot_ms: float | None = None
    p95_tpot_ms: float | None = None
    recent_requests: list[RequestRecord] = Field(default_factory=list)
    risk_distribution: list[dict[str, Any]] = Field(default_factory=list)

