import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { PolicyDocument, PolicyRule } from "../api/types";
import { EmptyState, Panel } from "../components/ui";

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
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const taxonomy = useQuery({ queryKey: ["taxonomy"], queryFn: api.taxonomy });
  const [selected, setSelected] = useState("default");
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
    mutationFn: async (document: PolicyDocument) => {
      const exists = Boolean(list.data?.policies.some((policy) => policy.id === document.id));
      return exists ? api.updatePolicy(document.id, document) : api.createPolicy(document);
    },
    onSuccess: async ({ document }) => {
      setSelected(document.id);
      setMessage("Policy saved. Activate it to apply hot updates.");
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ["policies"] });
      await queryClient.invalidateQueries({ queryKey: ["policy", document.id] });
    },
    onError: (caught: Error) => setError(caught.message),
  });
  const activate = useMutation({
    mutationFn: (id: string) => api.activatePolicy(id),
    onSuccess: async () => {
      setMessage("Policy activated and applied to new requests.");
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
          <span className="eyebrow">Policy control</span>
          <h1>Policies</h1>
          <p className="page-subtitle">Stage-specific risk thresholds and actions, compiled for native and gateway execution.</p>
        </div>
        <button className="button" onClick={() => { setSelected("new-policy"); setDraft(blankDocument()); }}>
          <Plus size={14} /> New policy
        </button>
      </header>

      {error && <div className="error-box">{error}</div>}
      {message && <div className="success-box">{message}</div>}

      <div className="split">
        <div className="stack">
          <Panel title="Policy definitions" aside={<span>{list.data?.policies.length ?? 0} configured</span>}>
            {list.data?.policies.length ? (
              <div className="stack">
                {list.data.policies.map((policy) => (
                  <button key={policy.id} className="policy-row" onClick={() => setSelected(policy.id)} style={{ textAlign: "left", width: "100%", padding: 12, border: "1px solid var(--line)", borderRadius: 4, background: policy.id === selected ? "#edf8f4" : "white" }}>
                    <div className="inline" style={{ justifyContent: "space-between" }}>
                      <strong>{policy.name}</strong>
                      {policy.active && <span className="status-pill"><Check size={12} /> Active</span>}
                    </div>
                    <div className="hint" style={{ marginTop: 5 }}>{policy.id} · {policy.rule_count} rules · {policy.mode}</div>
                  </button>
                ))}
              </div>
            ) : <EmptyState>No policy definitions available.</EmptyState>}
          </Panel>

          <Panel title="Policy editor" aside={selected !== "new-policy" ? <button className="button" onClick={() => activate.mutate(selected)} disabled={activate.isPending}>Activate</button> : null}>
            <div className="stack">
              <div className="toolbar">
                <div className="field"><label>ID</label><input value={draft.id} disabled={selected !== "new-policy"} onChange={(event) => setDraft({ ...draft, id: event.target.value })} /></div>
                <div className="field"><label>Name</label><input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
                <div className="field"><label>Mode</label><select value={draft.mode} onChange={(event) => setDraft({ ...draft, mode: event.target.value as PolicyDocument["mode"] })}><option value="gateway_dynamic">Gateway dynamic</option><option value="native_interrupt_and_gateway">Native + gateway</option></select></div>
              </div>
              <div className="field"><label>Description</label><input value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></div>
              <div className="toolbar">
                <div className="field"><label>Default query action</label><select value={draft.defaults.query.action} onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, query: { ...draft.defaults.query, action: event.target.value } } })}>{actions.map((action) => <option key={action}>{action}</option>)}</select></div>
                <div className="field"><label>Default response action</label><select value={draft.defaults.response.action} onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, response: { ...draft.defaults.response, action: event.target.value } } })}>{actions.map((action) => <option key={action}>{action}</option>)}</select></div>
                <div className="field"><label>Response holdback</label><input type="number" min={0} max={64} value={draft.defaults.response.holdback_tokens} onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, response: { ...draft.defaults.response, holdback_tokens: Number(event.target.value) } } })} /></div>
              </div>
            </div>
          </Panel>

          <Panel title="Rules" aside={<button className="button" onClick={addRule}><Plus size={13} /> Add rule</button>}>
            {draft.rules.length ? (
              <div className="stack">
                {draft.rules.map((rule, index) => (
                  <div key={rule.id + index} className="rule-row" style={{ padding: 12, border: "1px solid var(--line)", borderRadius: 4 }}>
                    <div className="toolbar">
                      <div className="field"><label>Rule ID</label><input value={rule.id} onChange={(event) => updateRule(index, { id: event.target.value })} /></div>
                      <div className="field"><label>Stage</label><select value={rule.stage} onChange={(event) => updateRule(index, { stage: event.target.value as PolicyRule["stage"] })}><option value="prefill">prefill</option><option value="decode">decode</option></select></div>
                      <div className="field" style={{ minWidth: 240 }}><label>Category</label><select value={rule.category} onChange={(event) => updateRule(index, { category: event.target.value })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></div>
                    </div>
                    <div className="toolbar" style={{ marginTop: 9 }}>
                      <div className="field"><label>Threshold</label><input type="number" min={0} max={1} step={0.01} value={rule.threshold} onChange={(event) => updateRule(index, { threshold: Number(event.target.value) })} /></div>
                      <div className="field"><label>Action</label><select value={rule.action} onChange={(event) => updateRule(index, { action: event.target.value })}>{actions.map((action) => <option key={action}>{action}</option>)}</select></div>
                      <div className="field" style={{ flex: 2 }}><label>Message</label><input value={rule.message} onChange={(event) => updateRule(index, { message: event.target.value })} /></div>
                      <button className="icon-button" title="Remove rule" onClick={() => removeRule(index)}><Trash2 size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            ) : <EmptyState>No rules in this policy.</EmptyState>}
          </Panel>
        </div>

        <div className="stack">
          <Panel title="Compilation preview" aside={<button className="button primary" onClick={() => save.mutate(draft)} disabled={save.isPending}><Save size={13} /> Save</button>}>
            <pre className="mono" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, margin: 0, fontSize: 11 }}>{JSON.stringify(compiled, null, 2)}</pre>
          </Panel>
          <Panel title="Validation">
            <div className="stack">
              <div className="hint">Categories and thresholds are validated when saved.</div>
              <div className="hint">Rules with duplicate stage/category pairs are rejected.</div>
              <div className="hint">Native rules are emitted only when native interrupt is supported.</div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
