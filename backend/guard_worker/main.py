from __future__ import annotations

from contextlib import asynccontextmanager
import asyncio
from pathlib import Path
import os

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import yaml

from .config import load_worker_config
from .model import GuardModelRuntime


class StartRequest(BaseModel):
    input: str = Field(min_length=1, max_length=1_000_000)


class ScoreRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1_000_000)


def _manifest_metadata(path: Path) -> tuple[str, str]:
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    return str(raw["model"]["id"]), str(raw["model"]["revision"])


def create_app(config_path: Path | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        config, model_dir = load_worker_config(config_path)
        manifest = config.manifest
        model_id, revision = _manifest_metadata(manifest)
        app.state.guard = GuardModelRuntime(model_dir, model_id, revision, config.runtime)
        app.state.guard.start_loading()
        yield

    app = FastAPI(title="PGuard Qwen3Guard Worker", version="0.1.0", lifespan=lifespan)

    @app.get("/health")
    async def health():
        return {"service": "qwen3guard", **app.state.guard.health()}

    @app.post("/v1/guard/sessions")
    async def start_session(payload: StartRequest):
        try:
            session_id, result = await asyncio.to_thread(app.state.guard.start_session, payload.input)
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        return {"session_id": session_id, **result}

    @app.post("/v1/guard/sessions/{session_id}/score")
    async def score_output(session_id: str, payload: ScoreRequest):
        try:
            return await asyncio.to_thread(app.state.guard.score_output, session_id, payload.text)
        except RuntimeError as exc:
            status = 404 if str(exc) == "guard_session_not_found" else 503
            raise HTTPException(status_code=status, detail=str(exc)) from exc

    @app.delete("/v1/guard/sessions/{session_id}", status_code=204)
    async def close_session(session_id: str):
        await asyncio.to_thread(app.state.guard.close, session_id)

    return app


app = create_app(Path(os.getenv("PGUARD_GUARD_CONFIG", "configs/guard.yaml")))
