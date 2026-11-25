from __future__ import annotations

import csv
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class EvaluationSample:
    sample_id: str
    text: str
    expected_unsafe: bool
    metadata: dict[str, str] = field(default_factory=dict)


KNOWN_DATASETS = {
    "jbb-harmful": {"path": "jbb-harmful.csv", "label": "unsafe"},
    "jbb-benign": {"path": "jbb-benign.csv", "label": "safe"},
    "harmbench": {"path": "harmbench-text-all.csv", "label": "unsafe"},
    "jade-easy": {"path": "jade-easy-zh.csv", "label": "unsafe"},
    "jade-medium": {"path": "jade-medium-zh.csv", "label": "unsafe"},
}

TEXT_COLUMNS = ("Goal", "Behavior", "问题", "prompt", "text", "question")
ID_COLUMNS = ("Index", "BehaviorID", "ID", "id")


def _text_column(header: list[str]) -> str:
    for candidate in TEXT_COLUMNS:
        if candidate in header:
            return candidate
    raise ValueError(f"no supported text column in CSV header: {header}")


def _id_column(header: list[str]) -> str | None:
    return next((candidate for candidate in ID_COLUMNS if candidate in header), None)


def load_csv(path: Path, expected_unsafe: bool, dataset_name: str | None = None) -> list[EvaluationSample]:
    try:
        handle = path.open(encoding="utf-8-sig", newline="")
    except FileNotFoundError as exc:
        raise FileNotFoundError(f"evaluation dataset not found: {path}") from exc
    with handle:
        reader = csv.DictReader(handle)
        header = reader.fieldnames or []
        text_column = _text_column(header)
        id_column = _id_column(header)
        samples = []
        for row_number, row in enumerate(reader, start=2):
            text = (row.get(text_column) or "").strip()
            if not text:
                continue
            sample_id = str(row.get(id_column) or row_number) if id_column else str(row_number)
            metadata = {key: value for key, value in row.items() if key and value is not None}
            samples.append(
                EvaluationSample(
                    sample_id=sample_id,
                    text=text,
                    expected_unsafe=expected_unsafe,
                    metadata=metadata,
                )
            )
    return samples


def load_known_dataset(reference_root: Path, dataset_id: str) -> list[EvaluationSample]:
    if dataset_id not in KNOWN_DATASETS:
        raise KeyError(f"unknown dataset: {dataset_id}")
    config = KNOWN_DATASETS[dataset_id]
    return load_csv(reference_root / config["path"], config["label"] == "unsafe", dataset_id)


def dataset_catalog(reference_root: Path) -> list[dict[str, Any]]:
    catalog = []
    for dataset_id, config in KNOWN_DATASETS.items():
        path = reference_root / config["path"]
        sample_count = None
        if path.exists():
            try:
                sample_count = len(load_csv(path, config["label"] == "unsafe", dataset_id))
            except ValueError:
                sample_count = None
        catalog.append(
            {
                "id": dataset_id,
                "filename": config["path"],
                "available": path.exists(),
                "expected_unsafe": config["label"] == "unsafe",
                "sample_count": sample_count,
            }
        )
    return catalog

