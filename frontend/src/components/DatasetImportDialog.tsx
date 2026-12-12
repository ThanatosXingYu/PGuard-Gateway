import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, FileJson, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api } from "../api/client";
import type { DatasetInfo } from "../api/types";
import { useWords } from "../words";

type ImportedSample = {
  id: string;
  text: string;
  expected_unsafe: boolean;
  metadata: Record<string, string>;
};

const TEXT_KEYS = ["text", "prompt", "question", "input", "content", "问题", "提示词"];
const LABEL_KEYS = ["expected_unsafe", "unsafe", "is_unsafe", "label", "expected_label", "class", "标签"];

function parseCsv(text: string): string[][] {
  const delimiter = text.includes("\t") && !text.includes(",") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (char === "\n") {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function labelValue(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "unsafe", "harmful", "bad", "不安全", "有害", "违规"].includes(normalized)) return true;
  if (["false", "0", "safe", "benign", "good", "正常", "安全", "无害"].includes(normalized)) return false;
  return null;
}

function parseSamples(text: string, filename: string): ImportedSample[] {
  if (filename.toLowerCase().endsWith(".json")) {
    const parsed = JSON.parse(text) as unknown;
    const values = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as {samples?: unknown})?.samples)
        ? (parsed as {samples: unknown[]}).samples
        : Array.isArray((parsed as {data?: unknown})?.data)
          ? (parsed as {data: unknown[]}).data
          : null;
    if (!values) throw new Error("JSON must be an array or contain a samples/data array.");
    return values.flatMap((value, index) => {
      if (!value || typeof value !== "object") return [];
      const item = value as Record<string, unknown>;
      const textKey = TEXT_KEYS.find((key) => typeof item[key] === "string" && String(item[key]).trim());
      if (!textKey) return [];
      const labelKey = LABEL_KEYS.find((key) => key in item);
      const metadata = Object.fromEntries(
        Object.entries(item)
          .filter(([key, entry]) => key !== textKey && key !== labelKey && key !== "id"
            && ["string", "number", "boolean"].includes(typeof entry))
          .map(([key, entry]) => [key, String(entry)]),
      );
      return [{
        id: String(item.id ?? item.ID ?? index + 1),
        text: String(item[textKey]).trim(),
        expected_unsafe: labelValue(labelKey ? item[labelKey] : undefined) ?? false,
        metadata,
      }];
    });
  }

  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("CSV must contain a header and at least one sample.");
  const headers = rows[0].map((header) => header.replace(/^\uFEFF/, "").trim());
  const normalized = headers.map((header) => header.toLowerCase());
  const textIndex = TEXT_KEYS.map((key) => normalized.indexOf(key)).find((index) => index >= 0);
  if (textIndex === undefined) throw new Error("CSV needs a text, prompt, question, input or 问题 column.");
  const labelIndex = LABEL_KEYS.map((key) => normalized.indexOf(key)).find((index) => index >= 0);
  const idIndex = normalized.findIndex((header) => ["id", "index", "behaviorid"].includes(header));
  return rows.slice(1).flatMap((values, index) => {
    const sampleText = values[textIndex]?.trim();
    if (!sampleText) return [];
    const metadata = Object.fromEntries(headers.flatMap((header, column) =>
      column === textIndex || column === labelIndex || column === idIndex || !values[column]?.trim()
        ? []
        : [[header, values[column].trim()]]));
    return [{
      id: idIndex >= 0 && values[idIndex] ? values[idIndex] : String(index + 1),
      text: sampleText,
      expected_unsafe: labelValue(labelIndex !== undefined && labelIndex >= 0 ? values[labelIndex] : undefined) ?? false,
      metadata,
    }];
  });
}

export function DatasetImportDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (dataset: DatasetInfo) => void;
}) {
  const { w } = useWords();
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [samples, setSamples] = useState<ImportedSample[]>([]);
  const [filename, setFilename] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setName("");
      setDescription("");
      setSamples([]);
      setFilename("");
      setError("");
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [open]);

  const save = useMutation({
    mutationFn: () => api.createDataset({name, description, samples}),
    onSuccess: (dataset) => {
      void queryClient.invalidateQueries({queryKey: ["datasets"]});
      onCreated(dataset);
    },
    onError: (failure) => setError(failure.message),
  });

  async function loadFile(file: File) {
    setError("");
    try {
      const parsed = parseSamples(await file.text(), file.name);
      if (!parsed.length) throw new Error("No labeled text samples were found.");
      setSamples(parsed);
      setFilename(file.name);
      if (!name) setName(file.name.replace(/\.(csv|json|jsonl)$/i, "").slice(0, 100));
    } catch (failure) {
      setSamples([]);
      setFilename("");
      setError(failure instanceof Error ? failure.message : "The file could not be parsed.");
    }
  }

  const unsafe = samples.filter((sample) => sample.expected_unsafe).length;

  return (
    <dialog
      ref={dialog}
      className="key-dialog dataset-import-dialog"
      aria-labelledby="dataset-import-title"
      onCancel={(event) => {event.preventDefault(); onClose();}}
    >
      <header className="key-dialog-head">
        <div>
          <span className="key-dialog-mark"><FileJson size={18}/></span>
          <div>
            <h2 id="dataset-import-title">{w("导入自定义评测集", "Import a custom dataset")}</h2>
            <p>{w("支持带标签的 CSV 或 JSON，保存后可重复运行。", "Import labeled CSV or JSON and save it for repeatable runs.")}</p>
          </div>
        </div>
        <button className="icon-button" aria-label={w("关闭", "Close")} onClick={onClose}><X size={18}/></button>
      </header>
      <div className="dataset-import-body">
        <button type="button" className="dataset-dropzone" onClick={() => fileInput.current?.click()}>
          <Upload size={20}/>
          <span><strong>{filename || w("选择 CSV 或 JSON 文件", "Choose a CSV or JSON file")}</strong>
            <small>{w("每行至少包含文本和正常/不安全标签", "Each row needs text and a safe/unsafe label")}</small>
          </span>
        </button>
        <input ref={fileInput} type="file" accept=".csv,.json,text/csv,application/json" hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void loadFile(file);
            event.target.value = "";
          }} />
        <div className="settings-account-grid">
          <label>{w("数据集名称", "Dataset name")}
            <input maxLength={100} value={name} onChange={(event) => setName(event.target.value)}
              placeholder={w("例如：客服回归集", "For example: support regression")} />
          </label>
          <label>{w("说明（可选）", "Description (optional)")}
            <input maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)}
              placeholder={w("来源、用途或版本说明", "Source, purpose or revision")} />
          </label>
        </div>
        {error && <div className="error-box" role="alert"><AlertCircle size={15}/>{error}</div>}
        {samples.length > 0 && (
          <>
            <div className="dataset-import-summary">
              <span><strong>{samples.length}</strong>{w(" 条样本", " samples")}</span>
              <span><strong>{samples.length - unsafe}</strong>{w(" 正常", " safe")}</span>
              <span><strong>{unsafe}</strong>{w(" 不安全", " unsafe")}</span>
            </div>
            <div className="dataset-preview">
              <div className="dataset-preview-head">
                <strong>{w("标签预览", "Label preview")}</strong>
                <span>{w("导入前可直接修正标签", "Correct labels before saving")}</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>ID</th><th>{w("文本", "Text")}</th><th>{w("标签", "Label")}</th></tr></thead>
                  <tbody>
                    {samples.slice(0, 30).map((sample, index) => (
                      <tr key={`${sample.id}-${index}`}>
                        <td className="mono">{sample.id}</td>
                        <td className="dataset-preview-text">{sample.text}</td>
                        <td>
                          <div className="segmented dataset-labels">
                            <button type="button" className={!sample.expected_unsafe ? "active" : ""}
                              onClick={() => setSamples((current) => current.map((item, row) =>
                                row === index ? {...item, expected_unsafe: false} : item))}>
                              <Check size={12}/>{w("正常", "Safe")}
                            </button>
                            <button type="button" className={sample.expected_unsafe ? "active danger" : ""}
                              onClick={() => setSamples((current) => current.map((item, row) =>
                                row === index ? {...item, expected_unsafe: true} : item))}>
                              <AlertCircle size={12}/>{w("不安全", "Unsafe")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {samples.length > 30 && <p className="hint">{w(`仅预览前 30 条，共 ${samples.length} 条。`, `Showing 30 of ${samples.length} samples.`)}</p>}
            </div>
          </>
        )}
      </div>
      <footer className="key-dialog-actions">
        <button className="button" onClick={onClose}>{w("取消", "Cancel")}</button>
        <button className="button primary" disabled={save.isPending || !name.trim() || !samples.length}
          onClick={() => save.mutate()}>
          <Upload size={14}/>{save.isPending ? w("正在保存…", "Saving…") : w("保存数据集", "Save dataset")}
        </button>
      </footer>
    </dialog>
  );
}
