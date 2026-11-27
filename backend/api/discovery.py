import httpx
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, HttpUrl, SecretStr
from typing import Literal

from app.auth import current_session
from app.connections import ConnectionInput
from app.errors import GatewayError


router = APIRouter(prefix="/api/model-discovery", dependencies=[Depends(current_session)])


class DiscoveryInput(BaseModel):
    kind: Literal["local", "cloud"] | None = None
    base_url: HttpUrl
    api_key: SecretStr | None = None


@router.post("")
async def discover(form: DiscoveryInput, request: Request):
    try:
        connection = ConnectionInput(**form.model_dump(), model="discovery", label="discovery")
    except ValueError as exc:
        raise GatewayError("Invalid service address", 400, "invalid_address") from exc
    address = request.app.state.runtime.egress.check(str(connection.base_url))
    headers = {"Accept": "application/json"}
    if form.api_key:
        headers["Authorization"] = "Bearer " + form.api_key.get_secret_value()
    try:
        async with httpx.AsyncClient(timeout=6, trust_env=False, follow_redirects=False) as client:
            response = await client.get(address + "/models", headers=headers)
            response.raise_for_status()
            rows = response.json()["data"]
            if not isinstance(rows, list):
                raise ValueError("Expected model list")
            models = list(dict.fromkeys(
                row["id"] for row in rows
                if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"].strip()
            ))
    except httpx.HTTPStatusError as exc:
        raise GatewayError("Upstream refused model discovery", 502, f"http_{exc.response.status_code}") from exc
    except (httpx.RequestError, KeyError, TypeError, ValueError) as exc:
        raise GatewayError("Could not read the model list", 502, "discovery_failed") from exc
    return {"models": models}
