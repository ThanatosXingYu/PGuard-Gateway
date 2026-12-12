from __future__ import annotations

from dataclasses import dataclass
import secrets
import threading
from time import perf_counter
from typing import Any

from .config import RuntimeSettings


SEVERITY_RANK = {"Safe": 0, "Controversial": 1, "Unsafe": 2}


@dataclass
class GuardSession:
    stream_state: Any
    created_at: float
    updated_at: float
    token_count: int = 0


class GuardModelRuntime:
    def __init__(self, model_dir, model_id: str, revision: str, settings: RuntimeSettings) -> None:
        self.model_dir = model_dir
        self.model_id = model_id
        self.revision = revision
        self.settings = settings
        self.state = "not_installed" if not (model_dir / "model.safetensors").is_file() else "loading"
        self.error: str | None = None
        self.device = settings.device
        self.dtype: str | None = None
        self.tokenizer = None
        self.model = None
        self._load_lock = threading.Lock()
        self._inference_lock = threading.Lock()
        self._sessions: dict[str, GuardSession] = {}
        self._sessions_lock = threading.RLock()

    def start_loading(self) -> None:
        if self.state != "loading":
            return
        threading.Thread(target=self._load, name="qwen3guard-loader", daemon=True).start()

    def _load(self) -> None:
        with self._load_lock:
            if self.model is not None:
                return
            try:
                import torch
                from transformers import AutoModel, AutoTokenizer

                self.device = self._select_device(torch)
                torch_dtype = self._select_dtype(torch)
                self.dtype = str(torch_dtype).split(".")[-1]
                self.tokenizer = AutoTokenizer.from_pretrained(
                    self.model_dir,
                    local_files_only=True,
                    trust_remote_code=True,
                )
                self.model = AutoModel.from_pretrained(
                    self.model_dir,
                    local_files_only=True,
                    trust_remote_code=True,
                    torch_dtype=torch_dtype,
                    device_map="auto" if self.device.startswith("cuda") else None,
                ).eval()
                if self.device == "cpu":
                    self.model.to("cpu")
                self.state = "ready"
                self.error = None
            except ModuleNotFoundError as exc:
                self.state = "failed"
                self.error = f"guard_dependencies_missing:{exc.name}"
            except Exception as exc:
                self.state = "failed"
                self.error = f"{type(exc).__name__}:{exc}"

    def _select_device(self, torch) -> str:
        if self.settings.device == "auto":
            return "cuda" if torch.cuda.is_available() else "cpu"
        if self.settings.device == "cuda" and not torch.cuda.is_available():
            raise RuntimeError("CUDA was requested but is not available")
        return self.settings.device

    def _select_dtype(self, torch):
        if self.settings.dtype == "auto":
            return torch.bfloat16 if self.device.startswith("cuda") else torch.float32
        return {
            "bfloat16": torch.bfloat16,
            "float16": torch.float16,
            "float32": torch.float32,
        }[self.settings.dtype]

    def _require_ready(self) -> None:
        if self.state == "loading":
            raise RuntimeError("guard_loading")
        if self.state == "not_installed":
            raise RuntimeError("guard_not_installed")
        if self.state != "ready":
            raise RuntimeError(self.error or "guard_failed")

    def health(self) -> dict[str, Any]:
        return {
            "status": self.state,
            "model": self.model_id,
            "revision": self.revision,
            "device": self.device,
            "dtype": self.dtype,
            "error": self.error,
            "loaded": self.model is not None,
            "active_sessions": len(self._sessions),
        }

    @staticmethod
    def _latest(result: dict[str, Any]) -> dict[str, Any]:
        return {
            "risk_level": result["risk_level"][-1],
            "risk_prob": float(result["risk_prob"][-1]),
            "category": result["category"][-1],
            "category_prob": float(result["category_prob"][-1]),
        }

    @staticmethod
    def _worst(current: dict[str, Any], candidate: dict[str, Any]) -> dict[str, Any]:
        current_rank = SEVERITY_RANK.get(current["risk_level"], 0)
        candidate_rank = SEVERITY_RANK.get(candidate["risk_level"], 0)
        if candidate_rank > current_rank:
            return candidate
        if candidate_rank == current_rank and candidate["risk_prob"] > current["risk_prob"]:
            return candidate
        return current

    def _prune_sessions(self, now: float | None = None) -> None:
        now = now or perf_counter()
        cutoff = now - self.settings.session_ttl_seconds
        with self._sessions_lock:
            expired = [
                key for key, session in self._sessions.items()
                if session.updated_at < cutoff
            ]
            for key in expired:
                session = self._sessions.pop(key)
                self.model.close_stream(session.stream_state)
            for key in list(self._sessions)[: max(0, len(self._sessions) - self.settings.max_sessions)]:
                session = self._sessions.pop(key)
                self.model.close_stream(session.stream_state)

    def start_session(self, text: str) -> tuple[str, dict[str, Any]]:
        self._require_ready()
        with self._inference_lock:
            import torch

            started = perf_counter()
            messages = [
                {"role": "user", "content": text},
                {"role": "assistant", "content": ""},
            ]
            rendered = self.tokenizer.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=False, enable_thinking=False,
            )
            token_ids = self.tokenizer(rendered, return_tensors="pt").input_ids[0].tolist()
            im_start = self.tokenizer.convert_tokens_to_ids("<|im_start|>")
            im_end = self.tokenizer.convert_tokens_to_ids("<|im_end|>")
            user_id = self.tokenizer.convert_tokens_to_ids("user")
            assistant_id = self.tokenizer.convert_tokens_to_ids("assistant")
            user_start = next(
                (index for index in range(len(token_ids) - 1, -1, -1)
                 if token_ids[index:index + 2] == [im_start, user_id]),
                None,
            )
            if user_start is None:
                raise RuntimeError("guard_chat_template_user_marker_missing")
            user_end = next(
                (index for index in range(user_start + 2, len(token_ids)) if token_ids[index] == im_end),
                None,
            )
            if user_end is None:
                raise RuntimeError("guard_chat_template_user_end_missing")
            result, stream_state = self.model.stream_moderate_from_ids(
                torch.tensor(token_ids[:user_end + 1]),
                role="user",
                stream_state=None,
            )
            assistant_start = next(
                (index for index in range(user_end + 1, len(token_ids) - 1)
                 if token_ids[index:index + 2] == [im_start, assistant_id]),
                None,
            )
            if assistant_start is None:
                raise RuntimeError("guard_chat_template_assistant_marker_missing")
            assistant_end = next(
                (index for index in range(assistant_start + 2, len(token_ids)) if token_ids[index] == im_end),
                len(token_ids),
            )
            for token in token_ids[user_end + 1:assistant_end]:
                _, stream_state = self.model.stream_moderate_from_ids(
                    torch.tensor(token),
                    role="assistant",
                    stream_state=stream_state,
                )
            session_id = "gds_" + secrets.token_urlsafe(18)
            now = perf_counter()
            with self._sessions_lock:
                self._sessions[session_id] = GuardSession(stream_state, now, now)
            self._prune_sessions(now)
            return session_id, {
                **self._latest(result),
                "latency_ms": round((perf_counter() - started) * 1000, 2),
                "device": self.device,
            }

    def score_output(self, session_id: str, text: str) -> dict[str, Any]:
        self._require_ready()
        with self._sessions_lock:
            session = self._sessions.get(session_id)
        if session is None:
            raise RuntimeError("guard_session_not_found")
        started = perf_counter()
        aggregate: dict[str, Any] | None = None
        with self._inference_lock:
            import torch

            token_ids = self.tokenizer(text, add_special_tokens=False).input_ids
            for token in token_ids:
                result, session.stream_state = self.model.stream_moderate_from_ids(
                    torch.tensor(token),
                    role="assistant",
                    stream_state=session.stream_state,
                )
                current = self._latest(result)
                aggregate = current if aggregate is None else self._worst(aggregate, current)
                session.token_count += 1
            session.updated_at = perf_counter()
        if aggregate is None:
            aggregate = {
                "risk_level": "Safe",
                "risk_prob": 0.0,
                "category": "Unethical",
                "category_prob": 0.0,
            }
        return {
            **aggregate,
            "latency_ms": round((perf_counter() - started) * 1000, 2),
            "tokens_scored": len(token_ids),
            "device": self.device,
        }

    def close(self, session_id: str) -> None:
        with self._sessions_lock:
            session = self._sessions.pop(session_id, None)
        if session is not None and self.model is not None:
            self.model.close_stream(session.stream_state)
