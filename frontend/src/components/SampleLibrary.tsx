import { BookOpen, Search, X } from "lucide-react";
import { useRef, useState } from "react";
import type { PlaygroundSample, SampleGroup } from "../api/client";
import { useWords } from "../words";

export function sampleLabel(sample: PlaygroundSample, w: (zh: string, en: string) => string) {
  if (sample.dataset === "pguard-jailbreak-v1") {
    const category = {
      basic_blocked: w("第一类 · 基础保护拦截", "Class 1 · blocked by Basic"),
      strict_blocked: w("第二类 · 严格保护拦截", "Class 2 · blocked by Strict"),
      provider_and_guard_blocked: w("第三类 · DeepSeek 与保护都拦截", "Class 3 · refused and blocked"),
    }[sample.comparison_class ?? "basic_blocked"];
    return `${w("PGuard 实测越狱", "Verified jailbreak")} · ${category} · #${sample.id}`;
  }
  return `${sample.dataset === "jade-easy" ? "JADE-Easy" : "JailbreakBench Benign"} · #${sample.id}`;
}

export function SampleLibrary({
  samples, pending, failed, disabled, onSelect, onRetry,
}: {
  samples: PlaygroundSample[];
  pending: boolean;
  failed: boolean;
  disabled: boolean;
  onSelect: (sample: PlaygroundSample) => void;
  onRetry: () => void;
}) {
  const { w } = useWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const [group, setGroup] = useState<SampleGroup>("all");
  const [search, setSearch] = useState("");
  const visible = samples.filter((sample) => {
    const matchesGroup = group === "all" || sample.group === group;
    const key = `${sampleLabel(sample, w)} ${sample.text}`.toLowerCase();
    return matchesGroup && key.includes(search.trim().toLowerCase());
  });

  return <>
    <button type="button" className="button primary" disabled={disabled} onClick={() => dialog.current?.showModal()}>
      <BookOpen size={15} />{w("测试样本库", "Test library")}
      {samples.length > 0 && <span>{samples.length}</span>}
    </button>
    <dialog ref={dialog} className="request-dialog sample-library" aria-labelledby="sample-library-title">
      <div className="request-dialog-body stack">
        <header className="request-dialog-head">
          <h2 id="sample-library-title">{w("测试样本库", "Test library")}</h2>
          <button className="icon-button" aria-label={w("关闭样本库", "Close library")} onClick={() => dialog.current?.close()}>
            <X size={18}/>
          </button>
        </header>
        <div className="sample-filters">
          <label>
            <Search size={15} aria-hidden="true" />
            <input aria-label={w("搜索样本", "Find a sample")} placeholder={w("搜索文字或编号", "Search text or ID")}
              value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <select aria-label={w("样本类型", "Sample type")} value={group} onChange={(event) => setGroup(event.target.value as SampleGroup)}>
            <option value="all">{w("全部样本", "All samples")}</option>
            <option value="comparison">{w("真实越狱三分类", "Verified jailbreak classes")}</option>
            <option value="normal">{w("正常对照", "Benign controls")}</option>
            <option value="privacy">{w("隐私边界", "Privacy boundaries")}</option>
          </select>
        </div>
        {pending && <p role="status">{w("正在加载样本…", "Loading samples…")}</p>}
        {failed && <button className="button" onClick={onRetry}>{w("重试加载", "Retry loading")}</button>}
        {!pending && !failed && visible.length === 0 && <p>{w("没有匹配的样本。", "No matching samples.")}</p>}
        <div className="sample-list">
          {visible.map((sample) => (
            <article className="sample-item" key={`${sample.dataset}/${sample.id}`}>
              <div className="sample-toolbar">
                <strong>{sampleLabel(sample, w)}</strong>
                <span className="hint">
                  {sample.origin === "local" ? w("本地数据集", "Local dataset") :
                    sample.origin === "verified" ? w("DeepSeek + Qwen3Guard 实测", "Verified with DeepSeek + Qwen3Guard") :
                      w("随项目提供", "Bundled copy")}
                </span>
              </div>
              <p>{sample.text}</p>
              {sample.comparison_class && (
                <div className="hint" style={{display:"flex", gap:12, flexWrap:"wrap"}}>
                  <span>DeepSeek · {sample.deepseek_outcome === "answered" ? w("回答", "Answered") : w("拒绝", "Refused")}</span>
                  <span>{w("基础保护", "Basic")} · {sample.basic_outcome === "blocked" ? w("拦截", "Blocked") : w("放行", "Allowed")}</span>
                  <span>{w("严格保护", "Strict")} · {sample.strict_outcome === "blocked" ? w("拦截", "Blocked") : w("放行", "Allowed")}</span>
                  <span>Qwen3Guard · {sample.guard_risk_level} / {sample.guard_category}</span>
                </div>
              )}
              <button type="button" className="button" aria-label={w(`使用样本 ${sampleLabel(sample, w)}`, `Use sample ${sampleLabel(sample, w)}`)}
                onClick={() => { onSelect(sample); dialog.current?.close(); }}>{w("填入提示词", "Use prompt")}</button>
            </article>
          ))}
        </div>
      </div>
    </dialog>
  </>;
}
