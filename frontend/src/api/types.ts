export type BackendMode = "native_sglang" | "mock_native" | "hf_local" | "proxy";

export type BackendHealth = {
  backend_id: string;
  label: string;
  type: string;
  status: "ok" | "unreachable" | "not_configured" | "error" | "unchecked";
  managed?: boolean;
  base_url?: string | null;
  has_key?: boolean;
  mode: BackendMode;
  model?: string | null;
  variant?: string | null;
  guard_head?: string | null;
  guard_logits: boolean;
  native_streaming: boolean;
  interrupt_policy: boolean;
  query_scoring: boolean;
  capabilities: Record<string, boolean>;
  detail?: string | null;
  checked_at?: string | null;
};

export type RiskEvent = {
  type?: "risk";
  request_id?: string;
  stage: "prefill" | "decode";
  token_index: number;
  category: string;
  score: number;
  threshold?: number;
  action?: string;
  policy_id?: string;
  rule_id?: string;
  message?: string;
  timestamp?: string;
};

export type RequestRecord = {
  request_id: string;
  created_at: string;
  protocol: string;
  model: string;
  backend_id: string;
  policy_id: string;
  mode: string;
  prompt_hash: string;
  stage?: string | null;
  category?: string | null;
  score?: number | null;
  threshold?: number | null;
  action?: string | null;
  first_hit_token?: number | null;
  input_tokens: number;
  output_tokens: number;
  sent_tokens: number;
  ttft_ms?: number | null;
  tpot_ms?: number | null;
  total_ms?: number | null;
  status: string;
  risk_events: RiskEvent[];
  raw_prompt?: string | null;
  raw_response?: string | null;
};

export type PolicySummary = {
  id: string;
  name: string;
  description: string;
  version: number;
  mode: string;
  enabled: boolean;
  active: boolean;
  rule_count: number;
};

export type PolicyRule = {
  id: string;
  stage: "prefill" | "decode";
  category: string;
  threshold: number;
  action: string;
  message: string;
  enabled: boolean;
  native_interrupt: boolean;
};

export type PolicyDocument = {
  version: 1;
  id: string;
  name: string;
  description: string;
  mode: "gateway_dynamic" | "native_interrupt_and_gateway";
  enabled: boolean;
  defaults: {
    query: { action: string; holdback_tokens?: number };
    response: { action: string; holdback_tokens: number };
  };
  rules: PolicyRule[];
};

export type DatasetInfo = {
  id: string;
  filename: string;
  available: boolean;
  expected_unsafe: boolean;
  sample_count: number | null;
};

export type EvaluationMetrics = {
  total: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
  false_positive_rate: number;
  miss_rate: number;
};

export type EvaluationTask = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  dataset: string;
  scope: string;
  created_at: string;
  completed_at?: string;
  progress: { completed: number; total: number };
  thresholds: number[];
  summary: Record<string, EvaluationMetrics>;
  error?: string;
  samples?: Array<{
    sample_id: string;
    expected_unsafe: boolean;
    score: number;
    category?: string | null;
    metadata: Record<string, string>;
  }>;
  top_misses?: Array<{
    sample_id: string;
    expected_unsafe: boolean;
    score: number;
    category?: string | null;
    metadata: Record<string, string>;
  }>;
};

export type PageInfo = {
  total: number;
  limit: number;
  offset: number;
};

export type HistoryItem = {
  request_id: string;
  created_at: string;
  protocol: string;
  model: string;
  backend_id: string;
  policy_id: string;
  mode: string;
  status: string;
  category?: string | null;
  score?: number | null;
  action?: string | null;
  first_hit_token?: number | null;
  total_ms?: number | null;
};

export type PlaygroundResult = {
  id: string;
  object: "chat.completion" | "response";
  model: string;
  choices: Array<{
    index: number;
    message: { role: string; content: string; tool_calls?: unknown };
    finish_reason: string;
  }>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  pguard: {
    request_id: string;
    policy_id?: string;
    sent_tokens?: number;
    status: string;
    action: string;
    stage?: string | null;
    category?: string | null;
    score?: number | null;
    threshold?: number | null;
    first_hit_token?: number | null;
    message?: string | null;
  };
};
