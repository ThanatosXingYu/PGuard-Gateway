from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.auth import current_session
from app.guard_manager import GuardManager


router = APIRouter(prefix="/api/guard", tags=["guard"], dependencies=[Depends(current_session)])


class InstallRequest(BaseModel):
    proxy: str | None = None
    pip_index_url: str | None = None


def _manager(request: Request) -> GuardManager:
    return request.app.state.runtime.guard


@router.get("")
async def guard_status(request: Request):
    return await _manager(request).status()


@router.post("/install")
async def install_guard(payload: InstallRequest, request: Request):
    return _manager(request).start_install(payload.proxy, payload.pip_index_url)


@router.post("/worker/start")
async def start_guard_worker(request: Request):
    return _manager(request).start_worker()


@router.post("/test")
async def test_guard(request: Request):
    return await _manager(request).test()
