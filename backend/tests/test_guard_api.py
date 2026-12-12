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
        assert body["state"] in {"not_installed", "installed"}
        assert body["worker"]["status"] in {"unavailable", "not_installed"}


def test_guard_test_reports_unavailable_worker() -> None:
    with TestClient(create_app()) as client:
        login(client)
        response = client.post("/api/guard/test")
        assert response.status_code == 503
        assert response.json()["error"]["code"] in {"guard_unavailable", "guard_not_installed"}
