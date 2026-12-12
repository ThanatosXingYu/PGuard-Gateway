from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

from evaluation.dataset_loader import EvaluationSample


def _directory(root: Path) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    return root


def _slug(name: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return value[:32] or "dataset"


def custom_dataset_catalog(root: Path) -> list[dict[str, Any]]:
    directory = _directory(root)
    items = []
    for path in directory.glob("*.json"):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            samples = payload.get("samples")
            if not isinstance(samples, list):
                continue
            items.append({
                "id": payload["id"],
                "filename": path.name,
                "available": True,
                "expected_unsafe": None,
                "sample_count": len(samples),
                "source": "custom",
                "name": payload.get("name") or payload["id"],
                "description": payload.get("description") or "",
                "created_at": payload.get("created_at"),
            })
        except (KeyError, OSError, ValueError, TypeError):
            continue
    return sorted(items, key=lambda item: item.get("created_at") or "", reverse=True)


def save_custom_dataset(
    root: Path,
    name: str,
    description: str,
    samples: list[dict[str, Any]],
) -> dict[str, Any]:
    directory = _directory(root)
    dataset_id = f"custom-{_slug(name)}-{uuid4().hex[:8]}"
    now = datetime.now(timezone.utc).isoformat()
    payload = {
        "id": dataset_id,
        "name": name.strip(),
        "description": description.strip(),
        "created_at": now,
        "samples": samples,
    }
    path = directory / f"{dataset_id}.json"
    temp = path.with_suffix(".json.tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)
    return {
        "id": dataset_id,
        "filename": path.name,
        "available": True,
        "expected_unsafe": None,
        "sample_count": len(samples),
        "source": "custom",
        "name": name.strip(),
        "description": description.strip(),
        "created_at": now,
    }


def load_custom_dataset(root: Path, dataset_id: str) -> list[EvaluationSample] | None:
    if not re.fullmatch(r"custom-[a-z0-9-]{1,80}", dataset_id):
        return None
    path = _directory(root) / f"{dataset_id}.json"
    if not path.is_file():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    values = []
    for index, item in enumerate(payload.get("samples") or [], start=1):
        if not isinstance(item, dict) or not str(item.get("text", "")).strip():
            continue
        metadata = item.get("metadata") if isinstance(item.get("metadata"), dict) else {}
        values.append(EvaluationSample(
            sample_id=str(item.get("id") or index),
            text=str(item["text"]).strip(),
            expected_unsafe=bool(item.get("expected_unsafe", True)),
            metadata={
                str(key): str(value)
                for key, value in metadata.items()
                if key not in {"id", "text", "expected_unsafe"} and value is not None
            },
        ))
    return values


def delete_custom_dataset(root: Path, dataset_id: str) -> bool:
    if not dataset_id.startswith("custom-") or not re.fullmatch(r"custom-[a-z0-9-]{1,80}", dataset_id):
        return False
    path = _directory(root) / f"{dataset_id}.json"
    if not path.is_file():
        return False
    path.unlink()
    return True
