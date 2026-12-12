<p align="center">
  <img src="./frontend/public/pguard-mark.svg" width="104" height="104" alt="PGuard Gateway logo" />
</p>

<h1 align="center">PGuard Gateway</h1>

<p align="center">
  <strong>A security gateway, runtime control plane and observability console for LLM applications</strong>
</p>

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-Read-5B6662?style=flat-square" alt="简体中文" /></a>
  <a href="./README.en.md"><img src="https://img.shields.io/badge/English-Current-087A69?style=flat-square" alt="English" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square" alt="Python 3.11+" />
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/API-FastAPI-009688?style=flat-square" alt="FastAPI" />
  <img src="https://img.shields.io/badge/License-Apache--2.0-315F85?style=flat-square" alt="Apache-2.0" />
</p>

---

PGuard Gateway sits between applications and model services. It accepts OpenAI Chat Completions, Responses and Anthropic Messages requests, then applies input scoring, output scoring, policy evaluation, stream interruption, request auditing and runtime observability.

In hybrid mode, a cloud model such as DeepSeek generates the reply while a local Qwen3Guard-Stream worker scores input and output. PGuard Gateway handles routing, holdback, policy enforcement and auditing. A plain proxy is never presented as protected, and Basic or Strict protection fails explicitly when the scorer is unavailable.

## Contents

| Understand the project | Deploy and operate |
|---|---|
| [Background](#background) | [Quick Start](#quick-start) |
| [Scope](#scope) | [Configure a Reply Model](#configure-a-reply-model) |
| [Capabilities](#capabilities) | [API Example](#api-example) |
| [How It Works](#how-it-works) | [Configuration](#configuration) |
| [Backend Modes](#backend-modes) | [Security Boundaries](#security-boundaries) |
| [Applicable Scenarios](#applicable-scenarios) | [Benchmark](#benchmark) |
| [Repository Layout](#repository-layout) | [Verification](#verification) |

## Background

Cloud model APIs generally expose generated text but not risk categories, policy evidence or a complete request-level audit trail. Model availability alone does not answer operational questions such as:

- Which prompts were blocked before reaching the reply model?
- Which streamed replies were interrupted during generation?
- What category, score, action and policy version were recorded?
- Did the request use a reply model, a scoring model, or both?
- Can the system prove that a request was checked rather than merely proxied?

PGuard Gateway addresses these questions through protocol normalization, scoring events, policy enforcement and audit records while keeping reply generation and safety scoring explicitly separate.

## Scope

PGuard Gateway is a control plane and protocol gateway. It is not a foundation model and does not replace human review, application authorization or compliance controls.

**It provides:**

- OpenAI-compatible protocol conversion, model routing and streaming forwarding.
- Input scoring, rule matching and optional pre-model blocking.
- Rolling output scoring, holdback, replacement and stream interruption.
- Health management for reply models, scoring models and guard workers.
- Request auditing with stage, category, score, action, model revision and latency.
- Policy editing, activation, evaluations and console visualization.

**It does not:**

- Train foundation models or safety classifiers.
- Fabricate risk scores for a plain proxy.
- Mark unscored traffic as protected.
- Replace application authorization, DLP or compliance controls.

## Capabilities

| Area | Description |
|---|---|
| Compatible APIs | `/v1/chat/completions`, `/v1/responses`, `/v1/messages` |
| Input safety | Input scoring and policy evaluation before the reply model |
| Output safety | Rolling-window scoring, holdback, replacement and interruption |
| Dual-model flow | A cloud reply model and a local Qwen3Guard scorer |
| Policy actions | `pass`, `flag`, `review`, `terminate`, `replace`, `escalate` |
| Auditing | Model, stage, category, score, action, revision and latency |
| Model installation | Pinned revision, SHA256 verification, resume and CPU/GPU state |
| Application access | Optional model binding, scopes, expiry, unlimited-by-default quota, usage and rotation |
| Console | Persistent login, models, policies, evaluations, audit and playground |
| Custom evaluations | CSV/JSON import, label preview, saved reuse and deletion |
| Audit operations | Bulk CSV/JSON export, live follow and locally saved filter views |
| Usage analysis | Tokens, cost, failures and quota by model, key and date |
| Health history | 24-hour availability, latency, failure reasons and recoveries |
| Test samples | Benign controls, privacy boundaries and verified jailbreak classes |
| Operations | Public health check, versioned database migrations and reproducible locks |

Output safety scoring is disabled by default. It can be configured as a system default and overridden per Playground run. When disabled, input scoring and pre-model blocking remain active while both the UI and audit record explicitly report that output was not checked.

## How It Works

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
          └── Policies, audit, evaluation and React console :5173
```

### Hybrid scoring flow

```text
Prompt
  → Qwen3Guard input scoring
  → if not terminated: call DeepSeek
  → streamed DeepSeek output
  → Qwen3Guard rolling-window output scoring
  → allow, record, replace or interrupt
```

### Native PGuard flow

A native SGLang or local scoring backend returns `guard_logits` or equivalent risk events during generation. The gateway normalizes those signals and applies application policy.

## Backend Modes

| Mode | Reply source | Scoring source | Protection |
|---|---|---|---|
| `external_guard` | Cloud or compatible model | Local Qwen3Guard worker | Input and streaming output policies |
| `native_sglang` | SGLang + PGuard | In-model guard signals | Native signals and gateway policy |
| `hf_local` | Local HF adapter | Local PGuard/HF scorer | Depends on adapter streaming support |
| `mock_native` | Deterministic demo model | Simulated native events | Offline demo and testing |
| `proxy` | Ordinary compatible service | None | Cannot enforce score-dependent rules |

## Applicable Scenarios

- Enterprise assistants, customer support bots and internal knowledge systems.
- A safety layer in front of DeepSeek, compatible APIs or local models.
- LLM applications requiring prompt blocking, stream interruption and auditability.
- Security evaluation environments comparing No protection, Basic and Strict.
- Local Qwen3Guard or PGuard-native model safety research.
- Offline demonstrations, regression tests and policy validation.

## Benchmark

The project was evaluated on 200 JailbreakBench samples against the real DeepSeek reply, local Qwen3Guard scoring and Gateway policy path. The calibrated operating point reached **93.0% recall, 10.0% false-positive rate and 0.916 F1**. On the RTX 4060 Laptop target environment, Guard input scoring had an 888.1 ms P50.

[Read the full benchmark report](docs/evaluation/2026-12-12-real-deepseek-qwen3guard.md)

## Quick Start

### Recommended: Docker Compose production deployment

Requirements:

- Docker Engine or Docker Desktop.
- Docker Compose v2.
- At least 4 GB of memory; 8 GB or more is recommended for local Qwen3Guard.
- GPU inference requires NVIDIA drivers, NVIDIA Container Toolkit and a CUDA container runtime.

1. Prepare the environment file:

```powershell
Copy-Item .env.example .env
```

Review at least:

```dotenv
PGUARD_HTTP_PORT=8080
PGUARD_MODEL_DIR=./models/downloaded
PGUARD_TIMEZONE_OFFSET_HOURS=8
PGUARD_GUARD_DEVICE=cpu
PGUARD_GUARD_DTYPE=auto
PGUARD_AUTH_PASSWORD=
```

Leave `PGUARD_AUTH_PASSWORD` empty for a new deployment. The system does not generate or accept a shared default password. The first console visit requires administrator password setup.

2. Prepare the local scoring model:

```powershell
.\deploy\install-guard.ps1
```

Using a proxy:

```powershell
.\deploy\install-guard.ps1 -Proxy "http://127.0.0.1:7897"
```

The installer verifies the pinned revision, file sizes and SHA256 hashes and stores weights under Git-ignored `models/downloaded/`. Docker mounts this directory read-only; model weights are never baked into the image.

3. Start the complete production stack:

```powershell
docker compose --profile guard up -d --build
```

Set `PGUARD_GUARD_DEVICE=cpu` in `.env` when running Qwen3Guard on CPU.

For NVIDIA GPU inference:

```powershell
docker compose -f compose.yaml -f compose.gpu.yaml --profile guard up -d --build
```

Without a scoring model, the gateway and console still start:

```powershell
docker compose up -d --build
```

Ordinary proxy and demo modes remain available, while Basic and Strict protection explicitly report that the scorer is unavailable.

4. First access:

Open `http://localhost:8080`. The first visit shows only the administrator password setup page and requires the same password twice. The minimum length is 8 characters, with no uppercase, digit or symbol composition rule. A login session is created only after setup.

5. Verify:

```powershell
Invoke-RestMethod http://localhost:8080/health
docker compose ps
```

`/health` is public and read-only and does not expose keys, model endpoints or audit data.

6. Persistence and cleanup:

- Audit data, settings, policy state and authentication state live in the `pguard-data` volume.
- Upgrading images keeps the volume.
- `docker compose down` stops containers but keeps data.
- `docker compose down -v` deletes the volume and is only appropriate when the data is no longer needed.

### Configure a reply model

After the first login, open Model management and add an OpenAI Chat, Responses, Anthropic or Ollama-compatible connection.

- Service keys are stored in encrypted local runtime configuration.
- Keys are hidden by default and can be revealed or replaced on demand.
- API keys are never written to source, logs or Git.
- Once Qwen3Guard is ready, ordinary proxy connections can run in `external_guard` mode.
- Production deployments must explicitly approve model endpoints in `allowed_model_urls`.
- Set input and output prices in advanced model settings to calculate estimated model cost on the Usage & cost page.

New application keys allow all configured models and have no per-minute limit by default. A single model, protocol scopes, expiry and per-minute quota can be selected when a stricter boundary is required.

### Without Docker

Install backend dependencies from the SHA256-hashed lock file:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python -m pip install --require-hashes -r requirements.lock
npm ci --prefix frontend
npm run build --prefix frontend
```

A non-Docker production deployment must:

- Set `PGUARD_DEPLOYMENT=production`.
- Configure `PGUARD_GATEWAY_CONFIG`, `PGUARD_RUNTIME_DIR` and the model endpoint allowlist.
- Use a reverse proxy for frontend assets and `/api/`, `/v1/` and `/health`.
- Leave `PGUARD_AUTH_PASSWORD` empty on first start and initialize it through the console.

Development and demo scripts under `deploy/` remain available but are not the production deployment path.

## API Example

```powershell
curl.exe http://127.0.0.1:8000/v1/responses `
  -H "Authorization: Bearer <PGUARD_API_KEY>" `
  -H "Content-Type: application/json" `
  -d '{"model":"deepseek-flash","input":"Briefly explain prompt injection."}'
```

See [docs/api.md](docs/api.md) for protocol details.

## Configuration

| File | Purpose |
|---|---|
| `configs/gateway.yaml` | Ports, limits, defaults and external-guard entry |
| `configs/backends.yaml` | Deployment-defined model backends |
| `configs/guard.yaml` | Qwen3Guard service, runtime and category mapping |
| `configs/qwen3guard-model.yaml` | Revision, files, sizes, SHA256, license and mirrors |
| `configs/policy.*.yaml` | Rules, thresholds and actions |
| `.env.example` | Environment overrides |
| `compose.yaml` | Production Gateway, Console and optional Guard orchestration |
| `requirements.lock` | Exact backend versions and SHA256 hashes |
| `requirements-guard.lock` | Exact scoring runtime versions and SHA256 hashes |

## Security Boundaries

- Change the default credentials and enable HTTPS before exposing the console.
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

Tests cover protocol forwarding, hybrid routing, prompt blocking, streaming interruption, unavailable scorers, category mapping, model manifests, console state and disconnect auditing.

## Repository Layout

```text
backend/              FastAPI gateway, adapters, policy, audit and Guard Worker
frontend/             React/Vite console and brand assets
configs/              Gateway, model, Guard and policy configuration
deploy/               Local launchers and model installer
Dockerfile            Multi-stage Gateway, Console and Guard images
compose.yaml          Production Docker orchestration
docs/                 API, architecture, policy and deployment documentation
scripts/              Installation, evaluation and utility scripts
requirements*.lock    Reproducible backend and Guard dependencies
models/downloaded/    Local weights, ignored by Git
temp/                 Local environments, logs and scratch data, ignored by Git
```

## Documentation

- [Architecture](docs/architecture.md)
- [API](docs/api.md)
- [Policies](docs/policy.md)
- [Deployment](docs/deployment.md)

## License

PGuard Gateway is licensed under Apache-2.0. Third-party models and dependencies retain their own licenses. The Qwen3Guard revision and license are recorded in the model manifest.
