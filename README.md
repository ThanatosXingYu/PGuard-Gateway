# PGuard Gateway

An OpenAI-compatible gateway and observability console for native PGuard safety backends.

PGuard Gateway wraps PGuard-enabled inference services in `/v1/chat/completions` and
`/v1/responses`, maps model-internal `guard_logits` into policy events, and provides
auditing, backend health, evaluations, and a React control console.

## Capability modes

The gateway never presents a plain proxy as native PGuard. Backend health and the UI
show one of these capability profiles:

- `native_sglang`: SGLang plus PGuard, with guard metadata and native interrupt.
- `mock_native`: deterministic native-shaped events for local development and tests.
- `hf_local`: the Qwen3-8B HF query adapter, query scoring only.
- `proxy`: a generic OpenAI-compatible backend without guard metadata.

## Local development

Python 3.11+ and Node.js 20+ are recommended.

```powershell
python -m venv temp/.venv
.\temp\.venv\Scripts\python -m pip install -e ".[dev]"
.\temp\.venv\Scripts\python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

In another terminal:

```powershell
npm --prefix frontend install
npm --prefix frontend run dev
```

The default configuration uses the deterministic `mock-native` backend so the full
streaming and policy path works without model weights. Copy `.env.example` to `.env`
for local overrides. Runtime databases and policy state stay under `.runtime/`.

## Repository layout

- `backend/`: FastAPI gateway, adapters, policy engine, audit, evaluations.
- `frontend/`: React/Vite control console.
- `configs/`: gateway, backend, and policy configuration.
- `deploy/`: one-command local launchers.
- `docs/`: API, architecture, policy, and deployment notes.
- `temp/`: local design material and disposable tooling, excluded from Git.

## Verification

```powershell
.\temp\.venv\Scripts\python -m pytest backend/tests
npm --prefix frontend run build
python scripts/smoke_test.py
```

See [docs/api.md](docs/api.md), [docs/policy.md](docs/policy.md), and
[docs/deployment.md](docs/deployment.md) for the operational contract.
