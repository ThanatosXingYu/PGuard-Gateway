# Deployment

## Local development

The default setup runs the deterministic `mock-native` backend, SQLite audit storage,
FastAPI on port 8000, and Vite on port 5173.

```powershell
.\deploy\local-gateway.ps1
```

Or start each process separately:

```powershell
.\deploy\local-backend.ps1
.\deploy\local-frontend.ps1
```

Runtime state, logs, the Python environment, browser checks and evaluation results
stay in `temp/` or `.runtime/`, both ignored by Git.

## Real backends

Set environment variables to append backend definitions without committing
machine-specific URLs:

```text
PGUARD_LOCAL_QWEN_BASE_URL
PGUARD_LOCAL_QWEN_MODEL
PGUARD_NATIVE_PGUARD_BASE_URL
PGUARD_NATIVE_PGUARD_MODEL
PGUARD_NATIVE_PGUARD_VARIANT
PGUARD_NATIVE_GUARD_HEAD
PGUARD_ONLINE_BASE_URL
PGUARD_ONLINE_MODEL
PGUARD_DEFAULT_BACKEND
PGUARD_DEFAULT_POLICY
LOCAL_QWEN_API_KEY
ONLINE_PROVIDER_API_KEY
```

The local console login defaults to `PGuard` / `123456` for testing. Set
`PGUARD_AUTH_USERNAME` and `PGUARD_AUTH_PASSWORD` before exposing the service beyond
localhost. Management and inference routes require a login session token.
OpenAI SDK clients may use `PGUARD_API_KEY` as a bearer token on `/v1` endpoints. This
key is not accepted by management endpoints.

`native_sglang_pguard` must point to a service that emits PGuard
`meta_info.guard_logits`. A normal local or remote OpenAI-compatible service remains
`proxy` and cannot expose hidden states.

## Verification

```powershell
.\temp\.venv\Scripts\python.exe -m pytest backend\tests -q
npm --prefix frontend run build
python scripts\smoke_test.py
python scripts\demo_requests.py
```
