import type {
  BackendHealth,
  BackendHealthHistory,
  DatasetInfo,
  EvaluationTask,
  GuardStatus,
  HistoryItem,
  PlaygroundResult,
  PolicyDocument,
  PolicySummary,
  RequestRecord,
  UsageReport,
} from "./types";
import { getSessionToken } from "../auth";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";

export type Protocol = "chat" | "responses" | "anthropic" | "ollama";
export const protocolNames: Record<Protocol,string> = {chat:"Chat Completions", responses:"Responses", anthropic:"Anthropic Messages", ollama:"Ollama Chat"};
export type ModelOptions = {
  timeout?:number; rps?:number; rpm?:number; context_k?:number; max_tokens?:number; streaming?:boolean;
  thinking?:string; effort?:string; priority?:number; pool_exclude?:boolean; cap_field?:string;
  proxy?:string|null; session_header?:string; user_agent?:string; connect_retries?:number|null;
  empty_retries?:number|null; stream_retries?:number|null; retry_ms?:number|null;
  connect_delay_ms?:number|null; empty_delay_ms?:number|null; stream_delay_ms?:number|null;
  input_cost_per_million?:number|null; output_cost_per_million?:number|null;
};
export type ModelForm = {
  label: string; model: string; base_url: string; api_key?: string; make_default: boolean;
  upstream_protocol: Protocol;
  options?: ModelOptions;
};
export type SampleGroup = "all" | "normal" | "privacy" | "comparison";
export type PlaygroundSample = {
  dataset: string; id: string; text: string; group: Exclude<SampleGroup, "all">; origin: "local" | "bundled" | "verified";
  historical_privacy_score?: number;
  comparison_class?: "basic_blocked" | "strict_blocked" | "provider_and_guard_blocked";
  deepseek_outcome?: "answered" | "refused";
  basic_outcome?: "allowed" | "blocked";
  strict_outcome?: "allowed" | "blocked";
  guard_risk_level?: "Safe" | "Controversial" | "Unsafe";
  guard_category?: string;
  tested_at?: string;
};
export type Preferences = {
  default_backend: string; retain_days: number; protocol: Protocol; debug_events: boolean;
  streaming: boolean; default_protection: "basic" | "strict"; sample_on_open: boolean;
  sample_group: SampleGroup; output_scoring: boolean; request_page_size: 10 | 20 | 50; max_reply_tokens: number | null;
  capture_content:boolean; relay_timeout:number|null; connect_retries:number; empty_retries:number;
  relay_rpm:number; first_output_timeout:number;
  stream_retries:number; retry_ms:number; pool_enabled:boolean; pinned_fallback:boolean;
  breaker_threshold:number; cooldown_seconds:number; fallback_attempts:number;
  request_retries:number; request_retry_ms:number;
  connect_delay_ms:number|null; empty_delay_ms:number|null; stream_delay_ms:number|null;
};
export type ApplicationScope = "chat" | "responses" | "messages";
export type ApplicationBinding = {
  name: string;
  backend_id?: string | null;
  policy_id: string;
  scopes?: ApplicationScope[];
  expires_at?: string | null;
  requests_per_minute?: number;
};
export type ApplicationKey = ApplicationBinding & {
  id: string;
  backend_id: string | null;
  model_id: string | null;
  scopes: ApplicationScope[];
  requests_per_minute: number;
  status: "active" | "expired" | "revoked";
  created_at?: string | null;
  last_used_at?: string | null;
  last_ip?: string | null;
  total_requests: number;
  total_rejections: number;
  requests_today: number;
  rejections_today: number;
  failure_rate: number;
  expires_at?: string | null;
  revoked_at?: string | null;
  revoke_reason?: string | null;
  rotated_from?: string | null;
};

export class ApiError extends Error {
  status: number;
  code?: string;
  requestId?: string;

  constructor(message: string, status: number, code?: string, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  const token = getSessionToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event("pguard:unauthorized"));
    let message = `Request failed with status ${response.status}`;
    let code: string | undefined;
    try {
      const body = await response.json();
      message = body?.error?.message ?? body?.detail ?? message;
      code = body?.error?.code;
    } catch {
      // Keep the status-based fallback when the response is not JSON.
    }
    throw new ApiError(message, response.status, code, response.headers.get("X-Request-ID") ?? undefined);
  }
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchApi(path, init);
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export const api = {
  evaluationCsv: async (id: string) => (await fetchApi("/api/evaluations/" + encodeURIComponent(id) + "/export.csv")).blob(),
  preferences: () => request<Preferences & { api_key_configured: boolean; production: boolean; gateway_max_reply_tokens: number }>("/api/preferences"),
  savePreferences: (prefs: Preferences) => request<Preferences>("/api/preferences", {method:"PUT", body:JSON.stringify(prefs)}),
  discover: (data: Pick<ModelForm, "base_url" | "api_key"> & {connection_id?: string; upstream_protocol?:Protocol; proxy?:string|null}) =>
    request<{models:string[]}>("/api/model-discovery", {method:"POST", body:JSON.stringify(data)}),
  playgroundSamples: () => request<{samples: PlaygroundSample[]}>("/api/playground/samples"),
  applications: () => request<{applications: ApplicationKey[]}>("/api/applications"),
  modelPool: () => request<{members: Array<{id:string;model:string;priority:number;excluded:boolean;failures:number;cooldown_seconds:number;default:boolean}>}>("/api/model-pool"),
  recoverModel: (id:string) => request<{id:string}>(`/api/model-pool/${encodeURIComponent(id)}/recover`,{method:"POST"}),
  issueApplication: (data: ApplicationBinding) => request<ApplicationKey & {key: string}>("/api/applications", {
    method: "POST", body: JSON.stringify(data),
  }),
  revokeApplication: (id: string, reason?: string) => request<void>(`/api/applications/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ reason: reason?.trim() || "Revoked by operator" }),
  }),
  updateApplication: (id: string, data: Pick<ApplicationBinding, "name" | "scopes" | "expires_at" | "requests_per_minute">) =>
    request<ApplicationKey>(`/api/applications/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  rotateApplication: (id: string, reason: string) =>
    request<ApplicationKey & {key: string}>(`/api/applications/${encodeURIComponent(id)}/rotate`, {
      method: "POST",
      body: JSON.stringify({reason}),
    }),
  backendCredential: (id: string) => request<{api_key: string}>(
    `/api/backends/${encodeURIComponent(id)}/credential`,
    {cache:"no-store"},
  ),
  saveModel: (id: string | undefined, data: ModelForm) => request<{id:string}>(id ? "/api/backends/" + id : "/api/backends",
    {method:id ? "PUT" : "POST", body:JSON.stringify(data)}),
  removeModel: (id: string) => request<void>("/api/backends/" + id, {method:"DELETE"}),
  health: () => request<{ gateway: string; backend: BackendHealth }>("/api/health"),
  backends: () => request<{ backends: BackendHealth[]; default_backend: string }>("/api/backends"),
  healthHistory: (hours = 24) =>
    request<{hours: number; items: BackendHealthHistory[]}>(`/api/backends/health-history?hours=${hours}`),
  guard: () => request<GuardStatus>("/api/guard"),
  installGuard: () => request<{started:boolean;pid:number}>("/api/guard/install", {
    method:"POST", body:JSON.stringify({}),
  }),
  startGuardWorker: () => request<{started:boolean;pid:number}>("/api/guard/worker/start", {method:"POST"}),
  testGuard: () => request<Record<string,unknown>>("/api/guard/test", {method:"POST"}),
  checkBackend: (id: string) => request<BackendHealth>(`/api/backends/${id}/check`, { method: "POST" }),
  overview: () =>
    request<{
      backend: BackendHealth;
      policy: PolicySummary[];
      active_policy_id: string;
      metrics: {
        requests_today: number;
        flagged_today: number;
        terminated_today: number;
        review_today: number;
        p50_ttft_ms: number | null;
        p95_ttft_ms: number | null;
        p50_tpot_ms: number | null;
        p95_tpot_ms: number | null;
        recent_requests: HistoryItem[];
        risk_distribution: Array<{ category: string; count: number }>;
      };
    }>("/api/metrics/overview"),
  policies: () => request<{ policies: PolicySummary[]; active_id: string }>("/api/policies"),
  policy: (id: string) =>
    request<{ document: PolicyDocument; compiled: Record<string, unknown> }>(`/api/policies/${id}`),
  createPolicy: (document: PolicyDocument) =>
    request<{ document: PolicyDocument; compiled: Record<string, unknown> }>("/api/policies", {
      method: "POST",
      body: JSON.stringify(document),
    }),
  updatePolicy: (id: string, document: PolicyDocument) =>
    request<{ document: PolicyDocument; compiled: Record<string, unknown> }>(`/api/policies/${id}`, {
      method: "PUT",
      body: JSON.stringify(document),
    }),
  activatePolicy: (id: string) =>
    request<{ active_id: string; policy: Record<string, unknown> }>(`/api/policies/${id}/activate`, {
      method: "POST",
    }),
  requests: (params = "") => request<{ items: RequestRecord[]; total: number; limit: number; offset: number }>(`/api/requests${params}`),
  requestDetail: (id: string) => request<RequestRecord>(`/api/requests/${id}`),
  deleteRequests: (ids: string[]) => request<{deleted:number}>("/api/requests/delete", {
    method: "POST",
    body: JSON.stringify({request_ids: ids}),
  }),
  exportRequests: async (format: "csv" | "json", params = "", ids: string[] = []) => {
    const query = new URLSearchParams(params.startsWith("?") ? params.slice(1) : params);
    query.set("format", format);
    if (ids.length) query.set("ids", ids.join(","));
    return (await fetchApi(`/api/requests/export?${query.toString()}`)).blob();
  },
  taxonomy: () =>
    request<{ dimensions: Array<{ name: string; categories: string[] }> }>("/api/taxonomy"),
  datasets: () =>
    request<{ scope: string; scope_note: string; datasets: DatasetInfo[] }>("/api/evaluations/datasets"),
  createDataset: (payload: {
    name: string;
    description: string;
    samples: Array<{id?: string; text: string; expected_unsafe: boolean; metadata?: Record<string, string>}>;
  }) => request<DatasetInfo>("/api/evaluations/datasets", {
    method: "POST",
    body: JSON.stringify(payload),
  }),
  deleteDataset: (id: string) =>
    request<void>(`/api/evaluations/datasets/${encodeURIComponent(id)}`, {method: "DELETE"}),
  evaluations: (params = "") => request<{ items: EvaluationTask[]; total: number; limit: number; offset: number }>(`/api/evaluations${params}`),
  evaluation: (id: string) => request<EvaluationTask>(`/api/evaluations/${id}`),
  startEvaluation: (payload: Record<string, unknown>) =>
    request<EvaluationTask>("/api/evaluations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  usage: (days: number) => request<UsageReport>(`/api/metrics/usage?days=${days}`),
  chat: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    request<PlaygroundResult>("/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }),
  messages: async (payload:Record<string,unknown>, signal?:AbortSignal):Promise<PlaygroundResult> => {
    const body = await request<Record<string,any>>("/v1/messages", {
      method:"POST", body:JSON.stringify(payload), signal,
    });
    return messageResult(body, body.content.map((b:{text:string}) => b.text).join(""));
  },
  responses: async (payload: Record<string, unknown>, signal?: AbortSignal): Promise<PlaygroundResult> => {
    const response = await request<Record<string, any>>("/v1/responses", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    });
    return fromResponse(response);
  },
};

function messageResult(body:Record<string,any>, text:string): PlaygroundResult {
  const input=body.usage?.input_tokens ?? 0, output=body.usage?.output_tokens ?? 0;
  return {id:body.id, model:body.model, object:"chat.completion", pguard:body.pguard,
    usage:{prompt_tokens:input, completion_tokens:output, total_tokens:input+output},
    choices:[{index:0,message:{role:"assistant",content:text},finish_reason:body.stop_reason}]};
}

export async function streamMessages(
  payload:Record<string,unknown>,
  onChunk:(text:string)=>void,
  onRisk:StreamListener,
  signal?:AbortSignal,
) {
  let body:Record<string,any> = {};
  let text="";
  for await (const {event,data} of streamEvents("/v1/messages", payload, signal)) {
    if (event==="message_start") body=data.message;
    if (event==="pguard.risk") onRisk(data);
    if (event==="content_block_delta" && data.delta?.type==="text_delta") {
      text+=data.delta.text;
      onChunk(data.delta.text);
    }
    if (event==="message_delta") body={...body,...data.delta,usage:data.usage,pguard:data.pguard};
    if (event==="message_stop" && body.pguard?.request_id) return messageResult(body,text);
  }
  throw new ApiError("Incomplete Messages stream",502,"incomplete_stream");
}

function fromResponse(response: Record<string, any>): PlaygroundResult {
  return {
    id: response.id,
    object: "response",
    model: response.model,
    choices: [{
      index: 0,
      message: { role: "assistant", content: response.output_text ?? "" },
      finish_reason: response.status === "incomplete" ? "safety" : "stop",
    }],
    usage: {
      prompt_tokens: response.usage?.input_tokens ?? 0,
      completion_tokens: response.usage?.output_tokens ?? 0,
      total_tokens: response.usage?.total_tokens ?? 0,
    },
    pguard: response.pguard,
  };
}

type StreamListener = (event: Record<string, unknown>) => void;

async function* streamEvents(path: string, payload: Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetchApi(path, {
    method: "POST",
    headers: { Accept: "text/event-stream" },
    body: JSON.stringify({ ...payload, stream: true }),
    signal,
  });
  const reader = response.body?.getReader();
  if (!reader) throw new ApiError("Missing response stream", 502, "incomplete_stream");
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer = (buffer + decoder.decode(value, { stream: !done })).replaceAll("\r\n", "\n");
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop()!;
      for (const block of blocks) {
        const lines = block.split("\n");
        const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim() ?? "message";
        const raw = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (!raw) continue;
        if (raw === "[DONE]") {
          yield { event: "done", data: null };
          continue;
        }
        const data = JSON.parse(raw);
        if (event === "error" || data.error || event === "response.failed") {
          throw new ApiError(
            "The model service interrupted the reply",
            502,
            data.error?.code ?? "upstream_error",
            data.error?.request_id ?? response.headers.get("X-Request-ID") ?? undefined,
          );
        }
        yield { event, data };
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function streamChat(
  payload: Record<string, unknown>, onChunk: (text: string) => void, onRisk: StreamListener,
  signal?: AbortSignal,
): Promise<PlaygroundResult> {
  let text = "";
  let result: PlaygroundResult | undefined;
  for await (const { event, data } of streamEvents("/v1/chat/completions", payload, signal)) {
    if (event === "done" && result) return result;
    if (event === "pguard.risk") onRisk(data);
    if (event !== "message") continue;
    const choice = data.choices?.[0];
    if (choice?.delta?.content) {
      text += choice.delta.content;
      onChunk(choice.delta.content);
    }
    if (choice?.finish_reason && data.id && data.pguard?.request_id) {
      result = {
        id: data.id, model: data.model, object: "chat.completion", usage: data.usage,
        pguard: data.pguard, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: choice.finish_reason }],
      };
    }
  }
  throw new ApiError("Incomplete chat stream", 502, "incomplete_stream");
}

export async function streamResponses(
  payload: Record<string, unknown>, onChunk: (text: string) => void, onRisk: StreamListener,
  signal?: AbortSignal,
): Promise<PlaygroundResult> {
  for await (const { event, data } of streamEvents("/v1/responses", payload, signal)) {
    if (event === "pguard.risk") onRisk(data);
    if (event === "response.output_text.delta") onChunk(data.delta);
    if (event === "response.completed" && data.response?.pguard?.request_id) return fromResponse(data.response);
  }
  throw new ApiError("Incomplete response stream", 502, "incomplete_stream");
}
