import time
import httpx
from .errors import GatewayError
from .local_state import save_json


def transient(error):
    if isinstance(error, httpx.HTTPStatusError):
        return error.response.status_code in {408, 429, 500, 502, 503, 504}
    if isinstance(error, GatewayError):
        return error.code in {"empty_response", "model_rate_limit", "upstream_failed",
                              "upstream_disconnected", "upstream_stream_error"}
    return isinstance(error, httpx.RequestError)


def candidates(runtime, selected, pinned, bound):
    prefs = runtime.connections.preferences
    if bound or not prefs.pool_enabled or (pinned and not prefs.pinned_fallback):
        return [selected]
    peers = [key for key, backend in runtime.backends.items() if key != selected
             and backend.mode != "mock_native" and not runtime.backend_configs.get(key, {}).get("options", {}).get("pool_exclude")]
    peers.sort(key=lambda key: -runtime.backend_configs[key].get("options", {}).get("priority", 0))
    now = time.time()
    usable = [key for key in [selected, *peers] if runtime.pool_failures.get(key, (0, 0))[1] <= now]
    if not usable:
        raise GatewayError("Model pool is cooling down", 503, "pool_cooldown")
    return usable[:1 + prefs.fallback_attempts]


def failed(runtime, key):
    count, _ = runtime.pool_failures.get(key, (0, 0))
    prefs = runtime.connections.preferences
    count += 1
    until = time.time() + prefs.cooldown_seconds if count >= prefs.breaker_threshold else 0
    runtime.pool_failures[key] = (0 if until else count, until)
    save_json(runtime.pool_state_path, runtime.pool_failures)


def recover(runtime, key):
    if runtime.pool_failures.pop(key, None) is not None:
        save_json(runtime.pool_state_path, runtime.pool_failures)


def members(runtime):
    now = time.time()
    rows = []
    for key, backend in runtime.backends.items():
        if backend.mode == "mock_native":
            continue
        options = runtime.backend_configs.get(key, {}).get("options", {})
        count, until = runtime.pool_failures.get(key, (0, 0))
        rows.append({"id":key, "model":backend.model, "priority":options.get("priority", 0),
                     "excluded":options.get("pool_exclude", False), "failures":count,
                     "cooldown_seconds":max(0, int(until - now + 0.999)),
                     "default":key == runtime.settings.defaults.backend_id})
    return sorted(rows, key=lambda item: (item["excluded"], not item["default"], -item["priority"]))
