# Architecture

PGuard Gateway is the OpenAI-compatible control plane for PGuard-enabled inference.
It does not load a second safety model or infer safety from prompt text.

## Request path

```text
OpenAI client
    -> /v1/chat/completions or /v1/responses
    -> request normalization
    -> backend adapter
    -> policy matcher and holdback
    -> protocol-specific output
    -> SQLite audit
```

The backend emits normalized text, usage, tool-call, and risk events. The Gateway
applies stage-aware rules to risk scores. Prefill termination produces no generated
text. Decode termination discards the configured holdback tail.

## Backend capability modes

- `native_sglang`: an SGLang service carrying PGuard metadata and native interrupt.
- `mock_native`: deterministic native-shaped risk events for local development.
- `hf_local`: query-only Qwen3-8B hidden-state scoring. It does not provide
  token-level response interruption.
- `proxy`: an OpenAI-compatible service without PGuard hidden-state access.

Health responses and the console display these modes explicitly. A proxy is never
reported as native PGuard.

## Modules

- `backend/app`: protocol models, runtime, orchestration, settings, errors.
- `backend/adapters`: mock, OpenAI-compatible, native SGLang metadata, and local HF.
- `backend/policy`: validation, compilation, matching, and active-policy state.
- `backend/streaming`: SSE parsing and bounded holdback.
- `backend/audit`: redaction, SQLite persistence, and aggregate metrics.
- `backend/evaluation`: CSV loaders, query-screening metrics, and background tasks.
- `frontend`: React/Vite observability console.

## Data boundaries

Runtime state is stored under `.runtime/` and is ignored by Git. Raw prompts and
responses are not persisted by default. The default audit record contains a SHA-256
prompt hash, policy outcome, risk events, token counts, and latency.
