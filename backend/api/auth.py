from __future__ import annotations

from fastapi import APIRouter, Request

from app.auth import LoginRequest, SetupPasswordRequest
from app.errors import GatewayError


router = APIRouter(prefix="/api/auth", tags=["auth"])

@router.get("/account")
async def account(request: Request):
    manager = request.app.state.auth
    return {
        "username": manager.username,
        "setup_required": manager.setup_required,
    }


@router.post("/login")
async def login(payload: LoginRequest, request: Request):
    manager = request.app.state.auth
    result = manager.login(payload.username, payload.password)
    if result is None:
        return {
            "authenticated": False,
            "setup_required": manager.setup_required,
            "message": "Invalid username or password",
        }
    token, session = result
    return {
        "authenticated": True,
        "token": token,
        "user": session.username,
        "expires_at": session.expires_at.isoformat(),
    }


@router.post("/setup")
async def setup_password(payload: SetupPasswordRequest, request: Request):
    manager = request.app.state.auth
    if not manager.setup_required:
        raise GatewayError("Password setup has already been completed", 409, "setup_completed")
    if payload.password != payload.confirm_password:
        raise GatewayError("Password confirmation does not match", 400, "password_mismatch")
    try:
        token, session = manager.setup_password(payload.password, payload.confirm_password)
    except ValueError as exc:
        raise GatewayError(str(exc), 400, "invalid_password") from exc
    return {
        "authenticated": True,
        "token": token,
        "user": session.username,
        "expires_at": session.expires_at.isoformat(),
    }


@router.get("/me")
async def me(request: Request):
    manager = request.app.state.auth
    token = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    session = manager.verify(token)
    if session is None:
        return {"authenticated": False}
    return {
        "authenticated": True,
        "user": session.username,
        "expires_at": session.expires_at.isoformat(),
    }


@router.post("/logout")
async def logout(request: Request):
    manager = request.app.state.auth
    token = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    manager.logout(token)
    return {"authenticated": False}

