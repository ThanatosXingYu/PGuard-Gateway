import type {
  BackendHealth,
  DatasetInfo,
  EvaluationTask,
  HistoryItem,
  PlaygroundResult,
  PolicyDocument,
  PolicySummary,
  RequestRecord,
} from "./types";
import { getSessionToken } from "../auth";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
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
    throw new ApiError(message, response.status, code);
  }
  return (await response.json()) as T;
}

export const api = {
  health: () => request<{ gateway: string; backend: BackendHealth }>("/api/health"),
  backends: () => request<{ backends: BackendHealth[]; default_backend: string }>("/api/backends"),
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
  taxonomy: () =>
    request<{ dimensions: Array<{ name: string; categories: string[] }> }>("/api/taxonomy"),
  datasets: () =>
    request<{ scope: string; scope_note: string; datasets: DatasetInfo[] }>("/api/evaluations/datasets"),
  evaluations: (params = "") => request<{ items: EvaluationTask[]; total: number; limit: number; offset: number }>(`/api/evaluations${params}`),
  evaluation: (id: string) => request<EvaluationTask>(`/api/evaluations/${id}`),
  startEvaluation: (payload: Record<string, unknown>) =>
    request<EvaluationTask>("/api/evaluations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  chat: (payload: Record<string, unknown>) =>
    request<PlaygroundResult>("/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  responses: async (payload: Record<string, unknown>): Promise<PlaygroundResult> => {
    const response = await request<Record<string, any>>("/v1/responses", {
      method: "POST",
      body: JSON.stringify(payload),
    });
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
      pguard: {
        ...response.pguard,
        status: response.status,
      },
    };
  },
};

export async function streamChat(
  payload: Record<string, unknown>,
  onChunk: (text: string) => void,
  onRisk: (event: Record<string, unknown>) => void,
): Promise<PlaygroundResult> {
  const response = await fetch(`${API_BASE}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(getSessionToken() ? { Authorization: `Bearer ${getSessionToken()}` } : {}),
    },
    body: JSON.stringify({ ...payload, stream: true }),
  });
  if (!response.ok || !response.body) {
    if (response.status === 401) window.dispatchEvent(new Event("pguard:unauthorized"));
    throw new ApiError(`Streaming request failed with status ${response.status}`, response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  const risks: Record<string, unknown>[] = [];
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      let event = "message";
      const dataLines: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
      const data = dataLines.join("\n");
      if (!data || data === "[DONE]") continue;
      const parsed = JSON.parse(data);
      if (event === "pguard.risk") {
        risks.push(parsed);
        onRisk(parsed);
      } else {
        const delta = parsed?.choices?.[0]?.delta?.content ?? "";
        if (delta) {
          text += delta;
          onChunk(delta);
        }
      }
    }
    if (done) break;
  }
  return {
    id: "stream",
    object: "chat.completion",
    model: String(payload.model ?? ""),
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    pguard: {
      request_id: "stream",
      status: risks.some((risk) => risk.action === "terminate") ? "blocked" : "completed",
      action: String(risks.at(-1)?.action ?? "allowed"),
      category: risks.at(-1)?.category as string | null,
      score: risks.at(-1)?.score as number | null,
    },
  };
}

export async function streamResponses(
  payload: Record<string, unknown>,
  onChunk: (text: string) => void,
  onRisk: (event: Record<string, unknown>) => void,
): Promise<PlaygroundResult> {
  const response = await fetch(`${API_BASE}/v1/responses`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(getSessionToken() ? { Authorization: `Bearer ${getSessionToken()}` } : {}),
    },
    body: JSON.stringify({ ...payload, stream: true }),
  });
  if (!response.ok || !response.body) {
    if (response.status === 401) window.dispatchEvent(new Event("pguard:unauthorized"));
    throw new ApiError(`Streaming request failed with status ${response.status}`, response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let completed: Record<string, any> | null = null;
  const risks: Record<string, unknown>[] = [];
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      let event = "message";
      const dataLines: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
      const data = dataLines.join("\n");
      if (!data) continue;
      const parsed = JSON.parse(data);
      if (event === "pguard.risk") {
        risks.push(parsed);
        onRisk(parsed);
      } else if (event === "response.output_text.delta") {
        const delta = String(parsed.delta ?? "");
        if (delta) {
          text += delta;
          onChunk(delta);
        }
      } else if (event === "response.completed") {
        completed = parsed.response ?? null;
      }
    }
    if (done) break;
  }
  const pguard = completed?.pguard ?? risks.at(-1) ?? {};
  return {
    id: completed?.id ?? "stream",
    object: "response",
    model: String(payload.model ?? ""),
    choices: [{
      index: 0,
      message: { role: "assistant", content: completed?.output_text ?? text },
      finish_reason: completed?.status === "incomplete" ? "safety" : "stop",
    }],
    usage: {
      prompt_tokens: completed?.usage?.input_tokens ?? 0,
      completion_tokens: completed?.usage?.output_tokens ?? 0,
      total_tokens: completed?.usage?.total_tokens ?? 0,
    },
    pguard: {
      request_id: String(pguard.request_id ?? "stream"),
      status: String(completed?.status ?? (risks.some((risk) => risk.action === "terminate") ? "blocked" : "completed")),
      action: String(pguard.action ?? "allowed"),
      stage: pguard.stage as string | null,
      category: pguard.category as string | null,
      score: pguard.score as number | null,
      threshold: pguard.threshold as number | null,
      first_hit_token: pguard.first_hit_token as number | null,
      message: pguard.message as string | null,
    },
  };
}
