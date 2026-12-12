export type BackendMode = "native_sglang" | "mock_native" | "hf_local" | "proxy" | "external_guard";
export type CheckStatus = "checked" | "not_checked" | "failed";
export type ProtectionEvidence = {
  required: boolean;
  enabled: boolean;
  output_scoring?: boolean;
  prefill: CheckStatus;
  decode: CheckStatus;
  verified_chunks: number;
  observed_chunks: number;
  discarded_chunks: number;
  reason?: string | null;
  guard?: {
    model?: string | null;
    revision?: string | null;
    events: Array<{
      stage: string;
      token_index: number;
      guard_model: string;
      risk_level?: string | null;
      native_category?: string | null;
      native_confidence?: number | null;
      category?: string | null;
      score?: number | null;
      action?: string | null;
      latency_ms?: number | null;
    }>;
  } | null;
};

export type BackendHealth = {
  backend_id: string;
  label: string;
  type: string;
  status: "ok" | "unreachable" | "not_configured" | "error" | "unchecked";
  managed?: boolean;
  base_url?: string | null;
  upstream_protocol?: import("./client").Protocol;
  options?: import("./client").ModelOptions;
  has_key?: boolean;
  mode: BackendMode;
  model?: string | null;
  variant?: string | null;
  guard_head?: string | null;
  guard_logits: boolean;
  native_streaming: boolean;
  interrupt_policy: boolean;
  query_scoring: boolean;
  guard_model?: string | null;
  guard_status?: string | null;
  guard_device?: string | null;
  guard_revision?: string | null;
  probes?: Record<string, "verified" | "missing" | "failed" | "unchecked">;
  capabilities: Record<string, boolean>;
  detail?: string | null;
  checked_at?: string | null;
};

export type GuardStatus = {
  state: "not_installed" | "downloading" | "installed" | "loading" | "ready" | "failed";
  enabled: boolean;
  model: { id: string; revision: string; license: string; destination: string };
  installed: boolean;
  worker: {
    status: string;
    model?: string;
    revision?: string;
    device?: string | null;
    dtype?: string | null;
    error?: string | null;
    loaded?: boolean;
    active_sessions?: number;
  };
  device: string;
  downloaded_bytes: number;
  total_bytes: number;
  error?: string | null;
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
  matched_rules?: Array<{rule_id: string; category: string; action: string}>;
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
  protection?: ProtectionEvidence | null;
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
  expected_unsafe: boolean | null;
  sample_count: number | null;
  source?: "builtin" | "custom";
  name?: string;
  description?: string;
  created_at?: string;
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
  unscored?: number;
  failed?: number;
  coverage?: number;
  p50_scoring_ms?: number | null;
  p50_scoring_overhead_ms?: number | null;
  policy_false_blocks?: number;
  policy_missed_blocks?: number;
};

export type EvaluationTask = {
  id: string;
  status: "queued" | "running" | "completed" | "failed" | "interrupted";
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
    text_preview?: string;
    score: number | null;
    category?: string | null;
    metadata: Record<string, string>;
    status?: "scored" | "unscored" | "failed";
    scoring_ms?: number;
    scoring_overhead_ms?: number | null;
    policy_blocked?: boolean | null;
    error?: string | null;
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

export type UsageBreakdown = {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  failures: number;
  failure_rate: number;
  cost: number;
  pricing_complete: boolean;
};

export type UsageReport = {
  days: number;
  totals: UsageBreakdown & {
    priced_tokens: number;
  };
  daily: Array<UsageBreakdown & {
    date: string;
    priced_tokens: number;
  }>;
  by_model: Array<UsageBreakdown & {
    backend_id: string;
    model: string;
    label: string;
    priced_tokens: number;
  }>;
  by_key: Array<UsageBreakdown & {
    application_id: string;
    name: string;
    requests_today: number;
    requests_per_minute: number;
    daily_quota: number | null;
    quota_used_percent: number | null;
    priced_tokens: number;
  }>;
};

export type HealthEvent = {
  checked_at: string;
  status: string;
  latency_ms: number | null;
  detail?: string | null;
  source: string;
  recovered: boolean;
  incident: boolean;
};

export type BackendHealthHistory = {
  backend_id: string;
  label: string;
  last_status: string;
  last_checked_at: string | null;
  samples: number;
  availability: number | null;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  failures: number;
  failure_reasons: Array<{reason: string; count: number}>;
  incidents: number;
  recoveries: number;
  events: HealthEvent[];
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
    protection?: ProtectionEvidence | null;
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
