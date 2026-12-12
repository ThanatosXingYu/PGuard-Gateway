from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import base64
from hashlib import pbkdf2_hmac, sha256
import hmac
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
from .errors import GatewayError
from .local_state import save_json


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class SetupPasswordRequest(BaseModel):
    password: str = Field(min_length=8, max_length=256)
    confirm_password: str = Field(min_length=8, max_length=256)


class UserSession(BaseModel):
    username: str
    expires_at: datetime


class StoredPassword(BaseModel):
    algorithm: str = "pbkdf2_sha256"
    iterations: int = 310_000
    salt: str
    digest: str


class AuthManager:
    def __init__(self, production: bool = False, session_path: Path | None = None) -> None:
        self.username = os.getenv("PGUARD_AUTH_USERNAME", "PGuard")
        self.production = production
        self._environment_password = os.getenv("PGUARD_AUTH_PASSWORD") or None
        self._development_password: str | None = None
        self._stored_password: StoredPassword | None = None
        self.setup_required = False
        self.ttl = timedelta(hours=int(os.getenv("PGUARD_AUTH_TTL_HOURS", "168")))
        self.path = session_path
        self._lock = RLock()
        self._sessions: dict[str, UserSession] = {}
        self._credential_digest = ""
        self._load()
        if self._environment_password and len(self._environment_password) < 8:
            raise ValueError("PGUARD_AUTH_PASSWORD must contain at least 8 characters")
        if self._environment_password == self.username:
            raise ValueError("PGUARD_AUTH_PASSWORD must differ from PGUARD_AUTH_USERNAME")

    @staticmethod
    def _digest(value: str) -> str:
        return sha256(value.encode()).hexdigest()

    @staticmethod
    def _stored_fingerprint(username: str, password: StoredPassword) -> str:
        return sha256(
            f"{username}\0{password.algorithm}\0{password.iterations}\0"
            f"{password.salt}\0{password.digest}".encode()
        ).hexdigest()

    @staticmethod
    def _password_record(password: str) -> StoredPassword:
        salt = secrets.token_bytes(16)
        digest = pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
        return StoredPassword(
            salt=base64.b64encode(salt).decode(),
            digest=base64.b64encode(digest).decode(),
        )

    def _load(self) -> None:
        state: dict = {}
        if self.path is not None and self.path.exists():
            try:
                value = json.loads(self.path.read_text(encoding="utf-8"))
                if isinstance(value, dict):
                    state = value
            except (OSError, ValueError, TypeError):
                state = {}
        stored = state.get("password")
        if isinstance(stored, dict):
            try:
                self._stored_password = StoredPassword.model_validate(stored)
            except ValueError:
                self._stored_password = None

        if self._environment_password:
            self._development_password = None
            self._credential_digest = self._digest(
                f"{self.username}\\0{self._environment_password}"
            )
        elif self._stored_password:
            self._development_password = None
            self._credential_digest = self._stored_fingerprint(
                self.username, self._stored_password
            )
        elif self.production:
            self.setup_required = True
            self._credential_digest = self._digest(f"{self.username}\\0setup-required")
        else:
            self._development_password = "123456"
            self._credential_digest = self._digest(
                f"{self.username}\\0{self._development_password}"
            )

        if state.get("credential_digest") != self._credential_digest or self.setup_required:
            self._sessions = {}
            if state and self.path is not None:
                self._save()
            return
        try:
            now = datetime.now(timezone.utc)
            self._sessions = {
                key: session
                for key, row in state.get("sessions", {}).items()
                if (session := UserSession.model_validate(row)).expires_at > now
            }
        except (OSError, ValueError, TypeError):
            self._sessions = {}

    def _save(self) -> None:
        if self.path is None:
            return
        payload = {
            "credential_digest": self._credential_digest,
            "password": self._stored_password.model_dump(mode="json")
            if self._stored_password else None,
            "sessions": {
                key: session.model_dump(mode="json")
                for key, session in self._sessions.items()
            },
        }
        save_json(self.path, payload)

    def _verify_password(self, password: str) -> bool:
        if self.setup_required:
            return False
        if self._stored_password:
            salt = base64.b64decode(self._stored_password.salt)
            expected = base64.b64decode(self._stored_password.digest)
            actual = pbkdf2_hmac(
                "sha256",
                password.encode(),
                salt,
                self._stored_password.iterations,
            )
            return hmac.compare_digest(actual, expected)
        expected_password = self._environment_password or self._development_password
        return bool(
            expected_password
            and secrets.compare_digest(password.encode(), expected_password.encode())
        )

    def _new_session(self, username: str) -> tuple[str, UserSession]:
        token = secrets.token_urlsafe(32)
        session = UserSession(
            username=username,
            expires_at=datetime.now(timezone.utc) + self.ttl,
        )
        self._sessions[self._digest(token)] = session
        self._save()
        return token, session

    def login(self, username: str, password: str) -> tuple[str, UserSession] | None:
        if (
            self.setup_required
            or not secrets.compare_digest(username.encode(), self.username.encode())
            or not self._verify_password(password)
        ):
            return None
        with self._lock:
            return self._new_session(username)

    def setup_password(self, password: str, confirm_password: str) -> tuple[str, UserSession]:
        if password != confirm_password:
            raise ValueError("Password confirmation does not match")
        if len(password) < 8:
            raise ValueError("Password must contain at least 8 characters")
        with self._lock:
            if not self.setup_required:
                raise ValueError("Password setup has already been completed")
            self._stored_password = self._password_record(password)
            self._development_password = None
            self.setup_required = False
            self._credential_digest = self._stored_fingerprint(
                self.username, self._stored_password
            )
            self._sessions = {}
            return self._new_session(self.username)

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
    scopes: frozenset[str] = frozenset({"chat", "responses", "messages"})

    def require_scope(self, scope: str) -> None:
        if self.binding is not None and scope not in self.scopes:
            raise GatewayError(
                "Application key does not permit this protocol",
                403,
                "application_scope_denied",
            )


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
    client_ip = request.client.host if request.client else None
    application = runtime.applications.verify(token, client_ip=client_ip) if token else None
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

