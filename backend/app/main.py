from __future__ import annotations

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.errors import GatewayError, gateway_error_handler
from app.runtime import GatewayRuntime
from api.openai_compat import router as openai_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.runtime = GatewayRuntime()
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="PGuard Gateway",
        description="OpenAI-compatible gateway and observability console for PGuard.",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_exception_handler(GatewayError, gateway_error_handler)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(openai_router)

    @app.get("/api/health")
    async def health():
        runtime: GatewayRuntime = app.state.runtime
        backend = runtime.backend()
        status = await backend.health()
        return {"gateway": "ok", "backend": status.model_dump()}

    return app


app = create_app()

