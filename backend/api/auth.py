from __future__ import annotations

from fastapi import APIRouter, Request

from app.auth import LoginRequest


router = APIRouter(prefix="/api/auth", tags=["auth"])

@router.get("/account")
async def account(request: Request):
    return {"username": request.app.state.auth.username}


@router.post("/login")
async def login(payload: LoginRequest, request: Request):
    manager = request.app.state.auth
    result = manager.login(payload.username, payload.password)
    if result is None:
        return {"authenticated": False, "message": "Invalid username or password"}
    token, session = result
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

