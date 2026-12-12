from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import os

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app.errors import GatewayError, gateway_error_handler
from app.auth import AuthManager
from app.request_limits import RequestLimits
from app.runtime import GatewayRuntime
from app.settings import GatewaySettings, load_settings
from api.auth import router as auth_router
from api.admin import router as admin_router
from api.discovery import router as discovery_router
from api.guard import router as guard_router
from api.openai_compat import router as openai_router


def create_app(config_path=None) -> FastAPI:
    settings: GatewaySettings = load_settings(config_path)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        runtime = GatewayRuntime(settings)
        runtime_dir = runtime.settings.resolve(runtime.settings.data.runtime_dir)
        app.state.runtime = runtime
        app.state.auth = AuthManager(
            runtime.production,
            runtime_dir / "auth-sessions.json",
        )
        if not os.getenv("PYTEST_CURRENT_TEST"):
            runtime.start_health_monitor()
        warmup = asyncio.create_task(runtime.guard.status())
        try:
            yield
        finally:
            if not warmup.done():
                warmup.cancel()
            await asyncio.gather(warmup, return_exceptions=True)
            await runtime.aclose()

    app = FastAPI(
        title="PGuard Gateway",
        description="OpenAI-compatible gateway and observability console for PGuard.",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_exception_handler(GatewayError, gateway_error_handler)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        # Pydantic's validation errors may include the full model form, including the key.
        if request.url.path.startswith((
            "/api/backends",
            "/api/model-discovery",
            "/api/auth/login",
            "/api/auth/setup",
        )):
            return JSONResponse(status_code=422, content={"error": {
                "message": "Check the required fields and service address",
                "code": "invalid_input",
            }})
        return await request_validation_exception_handler(request, exc)

    origins = settings.server.cors_origins
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials="*" not in origins,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )
    app.add_middleware(RequestLimits)

    @app.get("/health")
    async def health(request: Request):
        auth = request.app.state.auth
        return {
            "status": "ok",
            "service": "pguard-gateway",
            "version": app.version,
            "setup_required": auth.setup_required,
        }

    app.include_router(openai_router)
    app.include_router(admin_router)
    app.include_router(discovery_router)
    app.include_router(guard_router)
    app.include_router(auth_router)

    return app


app = create_app()

