from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import os
import secrets
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from .applications import IssuedBinding


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class UserSession(BaseModel):
    username: str
    expires_at: datetime


class AuthManager:
    def __init__(self, production: bool = False) -> None:
        self.username = os.getenv("PGUARD_AUTH_USERNAME", "PGuard")
        self.password = os.getenv("PGUARD_AUTH_PASSWORD", "123456")
        if production and (len(self.password) < 16 or self.password == self.username):
            raise ValueError("Production requires PGUARD_AUTH_PASSWORD with at least 16 characters")
        self.ttl = timedelta(hours=int(os.getenv("PGUARD_AUTH_TTL_HOURS", "12")))
        self._sessions: dict[str, UserSession] = {}

    def login(self, username: str, password: str) -> tuple[str, UserSession] | None:
        if not secrets.compare_digest(username.encode(), self.username.encode()) or not secrets.compare_digest(password.encode(), self.password.encode()):
            return None
        token = secrets.token_urlsafe(32)
        session = UserSession(
            username=username,
            expires_at=datetime.now(timezone.utc) + self.ttl,
        )
        self._sessions[token] = session
        return token, session

    def verify(self, token: str | None) -> UserSession | None:
        if not token:
            return None
        session = self._sessions.get(token)
        if session is None:
            return None
        if session.expires_at <= datetime.now(timezone.utc):
            self._sessions.pop(token, None)
            return None
        return session

    def logout(self, token: str | None) -> None:
        if token:
            self._sessions.pop(token, None)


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

