from pathlib import Path

import yaml
from fastapi.testclient import TestClient

from guard_worker.config import load_worker_config
from guard_worker.main import create_app


ROOT = Path(__file__).resolve().parents[2]


def test_worker_reports_missing_model_without_loading(tmp_path) -> None:
    manifest = yaml.safe_load((ROOT / "configs/qwen3guard-model.yaml").read_text(encoding="utf-8"))
    manifest["model"]["destination"] = str(tmp_path / "missing-model")
    manifest_path = tmp_path / "manifest.yaml"
    manifest_path.write_text(yaml.safe_dump(manifest), encoding="utf-8")
    config = yaml.safe_load((ROOT / "configs/guard.yaml").read_text(encoding="utf-8"))
    config["manifest"] = str(manifest_path)
    config_path = tmp_path / "guard.yaml"
    config_path.write_text(yaml.safe_dump(config), encoding="utf-8")

    with TestClient(create_app(config_path)) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["status"] == "not_installed"
        start = client.post("/v1/guard/sessions", json={"input": "Hello"})
        assert start.status_code == 503
        assert "guard_not_installed" in start.json()["detail"]


def test_worker_runtime_device_can_be_overridden(tmp_path, monkeypatch) -> None:
    manifest = yaml.safe_load((ROOT / "configs/qwen3guard-model.yaml").read_text(encoding="utf-8"))
    manifest["model"]["destination"] = str(tmp_path / "model")
    manifest_path = tmp_path / "manifest.yaml"
    manifest_path.write_text(yaml.safe_dump(manifest), encoding="utf-8")
    config = yaml.safe_load((ROOT / "configs/guard.yaml").read_text(encoding="utf-8"))
    config["manifest"] = str(manifest_path)
    config_path = tmp_path / "guard.yaml"
    config_path.write_text(yaml.safe_dump(config), encoding="utf-8")
    monkeypatch.setenv("PGUARD_GUARD_DEVICE", "cpu")
    monkeypatch.setenv("PGUARD_GUARD_DTYPE", "float32")

    loaded, _ = load_worker_config(config_path)

    assert loaded.runtime.device == "cpu"
    assert loaded.runtime.dtype == "float32"
