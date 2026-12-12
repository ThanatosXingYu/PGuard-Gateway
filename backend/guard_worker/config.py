from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field


ROOT = Path(__file__).resolve().parents[2]


class ServiceSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base_url: str = "http://127.0.0.1:8010"


class RuntimeSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    venv: Path = Path("temp/guard-venv")
    device: Literal["auto", "cpu", "cuda"] = "auto"
    dtype: Literal["auto", "bfloat16", "float16", "float32"] = "auto"
    score_window_chars: int = Field(64, ge=8, le=4096)
    max_sessions: int = Field(64, ge=1, le=1024)
    session_ttl_seconds: int = Field(900, ge=30, le=86400)


class WorkerConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    version: Literal[1] = 1
    manifest: Path
    runtime: RuntimeSettings = Field(default_factory=RuntimeSettings)


def _resolve(path: Path) -> Path:
    return path if path.is_absolute() else ROOT / path


def load_worker_config(path: Path | None = None) -> tuple[WorkerConfig, Path]:
    configured = path or Path(os.getenv("PGUARD_GUARD_CONFIG", "configs/guard.yaml"))
    configured = _resolve(configured)
    raw = yaml.safe_load(configured.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("guard config must be a mapping")
    config = WorkerConfig.model_validate(raw)
    if device := os.getenv("PGUARD_GUARD_DEVICE", "").strip():
        if device not in {"auto", "cpu", "cuda"}:
            raise ValueError("PGUARD_GUARD_DEVICE must be auto, cpu or cuda")
        config.runtime.device = device
    if dtype := os.getenv("PGUARD_GUARD_DTYPE", "").strip():
        if dtype not in {"auto", "bfloat16", "float16", "float32"}:
            raise ValueError("PGUARD_GUARD_DTYPE must be auto, bfloat16, float16 or float32")
        config.runtime.dtype = dtype
    manifest_path = _resolve(config.manifest)
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    model_dir = Path(os.getenv("PGUARD_GUARD_MODEL_DIR", "").strip() or str(manifest["model"]["destination"]))
    return config, _resolve(model_dir)
