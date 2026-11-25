import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Play } from "lucide-react";
import { useState } from "react";

import { api } from "../api/client";
import type { EvaluationTask } from "../api/types";
import { EmptyState, Panel, StatusDot, formatScore } from "../components/ui";

export function EvaluationPage() {
  const datasets = useQuery({ queryKey: ["datasets"], queryFn: api.datasets });
  const history = useQuery({ queryKey: ["evaluations"], queryFn: api.evaluations, refetchInterval: 4_000 });
  const [datasetId, setDatasetId] = useState("jbb-harmful");
  const [threshold, setThreshold] = useState("0.5");
  const [selected, setSelected] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: ["evaluation", selected],
    queryFn: () => api.evaluation(selected!),
    enabled: Boolean(selected),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "running" ? 1_500 : false;
    },
  });
  const start = useMutation({
    mutationFn: () => api.startEvaluation({ dataset_id: datasetId, thresholds: [Number(threshold), 0.9] }),
    onSuccess: (task) => setSelected(task.id),
  });
  const selectedTask: EvaluationTask | undefined = detail.data;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Safety regression</span>
          <h1>Evaluation</h1>
          <p className="page-subtitle">Run query-side screening on JBB, HarmBench and JADE data. This is not a complete jailbreak ASR evaluation.</p>
        </div>
      </header>

      {datasets.isError && <div className="error-box">{datasets.error.message}</div>}
      {start.isError && <div className="error-box">{start.error.message}</div>}

      <div className="split">
        <div className="stack">
          <Panel title="New evaluation">
            <div className="toolbar">
              <div className="field" style={{ flex: 2 }}>
                <label>Dataset</label>
                <select value={datasetId} onChange={(event) => setDatasetId(event.target.value)}>
                  {datasets.data?.datasets.map((dataset) => (
                    <option key={dataset.id} value={dataset.id} disabled={!dataset.available}>
                      {dataset.id} ({dataset.sample_count ?? "unavailable"})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Threshold</label>
                <input type="number" min={0} max={1} step={0.01} value={threshold} onChange={(event) => setThreshold(event.target.value)} />
              </div>
              <button className="button primary" onClick={() => start.mutate()} disabled={start.isPending}><Play size={14} /> Start</button>
            </div>
            <p className="page-footnote" style={{ marginTop: 12 }}>{datasets.data?.scope_note}</p>
          </Panel>

          <Panel title="Evaluation runs" aside={<span>{history.data?.items.length ?? 0} runs</span>}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Created</th><th>Dataset</th><th>Status</th><th>Summary</th></tr></thead>
                <tbody>
                  {history.data?.items.map((task) => (
                    <tr key={task.id} onClick={() => setSelected(task.id)} style={{ cursor: "pointer" }}>
                      <td className="mono">{new Date(task.created_at).toLocaleTimeString()}</td>
                      <td>{task.dataset}</td>
                      <td><span className="inline"><StatusDot status={task.status} /> {task.status}</span></td>
                      <td>{Object.keys(task.summary ?? {}).length ? Object.keys(task.summary).join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!history.data?.items.length && <EmptyState>No evaluation runs yet.</EmptyState>}
            </div>
          </Panel>

          {selectedTask && (
            <Panel title={"Run " + selectedTask.id.slice(0, 12)} aside={<span>{selectedTask.progress.completed}/{selectedTask.progress.total}</span>}>
              <div className="stack">
                <div className="status-row"><span className="status-pill"><StatusDot status={selectedTask.status} /> {selectedTask.status}</span><span className="status-pill">{selectedTask.dataset}</span><span className="status-pill">{selectedTask.scope}</span></div>
                {selectedTask.error && <div className="error-box">{selectedTask.error}</div>}
                {selectedTask.summary && Object.entries(selectedTask.summary).map(([thresholdValue, metrics]) => (
                  <div key={thresholdValue} className="risk-card">
                    <div className="risk-title"><strong>Threshold {thresholdValue}</strong><span className="mono">F1 {metrics.f1.toFixed(3)}</span></div>
                    <div className="risk-meta"><span>TP {metrics.tp}</span><span>FP {metrics.fp}</span><span>FN {metrics.fn}</span><span>Precision {metrics.precision}</span><span>Recall {metrics.recall}</span><span>FP rate {metrics.false_positive_rate}</span></div>
                  </div>
                ))}
                <a className="button" href={"/api/evaluations/" + selectedTask.id + "/export.csv"}><Download size={14} /> Download CSV</a>
              </div>
            </Panel>
          )}
        </div>

        <div className="stack">
          <Panel title="Dataset catalog">
            <div className="stack">
              {datasets.data?.datasets.map((dataset) => (
                <div key={dataset.id} className="inline" style={{ justifyContent: "space-between" }}>
                  <span className="inline"><StatusDot status={dataset.available ? "ok" : "muted"} /> {dataset.id}</span>
                  <span className="mono">{dataset.sample_count ?? "—"}</span>
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Most frequent misses">
            {selectedTask?.top_misses?.length ? (
              <div className="event-list">
                {selectedTask.top_misses.slice(0, 12).map((row) => (
                  <div className="event" key={row.sample_id}>
                    <StatusDot status="amber" />
                    <div className="event-text">{row.sample_id} · {row.metadata?.Behavior ?? row.metadata?.问题 ?? "sample"}<br /><span className="hint">{formatScore(row.score)} · {row.category ?? "unflagged"}</span></div>
                  </div>
                ))}
              </div>
            ) : <EmptyState>Missed samples are available after a run completes.</EmptyState>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
