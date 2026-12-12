from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator


class ModelOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timeout: int = Field(120, ge=1, le=3600)
    rps: int = Field(0, ge=0, le=10000)
    rpm: int = Field(0, ge=0, le=600000)
    context_k: int = Field(0, ge=0, le=4096)
    max_tokens: int = Field(0, ge=0, le=131072)
    cap_field: Literal["max_tokens", "max_completion_tokens"] = "max_tokens"
    streaming: bool = True
    thinking: Literal["auto", "enabled", "disabled", "adaptive"] = "auto"
    effort: Literal["auto", "low", "medium", "high", "xhigh", "max"] = "auto"
    priority: int = Field(0, ge=-1000, le=1000)
    pool_exclude: bool = False
    proxy: HttpUrl | None = None
    session_header: str = Field("", pattern=r"^(?:[Xx]-[A-Za-z0-9-]{1,60})?$")
    user_agent: str = Field("", pattern=r"^[ -~]{0,200}$")
    connect_retries: int | None = Field(None, ge=0, le=5)
    empty_retries: int | None = Field(None, ge=0, le=5)
    stream_retries: int | None = Field(None, ge=0, le=5)
    retry_ms: int | None = Field(None, ge=0, le=60000)
    connect_delay_ms: int | None = Field(None, ge=0, le=60000)
    empty_delay_ms: int | None = Field(None, ge=0, le=60000)
    stream_delay_ms: int | None = Field(None, ge=0, le=60000)
    input_cost_per_million: float | None = Field(None, ge=0, le=1_000_000)
    output_cost_per_million: float | None = Field(None, ge=0, le=1_000_000)

    @model_validator(mode="after")
    def validate_transport(self):
        if self.proxy and (self.proxy.username or self.proxy.password or self.proxy.query or self.proxy.fragment):
            raise ValueError("Use a proxy address without embedded credentials")
        if self.session_header.lower() in {"x-api-key", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"}:
            raise ValueError("Reserved session header")
        return self
