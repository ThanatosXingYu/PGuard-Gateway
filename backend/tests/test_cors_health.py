from __future__ import annotations

from pathlib import Path

import yaml
from fastapi.testclient import TestClient

from app.main import create_app


ROOT = Path(__file__).resolve().parents[2]


def test_cors_origins_come_from_config_and_health_is_public(tmp_path, monkeypatch) -> None:
    monkeypatch.delenv("PGUARD_DEPLOYMENT", raising=False)
    monkeypatch.delenv("PGUARD_AUTH_PASSWORD", raising=False)
    config = yaml.safe_load((ROOT / "configs/gateway.yaml").read_text(encoding="utf-8"))
    config["server"]["cors_origins"] = ["https://console.example"]
    path = tmp_path / "gateway.yaml"
    path.write_text(yaml.safe_dump(config), encoding="utf-8")

    with TestClient(create_app(path)) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"
        assert "setup_required" in health.json()

        allowed = client.options(
            "/health",
            headers={
                "Origin": "https://console.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert allowed.headers["access-control-allow-origin"] == "https://console.example"

        denied = client.options(
            "/health",
            headers={
                "Origin": "https://unapproved.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert "access-control-allow-origin" not in denied.headers
