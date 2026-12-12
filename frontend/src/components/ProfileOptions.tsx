import type { ModelOptions, Protocol } from "../api/client";
import { useWords } from "../words";

export function ProfileOptions({
  value,
  change,
  protocol,
}: {
  value: ModelOptions;
  change: (v: ModelOptions) => void;
  protocol: Protocol;
}) {
  const { w } = useWords();
  const number = (
    key: keyof ModelOptions,
    label: string,
    max: number,
    fallback: number | null = 0,
    min = 0,
  ) => (
    <label key={key}>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={String(value[key] ?? fallback ?? "")}
        placeholder={w("跟随系统", "Inherit")}
        onChange={(e) =>
          change({ ...value, [key]: e.target.value === "" ? fallback : Number(e.target.value) })
        }
      />
    </label>
  );
  const select = (key: keyof ModelOptions, label: string, options: string[]) => (
    <label>
      {label}
      <select
        value={String(value[key] ?? options[0])}
        onChange={(e) => change({ ...value, [key]: e.target.value })}
      >
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  return (
    <details className="advanced">
      <summary>{w("高级模型配置", "Advanced model settings")}</summary>
      <div className="settings-fields">
        {number("timeout", w("请求超时（秒）", "Request timeout (s)"), 3600, 120, 1)}
        {number("context_k", w("上下文预算（K）", "Context budget (K)"), 4096)}
        {number("max_tokens", w("单次输出上限", "Reply token cap"), 131072)}
        {number("rps", w("每秒请求上限", "Requests per second"), 10000)}
        {number("rpm", w("每分钟请求上限", "Requests per minute"), 600000)}
        {number("priority", w("备用顺序（高值优先）", "Pool priority (highest first)"), 1000, 0, -1000)}
        {protocol === "chat" &&
          select("cap_field", w("输出上限字段", "Output cap field"), ["max_tokens", "max_completion_tokens"])}
        {protocol !== "responses" &&
          select("thinking", w("思考模式", "Thinking mode"), [
            "auto",
            "enabled",
            "disabled",
            ...(protocol === "anthropic" ? ["adaptive"] : []),
          ])}
        {protocol !== "ollama" &&
          select("effort", w("推理强度", "Reasoning effort"), [
            "auto",
            "low",
            "medium",
            "high",
            ...(protocol === "anthropic" ? [] : ["xhigh"]),
            "max",
          ])}
        {number("connect_retries", w("连接重试次数", "Connection retries"), 5, null)}
        {number("empty_retries", w("空回复重试次数", "Empty reply retries"), 5, null)}
        {number("stream_retries", w("首段前断流重试次数", "Pre-output stream retries"), 5, null)}
        {number("retry_ms", w("重试间隔（毫秒）", "Retry delay (ms)"), 60000, null)}
        {number("connect_delay_ms", w("连接重试间隔（毫秒）", "Connect delay (ms)"), 60000, null)}
        {number("empty_delay_ms", w("空回复重试间隔（毫秒）", "Empty reply delay (ms)"), 60000, null)}
        {number("stream_delay_ms", w("断流重试间隔（毫秒）", "Stream retry delay (ms)"), 60000, null)}
        {number("input_cost_per_million", w("输入价格 / 百万 Token", "Input price / 1M tokens"), 1000000, null)}
        {number("output_cost_per_million", w("输出价格 / 百万 Token", "Output price / 1M tokens"), 1000000, null)}
      </div>
      <label>
        {w("代理地址", "Proxy URL")}
        <input
          type="url"
          value={value.proxy ?? ""}
          onChange={(e) => change({ ...value, proxy: e.target.value || null })}
        />
      </label>
      <label>
        {w("会话请求头名称", "Session header name")}
        <input
          placeholder="X-Session-Id"
          value={value.session_header ?? ""}
          onChange={(e) => change({ ...value, session_header: e.target.value })}
        />
      </label>
      <label>
        User-Agent
        <input
          value={value.user_agent ?? ""}
          onChange={(e) => change({ ...value, user_agent: e.target.value })}
        />
      </label>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={value.streaming ?? true}
          onChange={(e) => change({ ...value, streaming: e.target.checked })}
        />
        {w("允许上游流式输出", "Allow upstream streaming")}
      </label>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={value.pool_exclude ?? false}
          onChange={(e) => change({ ...value, pool_exclude: e.target.checked })}
        />
        {w("排除出备用模型池", "Exclude from fallback pool")}
      </label>
    </details>
  );
}
