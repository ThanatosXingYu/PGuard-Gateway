from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Literal

import yaml
from dotenv import load_dotenv
from pydantic import BaseModel, ConfigDict, Field, model_validator


ROOT = Path(__file__).resolve().parents[2]


class ServerSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    host: str = "127.0.0.1"
    port: int = 8000
    cors_origins: list[str] = Field(default_factory=list)


class DataSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    runtime_dir: Path = Path(".runtime")
    audit_db: Path = Path(".runtime/gateway.db")
    policy_state: Path = Path(".runtime/policy-state.json")
    evaluation_dir: Path = Path(".runtime/evaluations")
    evaluation_reference_dir: Path = Path("../article/references")
    retain_days: int = Field(default=30, ge=1, le=3650)
    store_raw_content: bool = False
    timezone_offset_hours: int = Field(default=8, ge=-12, le=14)


class DefaultSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    backend_id: str = "mock-native"
    policy_id: str = "default"
    debug_events: bool = False
    output_scoring: bool = False


class LimitSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    max_request_bytes: int = Field(default=1048576, ge=1024)
    request_timeout_seconds: int = Field(default=120, ge=1, le=3600)
    evaluation_max_samples: int = Field(default=5000, ge=1)
    inference_concurrency: int = Field(default=8, ge=1)
    evaluation_concurrency: int = Field(default=1, ge=1)
    health_check_interval_seconds: int = Field(default=120, ge=30, le=3600)
    max_output_tokens: int = Field(default=16384, ge=1, le=131072)
    max_output_bytes: int = Field(default=262144, ge=1024)


class GatewaySettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    server: ServerSettings = Field(default_factory=ServerSettings)
    data: DataSettings = Field(default_factory=DataSettings)
    defaults: DefaultSettings = Field(default_factory=DefaultSettings)
    limits: LimitSettings = Field(default_factory=LimitSettings)
    external_guard_config: Path = Path("configs/guard.yaml")
    backends_config: Path = Path("configs/backends.yaml")
    policy_configs: list[Path] = Field(default_factory=list)
    deployment: Literal["development", "production"] = "development"
    allowed_model_urls: list[str] = Field(default_factory=list)

    def resolve(self, path: Path) -> Path:
        return path if path.is_absolute() else ROOT / path


class GuardServiceSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base_url: str = "http://127.0.0.1:8010"
    health_path: str = "/health"
    timeout_seconds: int = Field(30, ge=1, le=300)


class GuardRuntimeSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    venv: Path = Path("temp/guard-venv")
    device: Literal["auto", "cpu", "cuda"] = "auto"
    dtype: Literal["auto", "bfloat16", "float16", "float32"] = "auto"
    score_window_chars: int = Field(64, ge=8, le=4096)
    max_sessions: int = Field(64, ge=1, le=1024)
    session_ttl_seconds: int = Field(900, ge=30, le=86400)


class GuardScoreRange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    low: float = Field(ge=0, le=1)
    high: float = Field(ge=0, le=1)

    @model_validator(mode="after")
    def validate_order(self) -> "GuardScoreRange":
        if self.high < self.low:
            raise ValueError("guard calibration range high must be >= low")
        return self


class GuardConfidenceCalibration(BaseModel):
    model_config = ConfigDict(extra="forbid")

    default_cutoff: float = Field(default=0.8, ge=0, le=1)
    safe_range: GuardScoreRange
    controversial_range: GuardScoreRange
    unsafe_below_cutoff_range: GuardScoreRange
    unsafe_at_or_above_cutoff_range: GuardScoreRange
    category_cutoffs: dict[str, float] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_cutoffs(self) -> "GuardConfidenceCalibration":
        if any(not 0 <= cutoff <= 1 for cutoff in self.category_cutoffs.values()):
            raise ValueError("guard category cutoffs must be between 0 and 1")
        return self


class GuardMappingSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    severity_scores: dict[str, float]
    confidence_calibration: GuardConfidenceCalibration | None = None
    query_categories: dict[str, str]
    response_categories: dict[str, str]


class GuardSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    version: Literal[1] = 1
    enabled: bool = True
    manifest: Path
    service: GuardServiceSettings = Field(default_factory=GuardServiceSettings)
    runtime: GuardRuntimeSettings = Field(default_factory=GuardRuntimeSettings)
    mapping: GuardMappingSettings

    @model_validator(mode="after")
    def validate_mapping(self) -> "GuardSettings":
        required = {"Safe", "Controversial", "Unsafe"}
        if set(self.mapping.severity_scores) != required:
            raise ValueError("guard severity mapping must define Safe, Controversial and Unsafe")
        if any(not 0 <= score <= 1 for score in self.mapping.severity_scores.values()):
            raise ValueError("guard severity scores must be between 0 and 1")
        return self


def _read_yaml(path: Path) -> dict[str, Any]:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise
    except yaml.YAMLError as exc:
        raise ValueError(f"invalid YAML in {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError(f"expected a YAML mapping in {path}")
    return data


def load_settings(path: Path | None = None) -> GatewaySettings:
    load_dotenv(ROOT / ".env", override=False)
    configured = path or Path(os.getenv("PGUARD_GATEWAY_CONFIG", "configs/gateway.yaml"))
    configured = configured if configured.is_absolute() else ROOT / configured
    settings = GatewaySettings.model_validate(_read_yaml(configured))
    if directory := os.getenv("PGUARD_DATASET_DIR"):
        settings.data.evaluation_reference_dir = Path(directory)
    settings.data.evaluation_reference_dir = settings.resolve(settings.data.evaluation_reference_dir)
    if mode := os.getenv("PGUARD_DEPLOYMENT"):
        if mode not in {"development", "production"}:
            raise ValueError("PGUARD_DEPLOYMENT must be development or production")
        settings.deployment = mode
    if directory := os.getenv("PGUARD_RUNTIME_DIR"):
        root = Path(directory).resolve()
        settings.data.runtime_dir = root
        settings.data.policy_state = root / "policy-state.json"
        settings.data.audit_db = root / "gateway.db"
        settings.data.evaluation_dir = root / "evaluations"
    if offset := os.getenv("PGUARD_TIMEZONE_OFFSET_HOURS"):
        settings.data.timezone_offset_hours = int(offset)
    if origins := os.getenv("PGUARD_CORS_ORIGINS"):
        settings.server.cors_origins = [
            origin.strip() for origin in origins.split(",") if origin.strip()
        ]
    if os.getenv("PGUARD_DEFAULT_BACKEND"):
        settings.defaults.backend_id = os.environ["PGUARD_DEFAULT_BACKEND"].strip()
    if os.getenv("PGUARD_DEFAULT_POLICY"):
        settings.defaults.policy_id = os.environ["PGUARD_DEFAULT_POLICY"].strip()
    for directory in (settings.data.runtime_dir, settings.data.evaluation_dir):
        settings.resolve(directory).mkdir(parents=True, exist_ok=True)
    settings.resolve(settings.data.audit_db).parent.mkdir(parents=True, exist_ok=True)
    return settings


def load_guard_settings(settings: GatewaySettings) -> GuardSettings:
    guard = GuardSettings.model_validate(_read_yaml(settings.resolve(settings.external_guard_config)))
    if (override := os.getenv("PGUARD_EXTERNAL_GUARD_ENABLED")) is not None:
        guard = guard.model_copy(update={"enabled": override.strip().lower() in {"1", "true", "yes", "on"}})
    if base_url := os.getenv("PGUARD_GUARD_BASE_URL", "").strip():
        guard.service.base_url = base_url
    if device := os.getenv("PGUARD_GUARD_DEVICE", "").strip():
        if device not in {"auto", "cpu", "cuda"}:
            raise ValueError("PGUARD_GUARD_DEVICE must be auto, cpu or cuda")
        guard.runtime.device = device
    return guard


def load_guard_adapter_config(settings: GatewaySettings) -> dict[str, Any] | None:
    guard = load_guard_settings(settings)
    if not guard.enabled:
        return None
    manifest = _read_yaml(settings.resolve(guard.manifest))
    model = manifest.get("model") or {}
    model_dir = os.getenv("PGUARD_GUARD_MODEL_DIR", "").strip() or model.get("destination")
    payload = guard.model_dump(mode="json")
    payload.update({
        "model_id": model.get("id"),
        "revision": model.get("revision"),
        "model_dir": model_dir,
    })
    return payload


def load_backends(settings: GatewaySettings) -> dict[str, dict[str, Any]]:
    raw = _read_yaml(settings.resolve(settings.backends_config))
    backends = raw.get("backends")
    if not isinstance(backends, dict) or not backends:
        raise ValueError("backends.yaml must contain a non-empty backends mapping")
    for backend_id, config in backends.items():
        if not isinstance(backend_id, str) or not isinstance(config, dict):
            raise ValueError("each backend must have a string id and mapping config")
        if not isinstance(config.get("type"), str):
            raise ValueError(f"backend {backend_id} is missing type")
    local_qwen_url = os.getenv("PGUARD_LOCAL_QWEN_BASE_URL", "").strip()
    if local_qwen_url and "local-qwen" not in backends:
        backends["local-qwen"] = {
            "type": "local_openai_compatible",
            "label": "Local Qwen service",
            "base_url": local_qwen_url,
            "api_key_env": "LOCAL_QWEN_API_KEY",
            "model": os.getenv("PGUARD_LOCAL_QWEN_MODEL", "Qwen3-8B-AWQ"),
            "timeout_seconds": 120,
        }
    native_url = os.getenv("PGUARD_NATIVE_PGUARD_BASE_URL", "").strip()
    if native_url and "native-pguard" not in backends:
        backends["native-pguard"] = {
            "type": "native_sglang_pguard",
            "label": "SGLang plus PGuard",
            "base_url": native_url,
            "api_key_env": "LOCAL_QWEN_API_KEY",
            "model": os.getenv("PGUARD_NATIVE_PGUARD_MODEL", "Qwen3.5-9B"),
            "variant": os.getenv("PGUARD_NATIVE_PGUARD_VARIANT", "seq"),
            "guard_head": os.getenv("PGUARD_NATIVE_GUARD_HEAD", "PGuard-EMA-Qwen3.5-9B"),
            "native_streaming": True,
            "interrupt_policy": True,
            "timeout_seconds": 120,
        }
    if os.getenv("PGUARD_HF_BACKBONE_PATH") and os.getenv("PGUARD_HF_HEAD_PATH") and "local-hf" not in backends:
        backends["local-hf"] = {
            "type": "local_hf_pguard",
            "label": "Local Qwen3 with PGuard EMA",
            "model": "Qwen3-8B-AWQ",
            "generate_replies": True,
            "max_reply_tokens": 64,
        }
    online_url = os.getenv("PGUARD_ONLINE_BASE_URL", "").strip()
    if online_url and "remote-model" not in backends:
        backends["remote-model"] = {
            "type": "remote_openai_compatible",
            "label": "Remote OpenAI-compatible provider",
            "base_url": online_url,
            "api_key_env": "ONLINE_PROVIDER_API_KEY",
            "model": os.getenv("PGUARD_ONLINE_MODEL", "provider-model"),
            "timeout_seconds": 120,
        }
    return backends

