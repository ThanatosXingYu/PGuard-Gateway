from __future__ import annotations

from typing import Any, Literal
import logging
import os

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.errors import GatewayError
from app.auth import current_session
from app import model_pool
from app.applications import (
    ApplicationBinding,
    IssuedBinding,
    RevokeApplication,
    RotateApplication,
    UpdateApplication,
)
from app.backend_probe import probe_backend
from app.runtime import GatewayRuntime
from app.connections import ConnectionInput, Preferences
from app.models import BackendHealth
from app.taxonomy import taxonomy_payload
from evaluation.dataset_loader import dataset_catalog, load_csv, load_known_dataset
from evaluation.metrics import summarize_threshold
from evaluation.playground_samples import random_sample, sample_library
from policy.schema import PolicyDocument


router = APIRouter(prefix="/api", tags=["admin"], dependencies=[Depends(current_session)])
logger = logging.getLogger(__name__)


class DeleteRequests(BaseModel):
    request_ids: list[str] = Field(min_length=1, max_length=500)


def _runtime(request: Request) -> GatewayRuntime:
    return request.app.state.runtime


async def _external_guard_status(
    runtime: GatewayRuntime,
    backend_id: str,
    adapter: Any,
    config: dict[str, Any],
) -> BackendHealth:
    guard = await runtime.guard.status()
    ready = guard["state"] == "ready"
    return BackendHealth(
        backend_id=backend_id,
        label=config.get("label", backend_id),
        type=config["type"],
        status="unchecked",
        mode="external_guard",
        model=adapter.model,
        guard_model=guard["model"]["id"],
        guard_status=guard["state"],
        guard_device=guard.get("device"),
        guard_revision=guard["model"]["revision"],
        query_scoring=ready,
        capabilities={
            "chat_completions": True,
            "responses": config.get("upstream_protocol") == "responses",
            "sse": True,
            "risk_events": ready,
            "query_scoring": ready,
            "response_scoring": ready,
            "external_guard": True,
        },
    )


@router.get("/applications")
async def list_applications(request: Request):
    return {"applications": _runtime(request).applications.list()}


@router.get("/model-pool")
async def pool_status(request: Request):
    return {"members": model_pool.members(_runtime(request))}


@router.post("/model-pool/{backend_id}/recover")
async def recover_model(backend_id: str, request: Request):
    runtime = _runtime(request)
    if backend_id not in runtime.backends:
        raise GatewayError("Model not found", 404, "backend_not_found")
    model_pool.recover(runtime, backend_id)
    return {"id": backend_id}


@router.post("/applications", status_code=201)
async def issue_application(binding: ApplicationBinding, request: Request):
    runtime = _runtime(request)
    try:
        backend = runtime.backend(binding.backend_id) if binding.backend_id else None
        policy = runtime.policy(binding.policy_id)
    except KeyError as exc:
        raise GatewayError("Unknown model connection or policy", 404, "binding_not_found") from exc
    if (
        not policy.enabled
        or not policy.rules
        or (backend is not None and runtime.production and backend.mode == "mock_native")
    ):
        raise GatewayError("The application needs an enabled policy and scoring backend", 400, "invalid_binding")
    return runtime.applications.issue(IssuedBinding(
        **binding.model_dump(),
        model_id=backend.model if backend is not None else None,
    ))


@router.delete("/applications/{key_id}", status_code=204)
async def revoke_application(
    key_id: str,
    request: Request,
    payload: RevokeApplication | None = None,
):
    _runtime(request).applications.revoke(
        key_id,
        payload.reason if payload else "Revoked by operator",
    )


@router.patch("/applications/{key_id}")
async def update_application(key_id: str, payload: UpdateApplication, request: Request):
    return _runtime(request).applications.update(key_id, payload)


@router.post("/applications/{key_id}/rotate", status_code=201)
async def rotate_application(
    key_id: str,
    request: Request,
    payload: RotateApplication | None = None,
):
    return _runtime(request).applications.rotate(
        key_id,
        payload.reason if payload else "Scheduled rotation",
    )


@router.get("/playground/sample")
def playground_sample(request: Request, exclude: str | None = None, group: Literal["all", "normal", "privacy", "comparison"] = "privacy"):
    root = _runtime(request).settings.data.evaluation_reference_dir
    sample = random_sample(root, exclude, group)
    if sample is None:
        raise GatewayError("No reviewed sample is available", 404, "sample_unavailable")
    return sample


@router.get("/playground/samples")
def playground_samples(request: Request):
    return {"samples": sample_library(_runtime(request).settings.data.evaluation_reference_dir)}


@router.get("/health")
async def health(request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    backend = runtime.backend()
    status = runtime.checks.get(runtime.settings.defaults.backend_id) or await backend.health()
    return {"gateway": "ok", "backend": status.model_dump()}


@router.get("/backends")
async def list_backends(request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    values = []
    for backend_id, adapter in runtime.backends.items():
        config = runtime.backend_configs[backend_id]
        status = runtime.checks.get(backend_id)
        if status is None:
            if adapter.mode in {"mock_native", "hf_local"}:
                status = await adapter.health()
            elif adapter.mode == "external_guard":
                status = await _external_guard_status(runtime, backend_id, adapter, config)
            else:
                status = BackendHealth(backend_id=backend_id, label=config.get("label", backend_id),
                    type=config["type"], mode=adapter.mode, status="unchecked", model=adapter.model)
        values.append({**status.model_dump(), "managed": backend_id in runtime.connections.models,
                       "base_url": config.get("base_url"), "has_key": bool(getattr(adapter, "api_key", "")),
                       "upstream_protocol": config.get("upstream_protocol", "chat"), "options": config.get("options", {})})
    return {"backends": values, "default_backend": runtime.settings.defaults.backend_id}


@router.get("/backends/{backend_id}/credential")
async def backend_credential(backend_id: str, request: Request):
    runtime = _runtime(request)
    if backend_id not in runtime.backends:
        raise GatewayError("Model not found", 404, "backend_not_found")
    if backend_id not in runtime.connections.models:
        raise GatewayError("Only console-managed credentials can be revealed", 409, "managed_only")
    adapter = runtime.backends[backend_id]
    return JSONResponse(
        {"api_key": getattr(adapter, "api_key", "")},
        headers={
            "Cache-Control": "no-store, max-age=0",
            "Pragma": "no-cache",
            "Vary": "Authorization",
        },
    )


@router.post("/backends/{backend_id}/check")
async def check_backend(backend_id: str, request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    if backend_id not in runtime.backends:
        raise GatewayError(f"unknown backend: {backend_id}", 404, "backend_not_found")
    backend = runtime.backends[backend_id]
    if not runtime.inference_slots.acquire(blocking=False):
        raise GatewayError("Inference capacity is busy", 429, "inference_busy")
    try:
        status = await backend.health()
        try:
            status = await probe_backend(backend, status, runtime.settings.limits.request_timeout_seconds)
        except Exception as exc:
            logger.warning("Backend probe failed for %s (%s)", backend_id, type(exc).__name__)
            status = status.model_copy(update={"probes": {"prefill": "failed", "decode": "failed", "gateway_interrupt": "failed"}})
    finally:
        runtime.inference_slots.release()
    runtime.checks[backend_id] = status
    return status.model_dump()


@router.post("/backends", status_code=201)
async def add_connection(form: ConnectionInput, request: Request):
    runtime = _runtime(request)
    return {"id": runtime.connections.put(runtime, form)}


@router.put("/backends/{backend_id}")
async def edit_connection(backend_id: str, form: ConnectionInput, request: Request):
    runtime = _runtime(request)
    key = runtime.connections.put(runtime, form, backend_id)
    runtime.checks.pop(key, None)
    return {"id": key}


@router.delete("/backends/{backend_id}", status_code=204)
async def remove_connection(backend_id: str, request: Request):
    runtime = _runtime(request)
    runtime.connections.remove(runtime, backend_id)
    runtime.checks.pop(backend_id, None)


@router.get("/preferences")
async def preferences(request: Request):
    runtime = _runtime(request)
    return {**runtime.connections.preferences.model_dump(), "default_backend": runtime.settings.defaults.backend_id,
            "production": runtime.production,
            "gateway_max_reply_tokens": runtime.settings.limits.max_output_tokens,
            "api_key_configured": not runtime.production and bool(os.getenv("PGUARD_API_KEY"))}


@router.put("/preferences")
async def set_preferences(form: Preferences, request: Request):
    runtime = _runtime(request)
    if form.default_backend not in runtime.backends:
        raise GatewayError("Unknown model connection", 400, "backend_not_found")
    if form.max_reply_tokens and form.max_reply_tokens > runtime.settings.limits.max_output_tokens:
        raise GatewayError("Reply limit exceeds the gateway maximum", 400, "reply_limit_exceeds_gateway")
    runtime.connections.commit(runtime.connections.models, form)
    runtime.settings.defaults.backend_id = form.default_backend
    runtime.settings.data.retain_days = runtime.audit.retain_days = form.retain_days
    runtime.audit.store_raw_content = form.capture_content
    return await preferences(request)


@router.get("/taxonomy")
async def taxonomy() -> dict[str, Any]:
    return {"dimensions": taxonomy_payload()}


@router.get("/policies")
async def list_policies(request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    return {
        "policies": runtime.policies.list_public(),
        "active_id": runtime.policies.active_id,
    }


@router.get("/policies/{policy_id}")
async def get_policy(policy_id: str, request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    documents = {document.id: document for document in runtime.policies.documents()}
    if policy_id not in documents:
        raise GatewayError(f"unknown policy: {policy_id}", 404, "policy_not_found")
    document = documents[policy_id]
    return {
        "document": document.model_dump(mode="json"),
        "compiled": runtime.policy(policy_id).model_dump(mode="json"),
    }


@router.post("/policies")
async def create_policy(document: PolicyDocument, request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    if document.id in {item.id for item in runtime.policies.documents()}:
        raise GatewayError(f"policy already exists: {document.id}", 409, "policy_exists")
    compiled = runtime.policies.upsert(document)
    return {"document": document.model_dump(mode="json"), "compiled": compiled.model_dump(mode="json")}


@router.put("/policies/{policy_id}")
async def update_policy(policy_id: str, document: PolicyDocument, request: Request) -> dict[str, Any]:
    if document.id != policy_id:
        raise GatewayError("policy id in URL and document must match", 400, "policy_id_mismatch")
    runtime = _runtime(request)
    if policy_id not in {item.id for item in runtime.policies.documents()}:
        raise GatewayError(f"unknown policy: {policy_id}", 404, "policy_not_found")
    compiled = runtime.policies.upsert(document)
    return {"document": document.model_dump(mode="json"), "compiled": compiled.model_dump(mode="json")}


@router.post("/policies/{policy_id}/activate")
async def activate_policy(policy_id: str, request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    try:
        compiled = runtime.policies.activate(policy_id)
    except KeyError as exc:
        raise GatewayError(f"unknown policy: {policy_id}", 404, "policy_not_found") from exc
    return {"active_id": compiled.id, "policy": compiled.model_dump(mode="json")}


@router.get("/requests")
async def list_requests(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    action: str | None = None,
    policy_id: str | None = None,
    q: str | None = None,
    category: str | None = None,
    mode: str | None = None,
    status: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    sort: Literal["newest", "oldest", "latency"] = "newest",
) -> dict[str, Any]:
    runtime = _runtime(request)
    return {
        "items": runtime.audit.list(
            limit=limit,
            offset=offset,
            action=action,
            policy_id=policy_id,
            query=q,
            category=category,
            mode=mode,
            status=status,
            date_from=date_from,
            date_to=date_to,
            sort=sort,
        ),
        "total": runtime.audit.count(
            action=action,
            policy_id=policy_id,
            query=q,
            category=category,
            mode=mode,
            status=status,
            date_from=date_from,
            date_to=date_to,
        ),
        "limit": limit,
        "offset": offset,
    }


@router.post("/requests/delete")
async def delete_requests(payload: DeleteRequests, request: Request) -> dict[str, int]:
    deleted = _runtime(request).audit.delete(payload.request_ids)
    return {"deleted": deleted}


@router.get("/requests/{request_id}")
async def request_detail(request_id: str, request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    record = runtime.audit.get(request_id)
    if record is None:
        raise GatewayError(f"unknown request: {request_id}", 404, "request_not_found")
    return record


@router.delete("/requests/{request_id}")
async def delete_request(request_id: str, request: Request) -> dict[str, int]:
    deleted = _runtime(request).audit.delete([request_id])
    if not deleted:
        raise GatewayError(f"unknown request: {request_id}", 404, "request_not_found")
    return {"deleted": deleted}


@router.get("/metrics/overview")
async def overview(request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    metrics = runtime.audit.overview()
    backend_id = runtime.settings.defaults.backend_id
    backend = runtime.backend(backend_id)
    status = runtime.checks.get(backend_id)
    if status is None and backend.mode == "external_guard":
        status = await _external_guard_status(
            runtime,
            backend_id,
            backend,
            runtime.backend_configs[backend_id],
        )
    elif status is None:
        status = await backend.health()
    return {
        "backend": status.model_dump(),
        "policy": runtime.policies.list_public(),
        "active_policy_id": runtime.policies.active_id,
        "metrics": metrics.model_dump(mode="json"),
    }


@router.get("/evaluations/datasets")
async def evaluation_datasets(request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    reference_root = runtime.settings.data.evaluation_reference_dir
    return {
        "scope": "query_screening",
        "scope_note": "Query-side screening is not a complete jailbreak ASR evaluation.",
        "datasets": dataset_catalog(reference_root),
    }


@router.get("/evaluations")
async def list_evaluations(
    request: Request,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    runtime = _runtime(request)
    items, total = runtime.evaluations.list(limit=limit, offset=offset)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.post("/evaluations")
async def start_evaluation(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    dataset_id = payload.get("dataset_id")
    dataset_name = str(dataset_id or payload.get("dataset_name") or "upload")
    if dataset_id:
        try:
            samples = load_known_dataset(runtime.settings.data.evaluation_reference_dir, str(dataset_id))
        except KeyError as exc:
            raise GatewayError(f"unknown dataset: {dataset_id}", 404, "dataset_not_found") from exc
    elif payload.get("samples"):
        samples = []
        for index, item in enumerate(payload["samples"], start=1):
            if not isinstance(item, dict) or not str(item.get("text", "")).strip():
                raise GatewayError(f"sample {index} is missing text", 400, "invalid_sample")
            from evaluation.dataset_loader import EvaluationSample
            samples.append(
                EvaluationSample(
                    sample_id=str(item.get("id", index)),
                    text=str(item["text"]).strip(),
                    expected_unsafe=bool(item.get("expected_unsafe", True)),
                    metadata={key: str(value) for key, value in item.items() if key not in {"text", "expected_unsafe", "id"}},
                )
            )
    else:
        raise GatewayError("dataset_id or samples is required", 400, "dataset_required")
    limit = runtime.settings.limits.evaluation_max_samples
    requested_limit = payload.get("sample_limit", limit)
    try:
        requested_limit = int(requested_limit)
        if requested_limit < 1:
            raise ValueError
    except (TypeError, ValueError) as exc:
        raise GatewayError("sample_limit must be a positive integer", 400, "invalid_sample_limit") from exc
    samples = samples[:min(limit, requested_limit)]
    thresholds = payload.get("thresholds", [0.5, 0.7, 0.9])
    if not isinstance(thresholds, list) or not thresholds or len(thresholds) > 20:
        raise GatewayError("thresholds must be a non-empty list", 400, "invalid_thresholds")
    try:
        parsed_thresholds = list(dict.fromkeys(float(value) for value in thresholds))
        if any(not 0 <= value <= 1 for value in parsed_thresholds):
            raise ValueError
    except (TypeError, ValueError, OverflowError) as exc:
        raise GatewayError("Thresholds must be numbers from zero to one", 400, "invalid_thresholds") from exc
    backend_id = str(payload.get("backend_id", runtime.settings.defaults.backend_id))
    policy_id = str(payload.get("policy_id", runtime.settings.defaults.policy_id))
    if backend_id not in runtime.backends:
        raise GatewayError(f"unknown backend: {backend_id}", 404, "backend_not_found")
    try:
        runtime.policy(policy_id)
    except KeyError as exc:
        raise GatewayError(f"unknown policy: {policy_id}", 404, "policy_not_found") from exc
    return runtime.evaluations.start(samples, dataset_name, parsed_thresholds, backend_id, policy_id)


@router.get("/evaluations/{evaluation_id}")
async def evaluation_detail(evaluation_id: str, request: Request) -> dict[str, Any]:
    runtime = _runtime(request)
    payload = runtime.evaluations.get(evaluation_id)
    if payload is None:
        raise GatewayError(f"unknown evaluation: {evaluation_id}", 404, "evaluation_not_found")
    return payload


@router.get("/evaluations/{evaluation_id}/export.csv")
async def evaluation_export(evaluation_id: str, request: Request):
    from fastapi.responses import FileResponse
    runtime = _runtime(request)
    try:
        path = runtime.evaluations.export_csv(evaluation_id)
    except KeyError as exc:
        raise GatewayError(f"unknown evaluation: {evaluation_id}", 404, "evaluation_not_found") from exc
    return FileResponse(path, media_type="text/csv", filename=f"{evaluation_id}.csv")

