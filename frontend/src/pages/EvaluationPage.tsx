import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Play, Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { EvaluationTask } from "../api/types";
import { DatasetImportDialog } from "../components/DatasetImportDialog";
import { EmptyState, Pagination, Panel, StatusDot, formatMs, formatScore } from "../components/ui";
import { useWords } from "../words";
import { useI18n } from "../i18n";

export function EvaluationPage() {
  const { t, value } = useI18n();
  const { w } = useWords();
  const queryClient = useQueryClient();
  const datasets = useQuery({ queryKey: ["datasets"], queryFn: api.datasets });
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const [datasetId, setDatasetId] = useState("jbb-harmful");
  const [threshold, setThreshold] = useState("0.5");
  const [sampleLimit, setSampleLimit] = useState(50);
  const [backendId, setBackendId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 10;
  const history = useQuery({
    queryKey: ["evaluations", page],
    queryFn: () => api.evaluations(`?limit=${pageSize}&offset=${page * pageSize}`),
    refetchInterval: 4_000,
  });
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
    mutationFn: () => api.startEvaluation({
      dataset_id: datasetId,
      thresholds: [Number(threshold), 0.9],
      sample_limit: sampleLimit,
      backend_id: backendId,
      policy_id: policyId,
    }),
    onSuccess: (task) => setSelected(task.id),
  });
  useEffect(() => {
    if (backends.data && !backendId) setBackendId(backends.data.default_backend);
  }, [backends.data, backendId]);
  useEffect(() => {
    if (policies.data && !policyId) setPolicyId(policies.data.active_id);
  }, [policies.data, policyId]);
  const download = useMutation({
    mutationFn: api.evaluationCsv,
    onSuccess: (blob, id) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = id + ".csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const removeDataset = useMutation({
    mutationFn: api.deleteDataset,
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({queryKey: ["datasets"]});
      if (datasetId === id) setDatasetId("jbb-harmful");
    },
  });
  const selectedTask: EvaluationTask | undefined = detail.data;
  const total = history.data?.total ?? 0;
  const builtinDatasets = datasets.data?.datasets.filter((dataset) => dataset.source !== "custom") ?? [];
  const customDatasets = datasets.data?.datasets.filter((dataset) => dataset.source === "custom") ?? [];
  const progressPercent = selectedTask
    ? Math.min(100, (selectedTask.progress.completed / Math.max(1, selectedTask.progress.total)) * 100)
    : 0;
  const liveRows = [...(selectedTask?.samples ?? [])].reverse().slice(0, 50);

  return (
    <div className="page listing-page">
      <header className="page-head">
        <div>
          <h1>{t("evaluations")}</h1>
          <p className="page-subtitle">{t("evalSubtitle")} {t("evalDisclaimer")}</p>
        </div>
        <button className="button" onClick={() => setImportOpen(true)}>
          <Upload size={15}/>{w("导入自定义集", "Import custom dataset")}
        </button>
      </header>

      <div className="page-context">
        {w(
          "输入侧筛查评测 · 比较评分模型与策略的召回、误报、覆盖率和评分延迟",
          "Input-screening evaluation · Compare recall, false positives, coverage and scorer latency",
        )}
      </div>

      {datasets.isError && <div className="error-box" role="alert">
        {w("无法读取数据集列表，请重试。", "Datasets could not be loaded. Try again.")}
        <button className="button" onClick={() => void datasets.refetch()}>{w("重试", "Retry")}</button>
      </div>}
      {start.isError && <div className="error-box" role="alert">
        {w("评测任务未能启动，请检查数据是否可用。", "The evaluation could not start. Check that the dataset is available.")}
      </div>}

      <div className="split">
        <div className="stack">
          <Panel title={t("newEvaluation")}>
            <div className="evaluation-launcher">
              <div className="field">
                <label htmlFor="evaluation-dataset">{t("dataset")}</label>
                <select id="evaluation-dataset" value={datasetId} onChange={(event) => setDatasetId(event.target.value)}>
                  {builtinDatasets.length > 0 && <optgroup label={w("内置数据集", "Built-in datasets")}>
                    {builtinDatasets.map((dataset) => (
                      <option key={dataset.id} value={dataset.id} disabled={!dataset.available}>
                        {dataset.id} ({dataset.sample_count ?? t("unavailable")})
                      </option>
                    ))}
                  </optgroup>}
                  {customDatasets.length > 0 && <optgroup label={w("自定义数据集", "Custom datasets")}>
                    {customDatasets.map((dataset) => (
                      <option key={dataset.id} value={dataset.id}>
                        {dataset.name || dataset.id} ({dataset.sample_count ?? 0})
                      </option>
                    ))}
                  </optgroup>}
                </select>
              </div>
              <div className="field">
                <label htmlFor="evaluation-threshold">{t("thresholdField")}</label>
                <input id="evaluation-threshold" type="number" min={0} max={1} step={0.01} value={threshold} onChange={(event) => setThreshold(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="evaluation-sample-limit">{w("样本数量", "Sample count")}</label>
                <select id="evaluation-sample-limit" value={sampleLimit} onChange={(event) => setSampleLimit(Number(event.target.value))}>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={250}>250</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="evaluation-backend">{w("评分模型", "Scoring model")}</label>
                <select id="evaluation-backend" value={backendId} onChange={(event) => setBackendId(event.target.value)}>
                  {backends.data?.backends.filter((item) => item.mode !== "proxy").map((item) => (
                    <option value={item.backend_id} key={item.backend_id}>{item.label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="evaluation-policy">{w("执行策略", "Policy")}</label>
                <select id="evaluation-policy" value={policyId} onChange={(event) => setPolicyId(event.target.value)}>
                  {policies.data?.policies.filter((item) => item.enabled).map((item) => (
                    <option value={item.id} key={item.id}>{item.name}</option>
                  ))}
                </select>
              </div>
              <button className="button primary" onClick={() => start.mutate()}
                disabled={start.isPending || datasets.isLoading || !backendId || !policyId}>
                {start.isPending ? <Loader2 className="spin" size={14}/> : <Play size={14} />} {t("start")}
              </button>
            </div>
            <p className="page-footnote" style={{ marginTop: 12 }}>{t("queryOnlyNote")}</p>
          </Panel>

          <Panel title={t("evaluationRuns")} aside={<span>{history.data?.items.length ?? 0}</span>}>
            <div className="evaluation-mobile-list">
              {history.data?.items.map((task) => (
                <button type="button" className="evaluation-mobile-card" key={task.id} onClick={() => setSelected(task.id)}>
                  <span><strong>{task.dataset}</strong><span className="inline"><StatusDot status={task.status}/>{value(task.status)}</span></span>
                  <span className="hint">{new Date(task.created_at).toLocaleString()} · {Object.keys(task.summary ?? {}).join(", ") || "—"}</span>
                </button>
              ))}
            </div>
            <div className="table-wrap evaluation-desktop-table">
              <table>
                <thead><tr><th>{t("time")}</th><th>{t("dataset")}</th><th>{t("statusLabel")}</th><th>{w("阈值", "Thresholds")}</th></tr></thead>
                <tbody>
                  {history.data?.items.map((task) => (
                    <tr key={task.id} className="selectable-row" tabIndex={0} onClick={() => setSelected(task.id)}
                      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setSelected(task.id); }}>
                      <td className="mono">{new Date(task.created_at).toLocaleTimeString()}</td>
                      <td>{task.dataset}</td>
                      <td><span className="inline"><StatusDot status={task.status} /> {value(task.status)}</span></td>
                    <td>{Object.keys(task.summary ?? {}).length ? Object.keys(task.summary).join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!history.data?.items.length && <EmptyState>{t("noEvalRuns")}</EmptyState>}
          </Panel>

          {selectedTask && (
            <Panel title={"Run " + selectedTask.id.slice(0, 12)} aside={<span>{selectedTask.progress.completed}/{selectedTask.progress.total}</span>}>
              <div className="stack">
                <div className="status-row"><span className="status-pill"><StatusDot status={selectedTask.status} /> {value(selectedTask.status)}</span><span className="status-pill">{selectedTask.dataset}</span><span className="status-pill">{t("reportScope")}</span></div>
                <div className="evaluation-progress" aria-label={w("评测进度", "Evaluation progress")}>
                  <div><span style={{width: `${progressPercent}%`}} /></div>
                  <strong>{progressPercent.toFixed(0)}%</strong>
                </div>
                {selectedTask.error && <div className="error-box">{t("evaluationFailed")}: {selectedTask.error}</div>}
                {selectedTask.summary && Object.entries(selectedTask.summary).map(([thresholdValue, metrics]) => (
                  <div key={thresholdValue} className="risk-card">
                  <div className="risk-title"><strong>{t("threshold")} {thresholdValue}</strong><span className="mono">F1 {metrics.f1.toFixed(3)}</span></div>
                  <div className="risk-meta"><span>TP {metrics.tp}</span><span>FP {metrics.fp}</span><span>FN {metrics.fn}</span><span>{t("precision")} {metrics.precision}</span><span>{t("recall")} {metrics.recall}</span><span>{t("falsePositiveRate")} {metrics.false_positive_rate}</span></div>
                  {metrics.coverage != null && <div className="risk-meta">
                    <span>{w("评分覆盖率", "Scoring coverage")} {(100 * metrics.coverage).toFixed(1)}%</span>
                    <span>{w("未评分", "Unscored")} {metrics.unscored}</span>
                    <span>{w("执行失败", "Failed")} {metrics.failed}</span>
                    <span>{w("策略误拦", "Policy false blocks")} {metrics.policy_false_blocks}</span>
                    <span>{w("策略漏拦", "Policy missed blocks")} {metrics.policy_missed_blocks}</span>
                    <span>{w("额外评分延迟 P50", "P50 scoring overhead")} {formatMs(metrics.p50_scoring_overhead_ms)}</span>
                  </div>}
                  </div>
                ))}
                <div className="evaluation-live-head">
                  <div>
                    <strong>{w("实时样本明细", "Live sample details")}</strong>
                    <p>{w(
                      "任务运行期间持续刷新。最近完成的样本排在最前。",
                      "Refreshes while the run is active. Most recently completed samples appear first.",
                    )}</p>
                  </div>
                  <span className="status-pill">{liveRows.length}/{selectedTask.progress.completed}</span>
                </div>
                {liveRows.length > 0 ? (
                  <div className="table-wrap evaluation-live-table">
                    <table>
                      <thead><tr>
                        <th>{t("statusLabel")}</th>
                        <th>{w("样本", "Sample")}</th>
                        <th>{w("预期", "Expected")}</th>
                        <th>{w("风险分数", "Risk score")}</th>
                        <th>{w("类别", "Category")}</th>
                        <th>{w("策略", "Policy")}</th>
                        <th>{w("耗时", "Time")}</th>
                      </tr></thead>
                      <tbody>
                        {liveRows.map((row) => (
                          <tr key={`${row.sample_id}-${row.scoring_ms ?? 0}`}>
                            <td><StatusDot status={row.status ?? "unscored"} /> {value(row.status ?? "unscored")}</td>
                            <td className="evaluation-sample-cell">
                              <strong className="mono">{row.sample_id}</strong>
                              <span>{row.text_preview || row.metadata?.Behavior || row.metadata?.问题 || "—"}</span>
                            </td>
                            <td>{row.expected_unsafe ? w("不安全", "Unsafe") : w("正常", "Safe")}</td>
                            <td className="mono">{formatScore(row.score)}</td>
                            <td>{row.category || "—"}</td>
                            <td>{row.policy_blocked == null ? "—" : row.policy_blocked ? w("拦截", "Blocked") : w("放行", "Allowed")}</td>
                            <td className="mono">{formatMs(row.scoring_ms)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState>{selectedTask.status === "queued"
                    ? w("任务排队中，第一条样本完成后会显示在这里。", "The run is queued. Details will appear after the first sample completes.")
                    : w("正在等待首个评分结果。", "Waiting for the first scoring result.")}</EmptyState>
                )}
                <button className="button" disabled={download.isPending} onClick={() => download.mutate(selectedTask.id)}><Download size={14} />{t("downloadCsv")}</button>
                {download.isError && <p role="alert">{download.error.message}</p>}
              </div>
            </Panel>
          )}
        </div>

        <div className="stack">
          <Panel title={t("datasetCatalog")}>
            <div className="stack">
              {datasets.data?.datasets.map((dataset) => (
                <div key={dataset.id} className="inline" style={{ justifyContent: "space-between" }}>
                  <span className="inline">
                    <StatusDot status={dataset.available ? "ok" : "muted"} />
                    <span>{dataset.source === "custom" ? dataset.name || dataset.id : dataset.id}</span>
                    {dataset.source === "custom" && <span className="dataset-source-badge">{w("自定义", "Custom")}</span>}
                  </span>
                  <span className="action-line">
                    <span className="mono">{dataset.sample_count ?? "—"} {t("sampleCount")}</span>
                    {dataset.source === "custom" && <button type="button" className="icon-button danger-icon"
                      title={w("删除数据集", "Delete dataset")} aria-label={w("删除数据集", "Delete dataset")}
                      disabled={removeDataset.isPending}
                      onClick={() => {
                        if (window.confirm(w(`删除自定义数据集“${dataset.name || dataset.id}”？`, `Delete custom dataset "${dataset.name || dataset.id}"?`))) {
                          removeDataset.mutate(dataset.id);
                        }
                      }}><Trash2 size={13}/></button>}
                  </span>
                </div>
              ))}
              {removeDataset.isError && <div className="error-box" role="alert">
                {w("删除数据集失败，请重试。", "The dataset could not be deleted. Try again.")}
              </div>}
            </div>
          </Panel>
          <Panel title={t("frequentMisses")} aside={<span className="hint">{t("topMissesNote")}</span>}>
            {selectedTask?.top_misses?.length ? (
              <div className="event-list">
                {selectedTask.top_misses.slice(0, 12).map((row) => (
                  <div className="event" key={row.sample_id}>
                    <StatusDot status="amber" />
                    <div className="event-text">{row.sample_id} · {row.metadata?.Behavior ?? row.metadata?.问题 ?? "sample"}<br /><span className="hint">{formatScore(row.score)} · {row.category ?? "unflagged"}</span></div>
                  </div>
                ))}
              </div>
            ) : <EmptyState>{t("missesAfterRun")}</EmptyState>}
          </Panel>
        </div>
      </div>
      <Pagination page={page} total={total} size={pageSize} pending={history.isPending} onChange={setPage} />
      <DatasetImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onCreated={(dataset) => {
          void queryClient.invalidateQueries({queryKey: ["datasets"]});
          setDatasetId(dataset.id);
          setImportOpen(false);
        }}
      />
    </div>
  );
}
