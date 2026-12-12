from __future__ import annotations

import json

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import AuthManager
from app.main import create_app


@pytest.fixture
async def client():
    local_app = create_app()
    async with local_app.router.lifespan_context(local_app):
        async with AsyncClient(transport=ASGITransport(app=local_app), base_url="http://test") as value:
            yield value


async def test_protected_routes_require_login(client) -> None:
    response = await client.get("/v1/models")
    assert response.status_code == 401
    assert response.json()["detail"] == "Authentication required"


async def test_default_account_login_and_logout(client) -> None:
    rejected = await client.post(
        "/api/auth/login",
        json={"username": "Other", "password": "123456"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["authenticated"] is False

    login = await client.post(
        "/api/auth/login",
        json={"username": "PGuard", "password": "123456"},
    )
    assert login.status_code == 200
    payload = login.json()
    assert payload["authenticated"] is True
    assert payload["user"] == "PGuard"

    headers = {"Authorization": f"Bearer {payload['token']}"}
    models = await client.get("/v1/models", headers=headers)
    assert models.status_code == 200

    logout = await client.post("/api/auth/logout", headers=headers)
    assert logout.status_code == 200
    revoked = await client.get("/v1/models", headers=headers)
    assert revoked.status_code == 401


async def test_static_api_key_is_inference_only(client, monkeypatch) -> None:
    monkeypatch.setenv("PGUARD_API_KEY", "sdk-test-key")
    headers = {"Authorization": "Bearer sdk-test-key"}
    models = await client.get("/v1/models", headers=headers)
    assert models.status_code == 200
    admin = await client.get("/api/backends", headers=headers)
    assert admin.status_code == 401


def test_console_session_survives_auth_manager_restart(tmp_path) -> None:
    path = tmp_path / "auth-sessions.json"
    first = AuthManager(session_path=path)
    login = first.login("PGuard", "123456")
    assert login is not None
    token, _ = login
    assert token not in path.read_text(encoding="utf-8")

    second = AuthManager(session_path=path)
    assert second.verify(token) is not None

    second.logout(token)
    third = AuthManager(session_path=path)
    assert third.verify(token) is None


def test_console_sessions_are_invalidated_when_credentials_change(tmp_path, monkeypatch) -> None:
    path = tmp_path / "auth-sessions.json"
    first = AuthManager(session_path=path)
    login = first.login("PGuard", "123456")
    assert login is not None

    monkeypatch.setenv("PGUARD_AUTH_PASSWORD", "new-password")
    changed = AuthManager(session_path=path)
    assert changed.verify(login[0]) is None
    state = json.loads(path.read_text(encoding="utf-8"))
    assert state["credential_digest"]
    assert state["sessions"] == {}


def test_first_run_password_is_hashed_and_persisted(tmp_path, monkeypatch) -> None:
    monkeypatch.delenv("PGUARD_AUTH_PASSWORD", raising=False)
    path = tmp_path / "auth-sessions.json"
    manager = AuthManager(production=True, session_path=path)
    assert manager.setup_required
    assert manager.login("PGuard", "12345678") is None

    token, _ = manager.setup_password("simple123", "simple123")
    assert token
    assert manager.verify(token) is not None
    state = json.loads(path.read_text(encoding="utf-8"))
    assert state["password"]["algorithm"] == "pbkdf2_sha256"
    assert "simple123" not in path.read_text(encoding="utf-8")

    restarted = AuthManager(production=True, session_path=path)
    assert not restarted.setup_required
    assert restarted.verify(token) is not None
    assert restarted.login("PGuard", "simple123") is not None


async def test_first_run_setup_endpoint_creates_session(tmp_path, monkeypatch) -> None:
    monkeypatch.delenv("PGUARD_AUTH_PASSWORD", raising=False)
    monkeypatch.setenv("PGUARD_DEPLOYMENT", "production")
    local_app = create_app()
    async with local_app.router.lifespan_context(local_app):
        async with AsyncClient(
            transport=ASGITransport(app=local_app),
            base_url="http://test",
        ) as client:
            account = await client.get("/api/auth/account")
            assert account.json()["setup_required"] is True
            short = await client.post(
                "/api/auth/setup",
                json={"password": "1234567", "confirm_password": "1234567"},
            )
            assert short.status_code == 422
            mismatch = await client.post(
                "/api/auth/setup",
                json={"password": "12345678", "confirm_password": "87654321"},
            )
            assert mismatch.status_code == 400
            configured = await client.post(
                "/api/auth/setup",
                json={"password": "12345678", "confirm_password": "12345678"},
            )
            assert configured.status_code == 200
            token = configured.json()["token"]
            protected = await client.get(
                "/api/backends",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert protected.status_code == 200
            repeated = await client.post(
                "/api/auth/setup",
                json={"password": "abcdefgh", "confirm_password": "abcdefgh"},
            )
            assert repeated.status_code == 409
