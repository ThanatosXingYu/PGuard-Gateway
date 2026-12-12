from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import yaml


ROOT = Path(__file__).resolve().parents[1]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_manifest(manifest: dict) -> tuple[dict, list[dict]]:
    model = manifest.get("model")
    sources = manifest.get("sources")
    files = manifest.get("files")
    if not isinstance(model, dict) or not isinstance(sources, dict) or not isinstance(files, list):
        raise ValueError("manifest must contain model, sources and files")
    if not model.get("revision") or not model.get("license") or not model.get("destination"):
        raise ValueError("manifest model metadata is incomplete")
    roots = [sources.get("primary"), *(sources.get("mirrors") or [])]
    if not all(isinstance(root, str) and root.startswith("https://") for root in roots):
        raise ValueError("manifest sources must use HTTPS")
    seen: set[str] = set()
    for row in files:
        path = str(row.get("path", ""))
        target = Path(path)
        if not path or target.is_absolute() or ".." in target.parts or path in seen:
            raise ValueError(f"unsafe or duplicate manifest path: {path!r}")
        if int(row.get("size", 0)) <= 0 or len(str(row.get("sha256", ""))) != 64:
            raise ValueError(f"invalid size or SHA256 for {path}")
        seen.add(path)
    return model, files


def write_progress(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def verify_file(path: Path, row: dict) -> bool:
    return path.is_file() and path.stat().st_size == int(row["size"]) and sha256_file(path) == row["sha256"]


def download_file(
    url: str,
    path: Path,
    row: dict,
    retries: int,
    progress_path: Path,
    total_bytes: int,
    completed_bytes: int,
) -> None:
    size = int(row["size"])
    for attempt in range(1, retries + 1):
        offset = path.stat().st_size if path.exists() else 0
        if offset > size:
            path.unlink()
            offset = 0
        headers = {"User-Agent": "PGuard-Gateway/0.1"}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        request = Request(url, headers=headers)
        try:
            with urlopen(request, timeout=60) as response:
                if offset and response.status != 206:
                    offset = 0
                mode = "ab" if offset else "wb"
                reported = offset
                with path.open(mode) as handle:
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        handle.write(chunk)
                        handle.flush()
                        if path.stat().st_size > size:
                            raise ValueError("downloaded file exceeded manifest size")
                        if path.stat().st_size - reported >= 16 * 1024 * 1024:
                            reported = path.stat().st_size
                            write_progress(progress_path, {
                                "status": "downloading",
                                "downloaded_bytes": completed_bytes + reported,
                                "total_bytes": total_bytes,
                                "error": None,
                            })
            if verify_file(path, row):
                return
            path.unlink(missing_ok=True)
        except (HTTPError, URLError, TimeoutError, OSError, ValueError):
            if attempt == retries:
                raise
            time.sleep(min(2 * attempt, 8))


def file_urls(sources: dict, revision: str, file_path: str) -> list[str]:
    roots = [sources["primary"], *(sources.get("mirrors") or [])]
    return [f"{root.rstrip('/')}/resolve/{revision}/{file_path}" for root in roots]


def main() -> int:
    parser = argparse.ArgumentParser(description="Install and verify the pinned Qwen3Guard model.")
    parser.add_argument("--manifest", type=Path, default=ROOT / "configs/qwen3guard-model.yaml")
    parser.add_argument("--dest", type=Path)
    parser.add_argument("--offline-dir", type=Path)
    parser.add_argument("--progress", type=Path, default=ROOT / ".runtime/guard-install-progress.json")
    parser.add_argument("--retries", type=int, default=3)
    args = parser.parse_args()
    manifest = yaml.safe_load(args.manifest.read_text(encoding="utf-8"))
    model, files = validate_manifest(manifest)
    destination = args.dest or Path(os.getenv("PGUARD_GUARD_MODEL_DIR", "").strip() or str(model["destination"]))
    destination = destination if destination.is_absolute() else ROOT / destination
    destination.mkdir(parents=True, exist_ok=True)
    total = sum(int(row["size"]) for row in files)
    write_progress(args.progress, {
        "status": "downloading", "downloaded_bytes": 0, "total_bytes": total, "error": None,
    })
    try:
        completed = 0
        for row in files:
            target = destination / row["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            if verify_file(target, row):
                completed += int(row["size"])
                continue
            if args.offline_dir:
                source = args.offline_dir / row["path"]
                if not verify_file(source, row):
                    raise ValueError(f"offline model file is missing or corrupt: {row['path']}")
                shutil.copyfile(source, target)
                if not verify_file(target, row):
                    raise ValueError(f"copied model file failed verification: {row['path']}")
            else:
                last_error: Exception | None = None
                for url in file_urls(manifest["sources"], model["revision"], row["path"]):
                    try:
                        download_file(
                            url, target, row, args.retries,
                            args.progress, total, completed,
                        )
                        last_error = None
                        break
                    except Exception as exc:
                        last_error = exc
                if last_error is not None:
                    raise last_error
            completed += int(row["size"])
            write_progress(args.progress, {
                "status": "downloading", "downloaded_bytes": completed, "total_bytes": total, "error": None,
            })
        write_progress(args.progress, {
            "status": "installed", "downloaded_bytes": total, "total_bytes": total, "error": None,
        })
        (destination / ".pguard-installed.json").write_text(json.dumps({
            "status": "installed",
            "model": model["id"],
            "revision": model["revision"],
            "license": model["license"],
            "verified_at": int(time.time()),
            "files": [{"path": row["path"], "sha256": row["sha256"]} for row in files],
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        return 0
    except Exception as exc:
        write_progress(args.progress, {
            "status": "failed", "downloaded_bytes": 0, "total_bytes": total, "error": f"{type(exc).__name__}:{exc}",
        })
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
