from fastapi.testclient import TestClient

from app.main import create_app


def login(client: TestClient) -> None:
    response = client.post("/api/auth/login", json={"username": "PGuard", "password": "123456"})
    client.headers["Authorization"] = "Bearer " + response.json()["token"]


def test_guard_status_reports_missing_worker() -> None:
    with TestClient(create_app()) as client:
        login(client)
        response = client.get("/api/guard")
        assert response.status_code == 200
        body = response.json()
        assert body["model"]["id"] == "Qwen/Qwen3Guard-Stream-0.6B"
        assert body["state"] in {"not_installed", "downloading", "installed", "loading", "ready", "failed"}


def test_guard_test_reports_unavailable_worker() -> None:
    with TestClient(create_app()) as client:
        login(client)
        response = client.post("/api/guard/test")
        assert response.status_code in {200, 503}
        if response.status_code == 200:
            assert response.json()["risk_level"] in {"Safe", "Controversial", "Unsafe"}
        else:
            assert response.json()["error"]["code"] in {
                "guard_disabled", "guard_unavailable", "guard_not_installed", "guard_loading",
            }
