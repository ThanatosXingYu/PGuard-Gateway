import httpx
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, HttpUrl, SecretStr
from typing import Literal

from app.auth import current_session
from app.connections import ConnectionInput
from app.errors import GatewayError
from adapters.messages import credentials, endpoint, model_names


router = APIRouter(prefix="/api/model-discovery", dependencies=[Depends(current_session)])


class DiscoveryInput(BaseModel):
    kind: Literal["local", "cloud"] | None = None
    base_url: HttpUrl
    api_key: SecretStr | None = None
    connection_id: str | None = None
    upstream_protocol: Literal["chat", "responses", "anthropic", "ollama"] = "chat"
    proxy: HttpUrl | None = None


@router.post("")
async def discover(form: DiscoveryInput, request: Request):
    try:
        connection = ConnectionInput(**form.model_dump(exclude={"connection_id", "proxy"}), model="discovery", label="discovery",
                                     options={"proxy": form.proxy})
    except ValueError as exc:
        raise GatewayError("Invalid service address", 400, "invalid_address") from exc
    runtime = request.app.state.runtime
    address = runtime.egress.check(str(connection.base_url))
    headers = {"Accept": "application/json"}
    key = form.api_key.get_secret_value().strip() if form.api_key is not None else ""
    if form.connection_id is not None:
        saved = runtime.connections.models.get(form.connection_id)
        if saved is None:
            raise GatewayError("Model connection not found", 404, "backend_not_found")
        if form.api_key is None and address == saved["base_url"]:
            key = runtime.backend(form.connection_id).api_key
    headers.update(credentials(form.upstream_protocol, key))
    proxy = runtime.egress.check(str(form.proxy)) if form.proxy else None
    try:
        async with httpx.AsyncClient(timeout=6, trust_env=False, follow_redirects=False, proxy=proxy) as client:
            response = await client.get(endpoint(address, form.upstream_protocol, True), headers=headers)
            response.raise_for_status()
            models = model_names(response.json(), form.upstream_protocol)
    except httpx.HTTPStatusError as exc:
        raise GatewayError("Upstream refused model discovery", 502, f"http_{exc.response.status_code}") from exc
    except (httpx.RequestError, KeyError, TypeError, ValueError) as exc:
        raise GatewayError("Could not read the model list", 502, "discovery_failed") from exc
    return {"models": models}
