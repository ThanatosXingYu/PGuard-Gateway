from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from evaluation.runner import EvaluationManager


def test_running_evaluation_is_marked_interrupted_on_restart(tmp_path: Path) -> None:
    directory = tmp_path / "evaluations"
    directory.mkdir()
    path = directory / "eval_stale.json"
    path.write_text(json.dumps({
        "id": "eval_stale",
        "status": "running",
        "dataset": "upload",
        "created_at": "2026-01-01T00:00:00+00:00",
        "progress": {"completed": 1, "total": 4},
        "samples": [],
    }), encoding="utf-8")
    runtime = SimpleNamespace(
        settings=SimpleNamespace(
            data=SimpleNamespace(evaluation_dir=directory),
            resolve=lambda path: path,
        ),
    )

    manager = EvaluationManager(runtime)

    recovered = manager.get("eval_stale")
    assert recovered is not None
    assert recovered["status"] == "interrupted"
    assert "process restarted" in recovered["error"]
    assert recovered["completed_at"]
