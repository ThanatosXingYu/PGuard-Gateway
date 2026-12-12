<p align="right">
  <a href="./README.md"><img alt="简体中文" src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-README-555555?style=for-the-badge"></a>
  &nbsp;|&nbsp;
  <img alt="English" src="https://img.shields.io/badge/English-README-0969da?style=for-the-badge">
</p>

# PGuard Gateway

An OpenAI-compatible security gateway, runtime control plane and observability
console for large language model applications.

PGuard Gateway sits between applications and model services. It accepts OpenAI
Chat Completions, Responses and Anthropic Messages requests, then applies input
and output safety scoring, policy evaluation, streaming interruption, auditing
and runtime observability.

The project supports two primary safety paths:

1. **Hybrid scoring**: a cloud model such as DeepSeek generates the reply while
   a local Qwen3Guard-Stream worker scores input and output.
2. **PGuard-native or local scoring**: a PGuard-enabled or local scoring backend
   supplies model-side risk signals for gateway policy evaluation.

A plain proxy connection is never presented as protected. If the scorer required
by Basic or Strict protection is unavailable, the gateway fails explicitly
instead of silently passing the request.

## Background

Cloud model APIs generally expose generated text but not internal
representations, risk scores or token-level safety decisions. Availability of a
model endpoint does not answer operational questions such as:

- Which prompts were blocked before reaching the model?
- Which streamed replies were interrupted?
- What category, score, action and policy version were recorded?
- Which model generated the reply and which model scored it?
- Can the system prove that a request was checked rather than merely proxied?

PGuard Gateway provides a consistent protocol, event, policy and audit model
while keeping reply generation and safety scoring explicitly separate.

## Scope

PGuard Gateway is a control plane and protocol gateway. It is not a new
foundation model and does not guarantee that every model output is safe.

It provides:

- OpenAI-compatible protocol conversion and routing.
- Input scoring, rule matching and optional pre-model blocking.
- Rolling output scoring, holdback and stream interruption.
- Health management for reply connections and local scoring workers.
- Request auditing with stage, category, score, action, model revision and latency.
- Policy editing, activation, evaluations and console visualization.

It does not:

- Train foundation models or safety classifiers.
- Fabricate risk scores for a plain proxy.
- Mark unscored traffic as protected.
- Replace application authorization, DLP or compliance controls.

## Architecture

```text
Application / OpenAI SDK
          │
          ▼
   PGuard Gateway :8000
          │
          ├── Input scoring
          │      └── Qwen3Guard Worker :8010
          │
          ├── Reply model
          │      └── DeepSeek / local model / PGuard-native backend
          │
          ├── Streaming output scoring and holdback
          │
          └── Policies, audit, evaluation and console
                              │
                              ▼
                    React Console :5173
```

### Hybrid external-guard flow

```text
Prompt
  → Qwen3Guard input scoring
  → if not terminated: call DeepSeek
  → streamed DeepSeek output
  → Qwen3Guard rolling-window output scoring
  → allow, record, replace or interrupt
```

### Native PGuard flow

A native SGLang or local scoring backend returns `guard_logits` or equivalent
risk events during generation. The gateway normalizes those signals and applies
application policy.

## Backend Modes

| Mode | Reply source | Scoring source | Protection |
|---|---|---|---|
| `external_guard` | Cloud or ordinary compatible model | Local Qwen3Guard worker | Input and streaming output policies |
| `native_sglang` | SGLang + PGuard | In-model guard signals | Native signals and gateway policy |
| `hf_local` | Local HF adapter | Local PGuard/HF scorer | Depends on adapter streaming support |
| `mock_native` | Deterministic demo model | Simulated native events | Offline demo and testing |
| `proxy` | Ordinary compatible service | None | Cannot enforce score-dependent rules |

Health output and the console expose the selected mode, scoring model, device,
revision and guard state.

## Applicable Scenarios

- Enterprise assistants, customer support bots and internal knowledge systems.
- Safety and policy enforcement in front of DeepSeek or another compatible API.
- Applications that require prompt blocking, streaming interruption and auditability.
- Security evaluation environments comparing No protection, Basic and Strict.
- Local Qwen3Guard or PGuard-native model safety research.
- Offline demonstrations, regression tests and policy validation.

## Capabilities

- Streaming and non-streaming `/v1/chat/completions` and `/v1/responses`.
- `/v1/messages` Anthropic Messages compatibility.
- Prompt scoring before reply-model invocation.
- Rolling output windows, re-tokenization, holdback and generation termination.
- Output safety scoring is disabled by default, configurable as a system default and overridable per Playground run. Input scoring and pre-model blocking remain active when it is off.
- Policy actions: `pass`, `flag`, `review`, `terminate`, `replace`, `escalate`.
- Audit records with policy, stage, category, score, action, guard model, revision and latency.
- Qwen3Guard installation, checksum verification, worker health and CPU/GPU status.
- Persistent console login, model management, policy governance and evaluations.
- Cancelable playground requests and verified jailbreak test classes.

## Quick Start

### Requirements

- PowerShell 7 or Windows PowerShell 5.1.
- Python 3.11+.
- Node.js 20+.
- A compatible NVIDIA driver and CUDA environment for local GPU inference.

### Start the demo

```powershell
.\deploy\local-gateway.ps1
```

Default endpoints:

- Console: `http://127.0.0.1:5173`
- Gateway: `http://127.0.0.1:8000`

The default `mock-native` backend works without model weights and exercises the
full protocol, policy, streaming and audit path.

### Install the local scoring model

```powershell
.\deploy\install-guard.ps1
```

Using a local proxy:

```powershell
.\deploy\install-guard.ps1 -Proxy "http://127.0.0.1:7897"
```

The installer creates an isolated guard environment, installs a compatible
PyTorch build, downloads the pinned Qwen3Guard revision, verifies file sizes and
SHA256 hashes, and stores weights under Git-ignored `models/downloaded/`.

Without a valid scorer, demo mode and unprotected proxy requests remain
available, while Basic and Strict protection fail explicitly.

### Configure a reply model

Open Model management in the console and add an OpenAI Chat, Responses,
Anthropic or Ollama-compatible connection. API keys are stored only in the local
encrypted runtime configuration and are never committed.

When Qwen3Guard is ready, ordinary proxy connections are composed into
`external_guard` mode.

## API Example

```powershell
curl.exe http://127.0.0.1:8000/v1/responses `
  -H "Authorization: Bearer <PGUARD_API_KEY>" `
  -H "Content-Type: application/json" `
  -d '{"model":"deepseek-flash","input":"Briefly explain prompt injection."}'
```

See [docs/api.md](docs/api.md) for protocol details.

## Configuration

- `configs/gateway.yaml`: ports, limits, defaults and external-guard entry.
- `configs/backends.yaml`: deployment-defined model backends.
- `configs/guard.yaml`: Qwen3Guard service, runtime and category mapping.
- `configs/qwen3guard-model.yaml`: pinned revision, files, sizes, SHA256, license and mirrors.
- `configs/policy.*.yaml`: rules, thresholds and actions.

See `.env.example` for environment overrides.

## Security Boundaries

- Change the default credentials and use HTTPS before exposing the console.
- Never commit API keys, logs, screenshots or command history containing credentials.
- A plain `proxy` cannot enforce score-dependent policy rules.
- Safe/Controversial/Unsafe to 0-1 mappings are calibration values, not probabilities.
- Automated scoring does not replace human review, authorization or compliance.
- Model weights, `.runtime/`, `temp/` and local environments are excluded from Git.

## Verification

```powershell
.\temp\.venv\Scripts\python -m pytest backend/tests
npm --prefix frontend run build
```

Tests cover protocol forwarding, hybrid routing, prompt blocking, streaming
interruption, unavailable scorers, category mapping, model manifests, console
state and disconnect auditing.

## Repository Layout

```text
backend/              FastAPI gateway, adapters, policy, audit and guard worker
frontend/             React/Vite console
configs/              Gateway, model, guard and policy configuration
deploy/               Local launchers and model installer
docs/                 API, architecture, policy and deployment documentation
scripts/              Installation, evaluation and utility scripts
models/downloaded/    Local weights, ignored by Git
temp/                 Local environments, logs and scratch data, ignored by Git
```

## Documentation

- [Architecture](docs/architecture.md)
- [API](docs/api.md)
- [Policies](docs/policy.md)
- [Deployment](docs/deployment.md)

## License

PGuard Gateway is licensed under Apache-2.0. Third-party models and dependencies
retain their own licenses. The Qwen3Guard revision and license are recorded in
the model manifest.
