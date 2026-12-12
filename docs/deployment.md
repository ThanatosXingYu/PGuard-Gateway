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

## Docker production deployment

The repository includes `Dockerfile`, `compose.yaml`, `compose.gpu.yaml` and Nginx
same-origin routing.

1. Copy `.env.example` to `.env` and set the public port, timezone, model directory
   and guard device.
2. Install Qwen3Guard weights with `deploy/install-guard.ps1`. Weights remain outside
   the image and are mounted read-only from `models/downloaded/`.
3. Start the production stack:

```powershell
docker compose --profile guard up -d --build
```

For NVIDIA GPU:

```powershell
docker compose -f compose.yaml -f compose.gpu.yaml --profile guard up -d --build
```

4. Open the console and set the initial administrator password. Keep
   `PGUARD_AUTH_PASSWORD` empty for first-run setup.
5. Use `GET /health` through the console reverse proxy for container health checks.
   Runtime state is stored in the `pguard-data` volume.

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

## Small-team deployment

1. Deploy a single Uvicorn worker behind a TLS reverse proxy. Serve the built
   `frontend/dist` as an SPA on the same origin. Forward `/api` and `/v1` to Uvicorn,
   preserve `X-Request-ID`, and disable proxy buffering for SSE. Restrict access
   to the team network. Keep the runtime directory on persistent storage with
   permissions limited to the service account.
2. Set `PGUARD_DEPLOYMENT=production`. For first-run setup, leave
   `PGUARD_AUTH_PASSWORD` empty and complete the browser setup form with a password
   of at least 8 characters. Alternatively, inject `PGUARD_AUTH_PASSWORD` from the
   service secret store. `PGUARD_API_KEY` and the no-protection comparison are
   development-only.
3. Copy `configs/gateway.yaml` to a deployment-owned file and use
   `PGUARD_GATEWAY_CONFIG` to load it. Set `allowed_model_urls` to the exact
   approved base URLs. Approved remote addresses use HTTPS. For an explicitly
   approved local HTTP model, enter its literal loopback address and port, for
   example `http://127.0.0.1:11434/v1`. Use trusted DNS and enforce the destination
   policy at the network boundary. Discovery, checks, and inference use the same
   allowlist, with redirects and proxy environment variables disabled.
4. Enable a real scoring model, run **Verify scoring capabilities** under Model capabilities in Model management,
   and require verified input, output, and gateway interruption before issuing
   a production key. Enter the production backend ID, backend model ID, and
   policy ID in the deployment record. Confirm a missing score stops output.
5. Log in as administrator. Send `POST /api/applications` with `name`,
   `backend_id`, `policy_id`, `scopes`, `expires_at` and
   `requests_per_minute`. Store the returned `key` in the application secret
   store. It is shown only in the issuance response. List lifecycle state with
   `GET /api/applications` and revoke with
   `DELETE /api/applications/{id}` plus a revoke reason. Expiring keys are
   highlighted in the console.
6. Configure `limits` for memory and GPU capacity. For a small single-GPU
   deployment, start with one inference slot and one evaluation slot. Eval
   jobs have their own admission limit. Use a separate GPU or backend for evals
   when the inference workload requires dedicated capacity.

The default `PGuard` / `123456` account is for the local development profile.

Production launch from the project root after installing the hashed runtime lock:

```bash
npm ci --prefix frontend
npm run build --prefix frontend
python -m pip install --require-hashes -r requirements.lock
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --workers 1
```

## Relay settings

Configure upstream format, proxy, request headers, output cap, request rates and
retry overrides in **Model management → Edit connection → Advanced model settings**.
The gateway forwards its request ID as the configured session header by default.
Supply `X-PGuard-Session-ID` for a stable conversation identifier.
The context budget uses UTF-8 bytes as a conservative input bound. Ollama also
receives `num_ctx` in tokens. Production proxy destinations require explicit
approval in the deployment allowlist.

**Settings → Relay and recovery** controls the gateway rate limit, time to first
output, total timeout, retry counts and intervals. The fallback pool tries the
selected model first, followed by eligible connections in descending priority.
Application keys retain their server-side model binding. Cooldown state survives
restarts. Use **Recover now** to make the next request eligible immediately.
Once a request has delivered content, the client controls whether to run it again.

Enable **Keep input and delivered output for new requests** to make text
available in administrator request details. Existing rows retain their original
capture state. List responses and application-key status lookups omit transcripts.

## Scoring and delivery contract

`native_sglang_pguard` must point to a service that emits PGuard
`meta_info.guard_logits`. The protected OpenAI-compatible adapter requires
an explicit `meta_info.stage` and a decode score vector attached to the same
SSE message as the text delta. Reports show unverified data when an upstream
service omits this evidence. A plain proxy cannot pass the required-score checks.

Use `PGUARD_HF_BACKBONE_PATH` and `PGUARD_HF_HEAD_PATH` to add the `local-hf`
backend. Install the Hugging Face runtime in a local GPU environment, include
the matching upstream `PGuard/train` directory on `PYTHONPATH`, and install
the AWQ runtime for an AWQ backbone. The local adapter generates bounded
greedy replies and computes guard scores against the generated prefix.
Use a deployment timeout that accommodates the first model load and warm up
the backend check before admitting traffic. This adapter uses full-prefix
recomputation, so record latency for the production hardware and request sizes.

Bound requests require input evidence and per-chunk output evidence. The
gateway keeps the configured holdback even after a fragment passes its check.
On a terminal rule or absent required evidence, it discards buffered fragments
and closes the upstream iterator. Protected requests reject tools before
generation and reject any unexpected upstream tool delta.
Action order is terminate, replace, escalate, review, flag, pass. Within an action,
excess over threshold, score and rule ID break ties. Audit stores every match
in a score batch and the final rule or failure reason.

Use `X-Request-ID` or the SSE error's `request_id` to look up the terminal
status. An audit write failure has a separate fallback record under
`audit-failures/` beside SQLite. Treat failure of both audit writes as an
operational incident and monitor the server logs.

## Verification

```powershell
.\temp\.venv\Scripts\python.exe -m pytest backend\tests -q
npm --prefix frontend run build
python scripts\smoke_test.py
python scripts\demo_requests.py
```

Real-model checks use a temporary runtime and isolated application keys.
Point `PYTHONPATH` to the project `backend` directory and the upstream
`PGuard/train` directory, then run:

```bash
python scripts/verify_real_scoring.py --backbone /models/Qwen3-8B-AWQ --head /models/PGuard-EMA-Qwen3-8B
```

The script covers normal release, input blocking, output interruption and
missing output evidence. It uses harmless prompts with test thresholds
that exercise each decision branch. The query evaluation report separately
counts unscored and failed rows, score coverage, threshold errors, policy
false blocks and missed blocks. Reported scoring overhead is available
only where the adapter measures it.
