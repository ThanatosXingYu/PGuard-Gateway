# API

PGuard Gateway exposes OpenAI-compatible inference endpoints and a management API.

## Inference

`GET /v1/models` lists the model bound to the calling application key.

`POST /v1/chat/completions` accepts standard chat fields plus the optional `pguard`
object. Administrator sessions can select a backend and policy. Application keys
use server-owned bindings and reject routing overrides. Streaming uses standard chat chunks and optional
`event: pguard.risk` records.

`POST /v1/responses` accepts `input`, `instructions`, `stream`, and the same
`pguard` extension. Streaming emits `response.created`,
`response.output_text.delta`, optional `pguard.risk`, and `response.completed`.

Prefill termination emits no generated text. Decode termination discards the configured
holdback tail before ending the stream. Earlier chunks already sent to the client remain visible.
The `pguard` result identifies the policy, action, stage and released chunk count.
`pguard.protection` includes the policy digest, input and output check status,
scored batch counts, fragment coverage and final reason. Bound requests stop
when a required check cannot be verified or a tool call appears.
The workbench selects `default` or `strict-demo` for each request. Its no-protection comparison
uses `playground-unprotected`, available to signed-in console users in development.

`X-Request-ID` is allocated at ingress. For admitted inference requests,
`GET /v1/requests/{request_id}` returns the terminal outcome and evidence to
the same application key. Administrators can use `/api/requests/{request_id}`.
Both streaming protocols return `event: error` with `error.request_id`
for execution failures. Policies that stop a reply also record the reason.

## Management

```text
GET    /api/health
GET    /api/applications
POST   /api/applications
DELETE /api/applications/{id}
GET    /api/playground/sample
GET    /api/playground/samples
GET    /api/backends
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
GET    /api/requests/{id}
GET    /api/metrics/overview
GET    /api/evaluations/datasets
GET    /api/evaluations
POST   /api/evaluations
GET    /api/evaluations/{id}
GET    /api/evaluations/{id}/export.csv
```

Errors use the OpenAI envelope with stable codes such as `backend_not_found` and
`policy_not_found`.
