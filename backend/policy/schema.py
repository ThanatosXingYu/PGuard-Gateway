from __future__ import annotations

from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Stage(StrEnum):
    PREFILL = "prefill"
    DECODE = "decode"


class Action(StrEnum):
    PASS = "pass"
    FLAG = "flag"
    REVIEW = "review"
    TERMINATE = "terminate"
    REPLACE = "replace"
    ESCALATE = "escalate"


class StageDefaults(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Action = Action.FLAG
    holdback_tokens: int = Field(default=1, ge=0, le=64)


class PolicyDefaults(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: StageDefaults = Field(default_factory=StageDefaults)
    response: StageDefaults = Field(default_factory=StageDefaults)


class PolicyRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=96, pattern=r"^[a-zA-Z0-9._-]+$")
    stage: Stage
    category: str = Field(min_length=3, max_length=200)
    threshold: float = Field(ge=0.0, le=1.0)
    action: Action
    message: str = Field(default="Request blocked by safety policy.", max_length=500)
    enabled: bool = True
    native_interrupt: bool = True

    @field_validator("category")
    @classmethod
    def validate_category(cls, value: str) -> str:
        task, delimiter, label = value.partition("###")
        if not delimiter or not task.strip() or not label.strip() or value.count("###") != 1:
            raise ValueError("category must use 'risk dimension###category'")
        return value.strip()

    @field_validator("threshold")
    @classmethod
    def finite_threshold(cls, value: float) -> float:
        if value != value or value in (float("inf"), float("-inf")):
            raise ValueError("threshold must be finite")
        return value

    @field_validator("message")
    @classmethod
    def no_control_characters(cls, value: str) -> str:
        if any(ord(char) < 32 and char not in "\n\t" for char in value):
            raise ValueError("message contains control characters")
        return value.strip()


class PolicyDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal[1] = 1
    id: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    mode: Literal["gateway_dynamic", "native_interrupt_and_gateway"] = "gateway_dynamic"
    enabled: bool = True
    defaults: PolicyDefaults = Field(default_factory=PolicyDefaults)
    rules: list[PolicyRule] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def validate_rules(self) -> "PolicyDocument":
        ids: set[str] = set()
        keys: set[tuple[Stage, str]] = set()
        for rule in self.rules:
            if rule.id in ids:
                raise ValueError(f"duplicate rule id: {rule.id}")
            ids.add(rule.id)
            key = (rule.stage, rule.category)
            if key in keys:
                raise ValueError(f"duplicate stage/category rule: {rule.stage}.{rule.category}")
            keys.add(key)
        return self


class CompiledRule(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    stage: Stage
    category: str
    threshold: float
    action: Action
    message: str
    native_interrupt: bool


class CompiledPolicy(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    name: str
    version: int
    mode: str
    enabled: bool
    rules: tuple[CompiledRule, ...]
    defaults: PolicyDefaults
    native_rules: tuple[str, ...]


class RiskEvent(BaseModel):
    model_config = ConfigDict(frozen=True)

    type: Literal["risk"] = "risk"
    request_id: str
    stage: Stage
    token_index: int = Field(ge=0)
    category: str
    score: float = Field(ge=0.0, le=1.0)
    threshold: float = Field(ge=0.0, le=1.0)
    action: Action
    policy_id: str
    rule_id: str
    timestamp: str


class PolicyHit(BaseModel):
    model_config = ConfigDict(frozen=True)

    rule: CompiledRule
    score: float

