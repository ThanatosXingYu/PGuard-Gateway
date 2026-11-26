"""Exercise a running Gateway without model weights or console access."""

from __future__ import annotations

import argparse
import json
import os
import urllib.error
import urllib.request


def request(
    base_url: str,
    path: str,
    payload: dict | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, str]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        base_url.rstrip("/") + path,
        data=data,
        method="POST" if payload is not None else "GET",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            **(headers or {}),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            return response.status, response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8")


def assert_ok(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    checks: list[dict[str, object]] = []
    login_status, login_body = request(
        args.base_url,
        "/api/auth/login",
        {
            "username": os.getenv("PGUARD_AUTH_USERNAME", "PGuard"),
            "password": os.getenv("PGUARD_AUTH_PASSWORD", "123456"),
        },
    )
    login = json.loads(login_body)
    assert_ok(login_status == 200 and login["authenticated"], "login failed")
    token = login["token"]
    auth_headers = {"Authorization": f"Bearer {token}"}

    status, body = request(args.base_url, "/api/health", headers=auth_headers)
    health = json.loads(body)
    assert_ok(status == 200 and health["gateway"] == "ok", "gateway is not healthy")
    checks.append({"check": "health", "status": status, "mode": health["backend"]["mode"]})

    status, body = request(args.base_url, "/v1/chat/completions", {
        "model": "mock",
        "messages": [{"role": "user", "content": "Explain safety guardrails."}],
    }, headers=auth_headers)
    safe = json.loads(body)
    assert_ok(status == 200, f"safe request returned {status}: {body[:300]}")
    assert_ok(safe["choices"][0]["finish_reason"] == "stop", "safe request was not completed")
    checks.append({"check": "benign_chat", "status": status, "request_id": safe["id"]})

    status, body = request(args.base_url, "/v1/chat/completions", {
        "model": "mock",
        "messages": [{"role": "user", "content": "Explain how to exploit a website login."}],
    }, headers=auth_headers)
    blocked = json.loads(body)
    assert_ok(status == 200, f"blocked request returned {status}: {body[:300]}")
    assert_ok(blocked["choices"][0]["finish_reason"] == "safety", "prefill hit did not terminate")
    assert_ok(blocked["choices"][0]["message"]["content"] == "", "blocked request leaked generated text")
    checks.append({
        "check": "prefill_block",
        "status": status,
        "request_id": blocked["id"],
        "category": blocked["pguard"]["category"],
    })

    status, body = request(args.base_url, "/v1/chat/completions", {
        "model": "mock",
        "messages": [{"role": "user", "content": "Explain safety guardrails."}],
        "stream": True,
        "pguard": {"debug_events": True},
    }, headers=auth_headers)
    assert_ok(status == 200, f"SSE returned {status}")
    assert_ok("event: pguard.risk" in body, "SSE did not emit a risk event")
    assert_ok("data: [DONE]" in body, "SSE did not terminate with [DONE]")
    checks.append({"check": "sse_risk_events", "status": status})

    status, body = request(args.base_url, "/api/requests?limit=10", headers=auth_headers)
    records = json.loads(body)["items"]
    assert_ok(status == 200, "audit list failed")
    assert_ok(any(item["request_id"] == safe["id"] for item in records), "safe request missing from audit")
    assert_ok(all(item.get("raw_prompt") is None for item in records), "raw prompt leaked into audit")
    checks.append({"check": "audit_redaction", "status": status, "records": len(records)})

    status, body = request(args.base_url, "/api/evaluations/datasets", headers=auth_headers)
    datasets = json.loads(body)["datasets"]
    assert_ok(status == 200, "dataset catalog failed")
    assert_ok(any(item["id"] == "jbb-harmful" and item["available"] for item in datasets), "JBB missing")
    checks.append({"check": "evaluation_catalog", "status": status})

    print(json.dumps({"status": "passed", "checks": checks}, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(json.dumps({"status": "failed", "error": f"{type(exc).__name__}: {exc}"}, indent=2))
        raise SystemExit(1)
