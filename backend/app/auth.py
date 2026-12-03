from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import os
import secrets
from pathlib import Path
from threading import RLock
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from .applications import IssuedBinding
from .local_state import save_json


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class UserSession(BaseModel):
    username: str
    expires_at: datetime


class AuthManager:
    def __init__(self, production: bool = False, session_path: Path | None = None) -> None:
        self.username = os.getenv("PGUARD_AUTH_USERNAME", "PGuard")
        self.password = os.getenv("PGUARD_AUTH_PASSWORD", "123456")
        if production and (len(self.password) < 16 or self.password == self.username):
            raise ValueError("Production requires PGUARD_AUTH_PASSWORD with at least 16 characters")
        self.ttl = timedelta(hours=int(os.getenv("PGUARD_AUTH_TTL_HOURS", "168")))
        self.path = session_path
        self._credential_digest = self._digest(f"{self.username}\\0{self.password}")
        self._lock = RLock()
        self._sessions = self._load()

    @staticmethod
    def _digest(value: str) -> str:
        return sha256(value.encode()).hexdigest()

    def _load(self) -> dict[str, UserSession]:
        if self.path is None or not self.path.exists():
            return {}
        try:
            state = json.loads(self.path.read_text(encoding="utf-8"))
            if state.get("credential_digest") != self._credential_digest:
                save_json(self.path, {
                    "credential_digest": self._credential_digest,
                    "sessions": {},
                })
                return {}
            now = datetime.now(timezone.utc)
            return {
                key: session
                for key, row in state.get("sessions", {}).items()
                if (session := UserSession.model_validate(row)).expires_at > now
            }
        except (OSError, ValueError, TypeError):
            return {}

    def _save(self) -> None:
        if self.path is None:
            return
        save_json(self.path, {
            "credential_digest": self._credential_digest,
            "sessions": {
                key: session.model_dump(mode="json")
                for key, session in self._sessions.items()
            },
        })

    def login(self, username: str, password: str) -> tuple[str, UserSession] | None:
        if not secrets.compare_digest(username.encode(), self.username.encode()) or not secrets.compare_digest(password.encode(), self.password.encode()):
            return None
        token = secrets.token_urlsafe(32)
        session = UserSession(
            username=username,
            expires_at=datetime.now(timezone.utc) + self.ttl,
        )
        with self._lock:
            self._sessions[self._digest(token)] = session
            self._save()
        return token, session

    def verify(self, token: str | None) -> UserSession | None:
        if not token:
            return None
        key = self._digest(token)
        with self._lock:
            session = self._sessions.get(key)
            if session is None:
                return None
            if session.expires_at <= datetime.now(timezone.utc):
                self._sessions.pop(key, None)
                self._save()
                return None
            return session

    def logout(self, token: str | None) -> None:
        if token:
            with self._lock:
                self._sessions.pop(self._digest(token), None)
                self._save()


security = HTTPBearer(auto_error=False)


def current_session(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)],
) -> UserSession:
    manager: AuthManager = request.app.state.auth
    session = manager.verify(credentials.credentials if credentials else None)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return session


@dataclass(frozen=True)
class InferencePrincipal:
    application_id: str | None = None
    binding: IssuedBinding | None = None


def api_client_or_session(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)],
) -> InferencePrincipal:
    token = credentials.credentials if credentials else None
    token = token or request.headers.get("x-api-key")
    session = request.app.state.auth.verify(token)
    if session is not None:
        return InferencePrincipal()
    runtime = request.app.state.runtime
    application = runtime.applications.verify(token) if token else None
    if application:
        return InferencePrincipal(*application)
    api_key = os.getenv("PGUARD_API_KEY", "")
    if not runtime.production and token and api_key and secrets.compare_digest(token.encode(), api_key.encode()):
        return InferencePrincipal()
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required",
        headers={"WWW-Authenticate": "Bearer"},
    )

