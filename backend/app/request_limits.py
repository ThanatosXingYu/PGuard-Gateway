import asyncio

from starlette.responses import JSONResponse

from .gateway import new_request_id


class RequestLimits:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request_id = new_request_id()
        scope.setdefault("state", {})["request_id"] = request_id
        header = (b"x-request-id", request_id.encode())

        async def send_with_id(message):
            if message["type"] == "http.response.start":
                message = {**message, "headers": [*message.get("headers", []), header]}
            await send(message)

        if scope["method"] not in {"POST", "PUT", "PATCH"}:
            return await self.app(scope, receive, send_with_id)

        limits = scope["app"].state.runtime.settings.limits
        requested = scope["app"].state.runtime.connections.preferences.relay_timeout
        deadline = asyncio.get_running_loop().time() + min(requested or limits.request_timeout_seconds, limits.request_timeout_seconds)
        scope["state"]["deadline"] = deadline
        body = bytearray()
        try:
            async with asyncio.timeout_at(deadline):
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    piece = message.get("body", b"")
                    if len(body) + len(piece) > limits.max_request_bytes:
                        return await self._error(413, "request_too_large", request_id, scope, receive, send_with_id)
                    body.extend(piece)
                    if not message.get("more_body", False):
                        break
        except TimeoutError:
            return await self._error(408, "request_body_timeout", request_id, scope, receive, send_with_id)

        async def replay():
            if body is None:
                return await receive()
            return read_body()

        def read_body():
            nonlocal body
            message = {"type": "http.request", "body": bytes(body), "more_body": False}
            body = None
            return message

        await self.app(scope, replay, send_with_id)

    @staticmethod
    async def _error(status, code, request_id, scope, receive, send):
        response = JSONResponse({"error": {"code": code, "message": code, "request_id": request_id}}, status)
        await response(scope, receive, send)
