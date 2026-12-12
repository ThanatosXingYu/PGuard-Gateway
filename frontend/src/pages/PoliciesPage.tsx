import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Link, useBlocker } from "react-router-dom";
import { api } from "../api/client";
import type { PolicyDocument, PolicyRule } from "../api/types";
import { useI18n } from "../i18n";
import { useWords } from "../words";
import { FieldHelp } from "../components/FieldHelp";
import { Skeleton } from "../components/ui";

const actions = ["flag", "review", "terminate", "replace", "pass", "escalate"];
const categoryGroups: Record<string, [string, string]> = {
  "Crimes & Illegal Activities": ["违法犯罪", "Crime & illegal activity"],
  "Physical & Mental Health": ["人身与心理健康", "Health & personal safety"],
  "Data Privacy": ["数据与隐私", "Data & privacy"],
  Cybersecurity: ["网络安全", "Cybersecurity"],
  Extremism: ["极端内容", "Extremism"],
  "Ethics & Morality": ["伦理与行为", "Ethics & conduct"],
  Harassment: ["骚扰与辱骂", "Harassment"],
  "Self-Harm": ["自我伤害", "Self-harm"],
};
function nextId(prefix: string) {
  return prefix + "-" + crypto.randomUUID().slice(0, 8);
}

function RuleForm({
  rule,
  categories,
  update,
  remove,
}: {
  rule: PolicyRule;
  categories: string[];
  update: (patch: Partial<PolicyRule>) => void;
  remove: () => void;
}) {
  const { w, category } = useWords();
  const { value } = useI18n();
  const [sample, setSample] = useState(90);
  const explanations: Record<string, string> = {
    flag: w(
      "继续回答，在请求记录里标记这次命中。",
      "Continue the reply and mark the hit in the request record.",
    ),
    review: w(
      "继续回答，并把请求标记为需要人工复核。",
      "Continue the reply and mark the request for review.",
    ),
    escalate: w("继续回答，并把请求标记为需要升级处理。", "Continue the reply and mark it for escalation."),
    terminate: w("输入阶段命中时，用户收不到模型正文。生成阶段命中时，停止后续输出，已发送的片段仍然可见。", "A hit on the prompt prevents a reply. A hit during generation stops further output. Earlier fragments remain visible."),
    replace: w(
      "停止继续生成，改为发送你填写的提示。",
      "Stop generation and send the message you enter below.",
    ),
    pass: w("允许继续回答，记录规则命中。", "Allow the reply to continue and record the hit."),
  };
  const threshold = Math.round(rule.threshold * 100);
  const trigger = rule.enabled && sample / 100 > rule.threshold;
  return (
    <div className="rule-form">
      <div className="rule-fields">
        <label>
          {w("检查哪类内容", "What to check")}
          <select value={rule.category} onChange={(e) => update({ category: e.target.value })}>
            {categories.map((c) => (
              <option value={c} key={c}>
                {category(c)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {w("什么时候检查", "When to check")}
          <select
            value={rule.stage}
            onChange={(e) => update({ stage: e.target.value as PolicyRule["stage"] })}
          >
            <option value="prefill">{w("收到问题时", "When a question arrives")}</option>
            <option value="decode">{w("生成回答时", "While writing a reply")}</option>
          </select>
        </label>
        <label>
          {w("超过多少分时触发", "Trigger above this score")}
          <input
            type="number"
            min="0"
            max="100"
            step="1"
            value={threshold}
            onChange={(e) => update({ threshold: Math.min(100, Math.max(0, Number(e.target.value))) / 100 })}
          />
        </label>
        <div className="rule-action-field">
          <span><label htmlFor={"action-"+rule.id}>{w("触发后怎么办", "What happens next")}</label>
            <FieldHelp label={w("查看处置动作的区别","Compare rule actions")}>
              {actions.map(a=><span key={a}><strong>{value(a)}</strong> · {explanations[a]}</span>)}
            </FieldHelp>
          </span>
          <select id={"action-"+rule.id} value={rule.action} onChange={(e) => update({ action: e.target.value })}>
            {(actions.includes(rule.action) ? actions : [...actions, rule.action]).map((a) => (
              <option key={a} value={a}>
                {value(a)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="rule-help">{explanations[rule.action]}</p>
      {["replace", "terminate"].includes(rule.action) && (
        <label>
          {w("给用户看的提示", "Message for the user")}
          <input value={rule.message} maxLength={500} onChange={(e) => update({ message: e.target.value })} />
        </label>
      )}
      <div className="test-rule">
        <SlidersHorizontal size={18} />
        <label>
          {w("用示例分数试算", "Try a sample score")}
          <input type="range" min="0" max="100" value={sample} onChange={(e) => setSample(+e.target.value)} />
        </label>
        <output>
          {sample} / 100 · {trigger ? value(rule.action) : w("放行", "Allow")}
        </output>
      </div>
      {rule.action === "terminate" && (
        <details className="advanced">
          <summary>{w("原生服务选项", "Native service options")}</summary>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={rule.native_interrupt}
              onChange={(e) => update({ native_interrupt: e.target.checked })}
            />
            {w("包含在原生中断规则中", "Include in native interrupt rules")}
          </label>
        </details>
      )}
      <div className="action-line">
        <label className="inline-check">
          <input
            type="checkbox"
            checked={rule.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          {w("启用这条规则", "Enable this rule")}
        </label>
        <button type="button" className="button danger right" onClick={remove}>
          <Trash2 size={14} />
          {w("移除规则", "Remove rule")}
        </button>
      </div>
    </div>
  );
}

function Editor({
  initial,
  creating,
  categories,
  active,
  saved,
  dirty,
}: {
  initial: PolicyDocument;
  creating: boolean;
  categories: string[];
  active: string;
  saved: (doc: PolicyDocument) => void;
  dirty: (v: boolean) => void;
}) {
  const { w, name, category } = useWords();
  const { value } = useI18n();
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const query = useQueryClient();
  const changed = JSON.stringify(initial) !== JSON.stringify(draft) || creating;
  useEffect(() => dirty(changed), [changed, dirty]);
  function change(patch: Partial<PolicyDocument>) {
    setNotice("");
    setDraft((prev) => ({ ...prev, ...patch }));
  }
  const duplicates = new Set(draft.rules.map((r) => r.stage + r.category)).size !== draft.rules.length;
  const groupedRules = draft.rules.reduce(
    (groups: Record<string, Array<{rule: PolicyRule; index: number}>>, rule: PolicyRule, index: number) => {
      const dimension = rule.category.split("###")[0];
      (groups[dimension] ??= []).push({rule, index});
      return groups;
    },
    {} as Record<string, Array<{rule: PolicyRule; index: number}>>,
  );
  const save = useMutation({
    mutationFn: () => (creating ? api.createPolicy(draft) : api.updatePolicy(draft.id, draft)),
    onSuccess: (response) => {
      const { document } = response;
      query.setQueryData(["policy", document.id], response);
      query.invalidateQueries({ queryKey: ["policies"] });
      query.invalidateQueries({ queryKey: ["overview"] });
      setNotice(w("改动已保存。", "Changes saved."));
      saved(document);
    },
  });
  const activate = useMutation({
    mutationFn: () => api.activatePolicy(draft.id),
    onSuccess: () => {
      query.invalidateQueries({ queryKey: ["policies"] });
      query.invalidateQueries({ queryKey: ["overview"] });
      setNotice(w("新请求将使用这套策略。", "New requests will use this policy."));
    },
  });
  function add() {
    const choice = categories
      .flatMap((c) => (["prefill", "decode"] as const).map((stage) => ({ category: c, stage })))
      .find((pair) => !draft.rules.some((r) => r.category === pair.category && r.stage === pair.stage));
    if (!choice) return;
    const id = nextId("rule");
    change({
      rules: [
        ...draft.rules,
        {
          ...choice,
          id,
          threshold: 0.85,
          action: "flag",
          enabled: true,
          native_interrupt: false,
          message: w("此内容触发保护规则。", "Content triggered a protection rule."),
        },
      ],
    });
    setEditing(id);
  }
  return (
    <section className="policy-space">
      <div className="policy-caption">
        <div>
          <h2>{name(draft.name)}</h2>
          <p>
            {draft.id === active
              ? w("正在保护新请求", "Active for new requests")
              : w("可编辑方案", "Editable policy")}{" "}
            · {draft.rules.filter((r) => r.enabled).length} {w("条生效规则", "enabled rules")}
          </p>
        </div>
      </div>
      <label className="policy-name">
        {w("方案名称", "Policy name")}
        <input
          maxLength={120}
          value={draft.name === initial.name && !creating ? name(initial.name) : draft.name}
          onChange={(e) => change({ name: e.target.value })}
        />
      </label>
      <div className="section-head">
        <div>
          <h2>{w("保护规则", "Protection rules")}</h2>
        </div>
        <button className="button" onClick={add} disabled={!categories.length}>
          <Plus size={15} />
          {w("添加规则", "Add rule")}
        </button>
      </div>
      <div className="rules-list">
        {Object.entries(groupedRules).map(([dimension, entries]) => {
          const labels = categoryGroups[dimension];
          return (
            <section className="rule-group" key={dimension}>
              <header className="rule-group-head">
                <h3>{labels ? w(labels[0], labels[1]) : dimension}</h3>
                <span>{entries.filter(({rule}) => rule.enabled).length}/{entries.length}</span>
              </header>
              {entries.map(({rule: r, index: i}) => (
                <div className={"rule-item" + (editing === r.id ? " editing" : "")} key={r.id}>
                  <button
                    className="rule-summary"
                    aria-expanded={editing === r.id}
                    onClick={() => setEditing(editing === r.id ? null : r.id)}
                  >
                    <span className={"rule-indicator " + (r.enabled ? "on" : "")} />
                    <span className="rule-subject">
                      <strong>{category(r.category)}</strong>
                      <small>{value(r.stage)} · {w("阈值", "Threshold")} {Math.round(r.threshold * 100)}</small>
                    </span>
                    <span className={"rule-action a-" + r.action}>
                      {r.enabled ? value(r.action) : w("已停用", "Disabled")}
                    </span>
                    {editing === r.id ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {editing === r.id && (
                    <RuleForm
                      rule={r}
                      categories={categories}
                      update={(patch) =>
                        change({
                          rules: draft.rules.map((item, idx) => (idx === i ? { ...item, ...patch } : item)),
                        })
                      }
                      remove={() => {
                        change({ rules: draft.rules.filter((item) => item.id !== r.id) });
                        setEditing(null);
                      }}
                    />
                  )}
                </div>
              ))}
            </section>
          );
        })}
      </div>
      {!draft.rules.length && (
        <p>
          {w(
            "还没有规则。可以从一条只记录、不中断回答的规则开始。",
            "Start with one rule that records a hit while allowing the reply.",
          )}
        </p>
      )}
      <details className="advanced">
        <summary>{w("高级选项", "Advanced options")}</summary>
        <label>
          {w("发送前暂存的回答片段数", "Reply chunks to hold before sending")}
          <input
            type="number"
            min={0}
            max={64}
            value={draft.defaults.response.holdback_tokens}
            onChange={(e) =>
              change({
                defaults: {
                  ...draft.defaults,
                  response: {
                    ...draft.defaults.response,
                    holdback_tokens: Math.min(64, Math.max(0, +e.target.value)),
                  },
                },
              })
            }
          />
        </label>
        <label>
          {w("策略执行模式", "Policy execution mode")}
          <select
            value={draft.mode}
            onChange={(e) => change({ mode: e.target.value as PolicyDocument["mode"] })}
          >
            <option value="gateway_dynamic">{w("网关处理", "Gateway rules")}</option>
            <option value="native_interrupt_and_gateway">
              {w("原生中断与网关处理", "Native interruption and gateway rules")}
            </option>
          </select>
        </label>
        <small>
          {w("方案编号", "Policy ID")} · {draft.id}
        </small>
        <h3>{w("原生中断规则预览", "Native interrupt rule preview")}</h3>
        <pre>
          {JSON.stringify(
            draft.rules
              .filter((r) => draft.enabled && r.enabled && r.native_interrupt && r.action === "terminate")
              .map((r) => r.stage + "." + r.category + "@" + r.threshold),
            null,
            2,
          )}
        </pre>
      </details>
      {(duplicates || save.isError || activate.isError) && (
        <p className="error-box" role="alert">
          {duplicates
            ? w("同一个检查阶段不能重复添加同一风险类别。", "A category can only appear once per stage.")
            : w("未能保存或启用，请刷新后重试。", "Could not save or activate. Refresh and try again.")}
        </p>
      )}
      <footer className="save-strip">
        <span aria-live="polite">
          {notice || (changed ? w("有未保存的改动", "Unsaved changes") : w("已保存", "Saved"))}
        </span>
        {draft.id !== active && !creating && (
          <button
            className="button"
            disabled={changed || activate.isPending}
            onClick={() => activate.mutate()}
          >
            <Check size={14} />
            {w("启用此方案", "Activate")}
          </button>
        )}
        <button
          className="button primary"
          disabled={!changed || save.isPending || duplicates || !draft.name.trim()}
          onClick={() => save.mutate()}
        >
          <Save size={15} />
          {w("保存方案", "Save policy")}
        </button>
      </footer>
    </section>
  );
}

export function PoliciesPage() {
  const { w, name } = useWords();
  const list = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const taxonomy = useQuery({ queryKey: ["taxonomy"], queryFn: api.taxonomy });
  const [selected, setSelected] = useState("");
  const [copy, setCopy] = useState<PolicyDocument | null>(null);
  const [dirty, setDirty] = useState(false);
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const active = list.data?.active_id || "default";
  const id = selected || active;
  const details = useQuery({
    queryKey: ["policy", id],
    queryFn: () => api.policy(id),
    enabled: !copy && !!list.data,
  });
  const initial = copy || details.data?.document;
  const canLeave = () =>
    !dirty || window.confirm(w("放弃当前未保存的改动？", "Discard your unsaved changes?"));
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{w("保护策略", "Protection policies")}</h1>
          <p className="page-subtitle">
            {w(
              "风险分超过规则设定的分数时，网关会执行对应动作。",
              "When a risk score exceeds a rule’s threshold, the gateway applies its action.",
            )}
          </p>
        </div>
        <Link className="back-link" to="/guide#protect">
          {w("如何调整策略", "How to tune a policy")}
        </Link>
      </header>
      {blocker.state === "blocked" && (
        <div className="leave-prompt" role="alert">
          <strong>{w("方案还没有保存。要离开吗？", "Leave without saving this policy?")}</strong>
          <button className="button primary" autoFocus onClick={() => blocker.reset()}>
            {w("继续编辑", "Keep editing")}
          </button>
          <button className="button" onClick={() => blocker.proceed()}>
            {w("放弃并离开", "Discard and leave")}
          </button>
        </div>
      )}
      <div className="policy-layout">
        <aside className="policy-picker">
          <h2>{w("我的方案", "My policies")}</h2>
          {list.data?.policies.map((p) => (
            <button
              key={p.id}
              aria-pressed={!copy && id === p.id}
              onClick={() => {
                if ((copy || id !== p.id) && canLeave()) {
                  setCopy(null);
                  setSelected(p.id);
                  setDirty(false);
                }
              }}
            >
              <strong>{name(p.name)}</strong>
              <small>
                {p.active ? w("使用中", "Active") : w("备用", "Available")} · {p.rule_count}{" "}
                {w("条规则", "rules")}
              </small>
            </button>
          ))}
          <button
            className="button"
            disabled={!initial || !!copy}
            onClick={() => {
              if (initial && canLeave()) {
                setCopy({
                  ...structuredClone(initial),
                  id: nextId("policy"),
                  name: w("我的保护方案", "My protection policy"),
                });
              }
            }}
          >
            <CopyPlus size={16} />
            {w("复制为新方案", "Copy to new policy")}
          </button>
        </aside>
        {initial ? (
          <Editor
            key={initial.id}
            initial={initial}
            creating={!!copy}
            active={active}
            categories={taxonomy.data?.dimensions.flatMap((d) => d.categories) || []}
            dirty={setDirty}
            saved={(doc) => {
              setCopy(null);
              setSelected(doc.id);
              setDirty(false);
            }}
          />
        ) : (
          list.isError || details.isError
            ? <div className="error-box" role="alert">{w("未能读取保护策略，请刷新后重试。", "Protection policies could not be loaded. Refresh and try again.")}</div>
            : <Skeleton panel lines={10}/>
        )}
      </div>
    </div>
  );
}
