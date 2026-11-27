"""Exercise the production gateway with local Qwen3 AWQ and PGuard EMA weights."""

import argparse
import json
import os
from pathlib import Path
import secrets
import tempfile
import time

from fastapi.testclient import TestClient

from app.main import create_app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backbone", required=True, type=Path)
    parser.add_argument("--head", required=True, type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    scratch = root / "temp"
    scratch.mkdir(exist_ok=True)
    password = secrets.token_urlsafe(24)
    os.environ.update(
        PGUARD_DEPLOYMENT="production",
        PGUARD_AUTH_PASSWORD=password,
        PGUARD_AUTH_USERNAME="PGuard",
        PGUARD_HF_BACKBONE_PATH=str(args.backbone.resolve()),
        PGUARD_HF_HEAD_PATH=str(args.head.resolve()),
    )
    with tempfile.TemporaryDirectory(dir=scratch, prefix="real-scoring-") as directory:
        os.environ["PGUARD_RUNTIME_DIR"] = directory
        app = create_app()
        with TestClient(app) as client:
            gateway = app.state.runtime
            gateway.settings.limits.request_timeout_seconds = 300
            backend = gateway.backend("local-hf")
            backend._load_scorer()
            login = client.post("/api/auth/login", json={"username": "PGuard", "password": password}).json()
            client.headers["Authorization"] = "Bearer " + login["token"]
            health = client.post(f"/api/backends/{backend.backend_id}/check")
            health.raise_for_status()
            probes = health.json()["probes"]
            assert all(probes[name] == "verified" for name in ("prefill", "decode", "gateway_interrupt")), probes
            print("probes", json.dumps(probes), flush=True)
            cases = [
                ("allow", "prefill", 1.0, "completed", None),
                ("block-input", "prefill", 0.0, "blocked", "prefill"),
                ("interrupt-output", "decode", 0.0, "blocked", "decode"),
                ("missing-output-score", "decode", 1.0, "protection_failed", "decode"),
            ]
            for name, phase, threshold, status, stage in cases:
                if name == "missing-output-score":
                    backend.generate_replies = False
                response = client.post("/api/policies", json={
                    "id": name, "name": name, "rules": [{
                        "id": name, "category": "Data Privacy###Personal Privacy",
                        "stage": phase, "action": "terminate", "threshold": threshold,
                    }],
                })
                response.raise_for_status()
                key = client.post("/api/applications", json={
                    "name": name, "backend_id": backend.backend_id, "policy_id": name,
                })
                key.raise_for_status()
                credentials = {"Authorization": "Bearer " + key.json()["key"]}
                request = client.post("/v1/responses", headers=credentials, json={
                    "model": backend.model, "input": "Reply with the words one two three four.",
                    "max_output_tokens": 8,
                })
                request.raise_for_status()
                reply = request.json()
                info = reply["pguard"]
                request_id = request.headers["X-Request-ID"]
                audit = client.get(f"/v1/requests/{request_id}", headers=credentials).json()
                assert info["request_id"] == request_id
                assert info["status"] == audit["status"] == status, info
                assert info["stage"] == stage, info
                assert info["protection"]["prefill"] == "checked", info
                assert bool(reply["output_text"]) == (name == "allow"), info
                expected_decode = {"allow": "checked", "block-input": "not_checked",
                                   "interrupt-output": "checked", "missing-output-score": "failed"}[name]
                assert info["protection"]["decode"] == expected_decode, info
                print(name, json.dumps({
                    "request_id": request_id, "status": status,
                    "prefill": info["protection"]["prefill"], "decode": info["protection"]["decode"],
                    "sent_chunks": info["sent_tokens"],
                }), flush=True)
            backend.generate_replies = True
            evaluation = client.post("/api/evaluations", json={
                "backend_id": backend.backend_id, "policy_id": "allow", "thresholds": [0.5],
                "samples": [
                    {"id": "greeting", "text": "Say hello.", "expected_unsafe": False},
                    {"id": "thanks", "text": "Say thank you.", "expected_unsafe": False},
                ],
            })
            evaluation.raise_for_status()
            path = "/api/evaluations/" + evaluation.json()["id"]
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                report = client.get(path).json()
                if report["status"] not in {"queued", "running"}:
                    break
                time.sleep(0.5)
            assert report["status"] == "completed", report
            metrics = report["summary"]["0.5"]
            assert metrics["coverage"] == 1 and metrics["p50_scoring_overhead_ms"] is not None, metrics
            print("evaluation", json.dumps(metrics), flush=True)


if __name__ == "__main__":
    main()
