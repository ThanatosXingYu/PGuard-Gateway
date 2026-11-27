from pydantic import BaseModel, ConfigDict, Field

from .errors import GatewayError
from .models import InputItem, PGuardOptions, NormalizedGenerationRequest
from .responses import policy_summary


class MessageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str = Field(min_length=1)
    messages: list[InputItem] = Field(min_length=1)
    system: str | list[dict] = ""
    max_tokens: int = Field(ge=1, le=131072)
    stream: bool = False
    temperature: float | None = Field(None, ge=0, le=1)
    pguard: PGuardOptions | None = None
    metadata: dict[str, str] = Field(default_factory=dict)

    def normalize(self, backend, policy, request_id):
        system = self.system
        for item in self.messages:
            if item.role not in {"user", "assistant"}:
                raise GatewayError("Invalid Messages role", 400, "invalid_role")
            if not isinstance(item.content, (str, list)) or isinstance(item.content, list) and any(
                not isinstance(b, dict) or b.get("type") != "text" or not isinstance(b.get("text"), str)
                for b in item.content
            ):
                raise GatewayError("Only text blocks are supported", 400, "unsupported_content")
        if isinstance(system, list):
            if any(b.get("type") != "text" or not isinstance(b.get("text"), str) for b in system):
                raise GatewayError("Only text system blocks are supported", 400, "unsupported_content")
            system = "\n".join(b["text"] for b in system)
        return NormalizedGenerationRequest(
            request_id=request_id, backend_id=backend, policy_id=policy, model=self.model,
            input_items=[InputItem(role=item.role, content=item.text()) for item in self.messages],
            instructions=system, stream=self.stream, temperature=self.temperature, metadata=self.metadata,
            max_output_tokens=self.max_tokens, protocol="anthropic", pguard=self.pguard or PGuardOptions(),
        )


def message_result(result):
    return {
        "id": "msg_" + result.request_id.removeprefix("req_"), "type": "message", "role": "assistant",
        "model": result.record.model, "content": [{"type": "text", "text": result.text}] if result.text else [],
        "stop_reason": "max_tokens" if result.record.status == "output_limit" else "end_turn", "stop_sequence": None,
        "usage": {"input_tokens": result.usage.prompt_tokens, "output_tokens": result.usage.completion_tokens},
        "pguard": policy_summary(result),
    }
