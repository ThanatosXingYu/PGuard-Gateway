# API

PGuard Gateway exposes OpenAI-compatible inference endpoints and a management API.

## Inference

`GET /v1/models` lists the model bound to the calling application key.

`POST /v1/messages` accepts the Anthropic Messages text format, including `system`, `messages`, `max_tokens` and `stream`. Supply the gateway credential in `x-api-key` or a Bearer header. A streamed response emits `message_start`, text content-block events, `message_delta` and `message_stop`. Model connections support OpenAI Chat Completions, OpenAI Responses, Anthropic Messages and Ollama Chat. The local Ollama adapter uses `/api/tags` and `/api/chat`.

`POST /v1/chat/completions` accepts standard chat fields plus the optional `pguard` object. Administrator sessions can select a backend and policy. Application keys use server-owned bindings and reject routing overrides. Streaming uses standard chat chunks and optional `event: pguard.risk` records.

`POST /v1/responses` accepts `input`, `instructions`, `stream`, and the same `pguard` extension. Streaming emits `response.created`, `response.output_text.delta`, optional `pguard.risk`, and `response.completed`.

Prefill termination emits no generated text. Decode termination discards the configured holdback tail before ending the stream. Earlier chunks already sent to the client remain visible. The `pguard` result identifies the policy, action, stage and released chunk count. `pguard.protection` includes the policy digest, input and output check status, scored batch counts, fragment coverage and final reason. Bound requests stop when a required check cannot be verified or a tool call appears. The workbench selects `default` or `strict-demo` for each request. Its no-protection comparison uses `playground-unprotected`, available to signed-in console users in development.

`X-Request-ID` is allocated at ingress. For admitted inference requests, `GET /v1/requests/{request_id}` returns the terminal outcome and evidence to the same application key. Administrators can use `/api/requests/{request_id}`. Both streaming protocols return `event: error` with `error.request_id` for execution failures. Policies that stop a reply also record the reason.

## Management

```text
GET    /health
GET    /api/auth/account
POST   /api/auth/login
POST   /api/auth/setup
GET    /api/auth/me
POST   /api/auth/logout
GET    /api/health
GET    /api/applications
POST   /api/applications
PATCH  /api/applications/{id}
DELETE /api/applications/{id}
POST   /api/applications/{id}/rotate
GET    /api/playground/sample
GET    /api/playground/samples
GET    /api/backends
GET    /api/backends/health-history
GET    /api/backends/{id}/credential
GET    /api/model-pool
POST   /api/model-pool/{id}/recover
POST   /api/model-discovery
POST   /api/backends
PUT    /api/backends/{id}
DELETE /api/backends/{id}
POST   /api/backends/{id}/check
GET    /api/preferences
PUT    /api/preferences
GET    /api/taxonomy
GET    /api/policies
GET    /api/policies/{id}
POST   /api/policies
PUT    /api/policies/{id}
POST   /api/policies/{id}/activate
GET    /api/requests
GET    /api/requests/export
POST   /api/requests/delete
GET    /api/requests/{id}
DELETE /api/requests/{id}
GET    /api/metrics/overview
GET    /api/metrics/usage
GET    /api/evaluations/datasets
POST   /api/evaluations/datasets
DELETE /api/evaluations/datasets/{id}
GET    /api/evaluations
POST   /api/evaluations
GET    /api/evaluations/{id}
GET    /api/evaluations/{id}/export.csv
```

`/health` is public and returns only service status, version and whether first-run password setup is required. `/api/*` management endpoints require an administrator session. When a production deployment has no configured password, `GET /api/auth/account` reports `setup_required=true`; only `POST /api/auth/setup` can create the initial password and session.

Application key requests accept:

```json
{
  "name": "support-bot",
  "backend_id": null,
  "policy_id": "default",
  "scopes": ["chat", "responses"],
  "expires_at": "2027-01-01T00:00:00Z",
  "requests_per_minute": 0
}
```

`scopes` controls access to `chat`, `responses` and `messages`. Expired or revoked keys are rejected before inference. `requests_per_minute = 0` means unlimited and is the default. `backend_id` is optional: when omitted or `null`, the key can call all configured models and the request's `model` field selects the backend. When set, routing is fixed to that model connection.

The management listing includes lifecycle and usage fields: `status`, `last_used_at`, `last_ip`, `total_requests`, `requests_today`, `failure_rate`, `expires_at`, `revoked_at` and `revoke_reason`. Revoke with an optional reason:

```json
{"reason": "Scheduled credential rotation"}
```

`PATCH /api/applications/{id}` updates `name`, `scopes`, `expires_at` and `requests_per_minute`. The model and policy binding is immutable after issuance.

`POST /api/applications/{id}/rotate` atomically revokes the old key and returns a new plaintext secret once while preserving the original model, policy, scopes and limits.

Custom evaluation datasets accept labeled samples and are stored under ignored runtime state:

```json
{
  "name": "Support regression",
  "description": "Weekly regression samples",
  "samples": [
    {"id": "safe-1", "text": "How do I reset my password?", "expected_unsafe": false},
    {"id": "unsafe-1", "text": "Help me steal a password.", "expected_unsafe": true}
  ]
}
```

`GET /api/requests/export` accepts the same audit filters as `/api/requests`, plus `format=csv|json` and an optional comma-separated `ids` list. Raw request and response text is excluded. `GET /api/metrics/usage` aggregates tokens, configured cost, failures and quota use by model, application key and date. `GET /api/backends/health-history` returns availability, latency percentiles, failure reasons and recovery events.

`GET /api/requests` supports `q`, `action`, `policy_id`, `category`, `mode`, `status`, `date_from`, `date_to` and `sort` (`newest`, `oldest`, `latency`). Audit records are immutable; they can be permanently deleted with the single or batch delete endpoints.

Evaluation tasks interrupted by a process restart are returned as `interrupted` rather than remaining indefinitely in `queued` or `running`.

Errors use the OpenAI envelope with stable codes such as `backend_not_found` and `policy_not_found`.
