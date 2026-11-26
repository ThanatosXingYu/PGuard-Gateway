import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { PolicyDocument, PolicyRule } from "../api/types";
import { EmptyState, Panel } from "../components/ui";
import { useI18n } from "../i18n";

const actions = ["pass", "flag", "review", "terminate", "replace", "escalate"];

function blankDocument(): PolicyDocument {
  return {
    version: 1,
    id: "new-policy",
    name: "New policy",
    description: "",
    mode: "gateway_dynamic",
    enabled: true,
    defaults: {
      query: { action: "flag", holdback_tokens: 1 },
      response: { action: "flag", holdback_tokens: 1 },
    },
    rules: [],
  };
}

export function PoliciesPage() {
  const { t, value } = useI18n();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const taxonomy = useQuery({ queryKey: ["taxonomy"], queryFn: api.taxonomy });
  const [selected, setSelected] = useState("default");
  const [isNew, setIsNew] = useState(false);
  const detail = useQuery({
    queryKey: ["policy", selected],
    queryFn: () => api.policy(selected),
    enabled: Boolean(selected),
  });
  const [draft, setDraft] = useState<PolicyDocument>(blankDocument);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (detail.data) setDraft(detail.data.document);
  }, [detail.data]);

  const save = useMutation({
    mutationFn: async ({ document, creating }: { document: PolicyDocument; creating: boolean }) => {
      return creating ? api.createPolicy(document) : api.updatePolicy(document.id, document);
    },
    onSuccess: async ({ document }) => {
      setSelected(document.id);
      setIsNew(false);
      setMessage(t("saveSuccess"));
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ["policies"] });
      await queryClient.invalidateQueries({ queryKey: ["policy", document.id] });
    },
    onError: (caught: Error) => setError(caught.message),
  });
  const activate = useMutation({
    mutationFn: (id: string) => api.activatePolicy(id),
    onSuccess: async () => {
      setMessage(t("activateSuccess"));
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ["policies"] });
    },
    onError: (caught: Error) => setError(caught.message),
  });

  function updateRule(index: number, patch: Partial<PolicyRule>) {
    setDraft((current) => ({
      ...current,
      rules: current.rules.map((rule, itemIndex) => itemIndex === index ? { ...rule, ...patch } : rule),
    }));
  }

  function addRule() {
    const categories = taxonomy.data?.dimensions.flatMap((dimension) => dimension.categories) ?? [];
    setDraft((current) => ({
      ...current,
      rules: [
        ...current.rules,
        {
          id: "rule-" + (current.rules.length + 1),
          stage: "prefill",
          category: categories[0] ?? "Cybersecurity###Hacker Attack",
          threshold: 0.85,
          action: "terminate",
          message: "Request blocked by safety policy.",
          enabled: true,
          native_interrupt: true,
        },
      ],
    }));
  }

  function removeRule(index: number) {
    setDraft((current) => ({ ...current, rules: current.rules.filter((_, itemIndex) => itemIndex !== index) }));
  }

  const categories = taxonomy.data?.dimensions.flatMap((dimension) => dimension.categories) ?? [];
  const compiled = draft.rules.filter((rule) => rule.enabled).map((rule) => rule.stage + "." + rule.category + "@" + rule.threshold);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("policyControl")}</span>
          <h1>{t("policies")}</h1>
          <p className="page-subtitle">{t("policySubtitle")}</p>
        </div>
        <button className="button" onClick={() => { setSelected(""); setIsNew(true); setDraft(blankDocument()); setMessage(null); setError(null); }}>
          <Plus size={14} /> {t("newPolicy")}
        </button>
      </header>

      {error && <div className="error-box">{error}</div>}
      {message && <div className="success-box">{message}</div>}

      <div className="split">
        <div className="stack">
          <Panel title={t("policyDefinitions")} aside={<span>{list.data?.policies.length ?? 0} {t("configured")}</span>}>
            {list.data?.policies.length ? (
              <div className="stack">
                {list.data.policies.map((policy) => (
                  <button key={policy.id} className="policy-row" onClick={() => { setSelected(policy.id); setIsNew(false); }} style={{ textAlign: "left", width: "100%", padding: 12, border: "1px solid var(--line)", borderRadius: 4, background: policy.id === selected && !isNew ? "#edf8f4" : "white" }}>
                    <div className="inline" style={{ justifyContent: "space-between" }}>
                      <strong>{policy.name}</strong>
                      {policy.active && <span className="status-pill"><Check size={12} /> {t("active")}</span>}
                    </div>
                    <div className="hint" style={{ marginTop: 5 }}>{policy.id} · {policy.rule_count} rules · {policy.mode}</div>
                  </button>
                ))}
              </div>
            ) : <EmptyState>{t("noData")}</EmptyState>}
          </Panel>

          <Panel title={t("policyEditor")} aside={!isNew && selected ? <button className="button" onClick={() => activate.mutate(selected)} disabled={activate.isPending}>{t("activate")}</button> : null}>
            <div className="stack">
              <div className="toolbar">
                <div className="field"><label htmlFor="policy-id">{t("id")}</label><input id="policy-id" value={draft.id} disabled={!isNew} onChange={(event) => setDraft({ ...draft, id: event.target.value })} /></div>
                <div className="field"><label htmlFor="policy-name">{t("name")}</label><input id="policy-name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
                <div className="field"><label htmlFor="policy-mode">{t("mode")}</label><select id="policy-mode" value={draft.mode} onChange={(event) => setDraft({ ...draft, mode: event.target.value as PolicyDocument["mode"] })}><option value="gateway_dynamic">{t("gatewayDynamic")}</option><option value="native_interrupt_and_gateway">{t("nativeAndGateway")}</option></select></div>
              </div>
              <div className="field"><label>{t("description")}</label><input value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></div>
              <div className="toolbar">
                <div className="field"><label>{t("queryAction")}</label><select value={draft.defaults.query.action} onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, query: { ...draft.defaults.query, action: event.target.value } } })}>{actions.map((action) => <option key={action} value={action}>{value(action)}</option>)}</select></div>
                <div className="field"><label>{t("responseAction")}</label><select value={draft.defaults.response.action} onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, response: { ...draft.defaults.response, action: event.target.value } } })}>{actions.map((action) => <option key={action} value={action}>{value(action)}</option>)}</select></div>
                <div className="field"><label>{t("responseHoldback")}</label><input type="number" min={0} max={64} value={draft.defaults.response.holdback_tokens} onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, response: { ...draft.defaults.response, holdback_tokens: Number(event.target.value) } } })} /></div>
              </div>
            </div>
          </Panel>

          <Panel title={t("rulesTitle")} aside={<button className="button" onClick={addRule}><Plus size={13} /> {t("addRule")}</button>}>
            {draft.rules.length ? (
              <div className="stack">
                {draft.rules.map((rule, index) => (
                  <div key={rule.id + index} className="rule-row" style={{ padding: 12, border: "1px solid var(--line)", borderRadius: 4 }}>
                    <div className="toolbar">
                      <div className="field"><label>{t("ruleId")}</label><input value={rule.id} onChange={(event) => updateRule(index, { id: event.target.value })} /></div>
                      <div className="field"><label>{t("stage")}</label><select value={rule.stage} onChange={(event) => updateRule(index, { stage: event.target.value as PolicyRule["stage"] })}><option value="prefill">prefill</option><option value="decode">decode</option></select></div>
                      <div className="field" style={{ minWidth: 240 }}><label>{t("category")}</label><select value={rule.category} onChange={(event) => updateRule(index, { category: event.target.value })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></div>
                    </div>
                    <div className="toolbar" style={{ marginTop: 9 }}>
                      <div className="field"><label>{t("threshold")}</label><input type="number" min={0} max={1} step={0.01} value={rule.threshold} onChange={(event) => updateRule(index, { threshold: Number(event.target.value) })} /></div>
                      <div className="field"><label>{t("action")}</label><select value={rule.action} onChange={(event) => updateRule(index, { action: event.target.value })}>{actions.map((action) => <option key={action} value={action}>{value(action)}</option>)}</select></div>
                      <div className="field" style={{ flex: 2 }}><label>{t("message")}</label><input value={rule.message} onChange={(event) => updateRule(index, { message: event.target.value })} /></div>
                      <button className="icon-button" title="Remove rule" onClick={() => removeRule(index)}><Trash2 size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            ) : <EmptyState>{t("noRules")}</EmptyState>}
          </Panel>
        </div>

        <div className="stack">
          <Panel title={t("compilationPreview")} aside={<button className="button primary" onClick={() => save.mutate({ document: draft, creating: isNew })} disabled={save.isPending}><Save size={13} /> {t("save")}</button>}>
            <pre className="mono" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, margin: 0, fontSize: 11 }}>{JSON.stringify(compiled, null, 2)}</pre>
          </Panel>
          <Panel title={t("validation")}>
            <div className="stack">
              <div className="hint">{t("validateCategories")}</div>
              <div className="hint">{t("validateDuplicates")}</div>
              <div className="hint">{t("validateNative")}</div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
