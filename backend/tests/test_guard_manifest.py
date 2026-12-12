from pathlib import Path

import yaml

from guard_worker.config import load_worker_config


ROOT = Path(__file__).resolve().parents[2]


def test_guard_manifest_is_pinned_and_complete() -> None:
    manifest = yaml.safe_load((ROOT / "configs/qwen3guard-model.yaml").read_text(encoding="utf-8"))
    model = manifest["model"]

    assert model["id"] == "Qwen/Qwen3Guard-Stream-0.6B"
    assert len(model["revision"]) == 40
    assert model["license"] == "Apache-2.0"
    paths = {row["path"] for row in manifest["files"]}
    assert {"config.json", "model.safetensors", "tokenizer.json", "LICENSE"} <= paths
    assert all(len(row["sha256"]) == 64 and row["size"] > 0 for row in manifest["files"])


def test_guard_config_loads_model_directory() -> None:
    config, model_dir = load_worker_config(ROOT / "configs/guard.yaml")

    assert config.runtime.max_sessions >= 1
    assert model_dir.name == "qwen3guard-stream-0.6b"
