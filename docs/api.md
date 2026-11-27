# API

PGuard Gateway exposes OpenAI-compatible inference endpoints and a management API.

## Inference

`GET /v1/models` lists configured models and capability flags.

`POST /v1/chat/completions` accepts standard chat fields plus the optional `pguard`
object. `pguard.backend`, `pguard.policy`, and `pguard.debug_events` select routing
and risk visibility. Streaming uses standard chat chunks and optional
`event: pguard.risk` records.

`POST /v1/responses` accepts `input`, `instructions`, tools, `stream`, and the same
`pguard` extension. Streaming emits `response.created`,
`response.output_text.delta`, optional `pguard.risk`, and `response.completed`.

Prefill termination emits no generated text. Decode termination discards the configured
holdback tail before ending the stream. Earlier chunks already sent to the client remain visible.
The `pguard` result identifies the applied policy, action, stage and number of released text chunks.
The workbench selects `default` or `strict-demo` for each request. Its no-protection comparison
uses `playground-unprotected`, available to signed-in console users. Upstream service policies still apply.

## Management

```text
GET    /api/health
GET    /api/playground/sample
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
