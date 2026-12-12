from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import time
from typing import Any
from urllib.parse import urlparse

import yaml

from adapters.external_guard import GuardClient
from app.errors import GatewayError
from app.settings import GatewaySettings, GuardSettings


class GuardManager:
    def __init__(self, settings: GatewaySettings, guard: GuardSettings, adapter_config: dict[str, Any] | None) -> None:
        self.settings = settings
        self.guard = guard
        self.adapter_config = adapter_config
        self.manifest_path = settings.resolve(guard.manifest)
        self.manifest = yaml.safe_load(self.manifest_path.read_text(encoding="utf-8"))
        self.model = self.manifest["model"]
        model_dir = os.getenv("PGUARD_GUARD_MODEL_DIR", "").strip() or self.model["destination"]
        self.model_dir = settings.resolve(Path(model_dir))
        runtime_dir = settings.resolve(settings.data.runtime_dir)
        self.progress_path = runtime_dir / "guard-install-progress.json"
        self.install_marker = self.model_dir / ".pguard-installed.json"
        self.log_dir = settings.resolve(Path("temp/logs"))
        self._install_process: subprocess.Popen | None = None
        self._worker_process: subprocess.Popen | None = None
        self._client_instance: GuardClient | None = None
        self._worker_cache: dict[str, Any] | None = None
        self._worker_cache_at = 0.0

    def _client(self) -> GuardClient:
        if self.adapter_config is None:
            raise GatewayError("External guard is disabled", 503, "guard_disabled")
        if self._client_instance is None:
            self._client_instance = GuardClient(self.adapter_config)
        return self._client_instance

    def _installed(self) -> bool:
        if not self.install_marker.is_file():
            return False
        try:
            marker = json.loads(self.install_marker.read_text(encoding="utf-8"))
            return (
                marker.get("status") == "installed"
                and marker.get("revision") == self.model["revision"]
                and (self.model_dir / "model.safetensors").stat().st_size > 0
            )
        except (OSError, ValueError, KeyError):
            return False

    def _progress(self) -> dict[str, Any]:
        if not self.progress_path.is_file():
            return {}
        try:
            return json.loads(self.progress_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    async def status(self) -> dict[str, Any]:
        if self.adapter_config:
            now = time.monotonic()
            if self._worker_cache is None or now - self._worker_cache_at >= 2:
                self._worker_cache = await self._client().health()
                self._worker_cache_at = now
            worker = self._worker_cache
        else:
            worker = {"status": "disabled", "device": None, "error": None}
        installed = self._installed()
        progress = self._progress()
        worker_status = str(worker.get("status", "unavailable"))
        installing = self._install_process is not None and self._install_process.poll() is None
        if installing:
            state = "downloading"
        elif worker_status == "ready":
            state = "ready"
        elif worker_status == "loading":
            state = "loading"
        elif progress.get("status") == "downloading":
            state = "downloading"
        elif progress.get("status") == "failed":
            state = "failed"
        elif installed:
            state = "installed"
        elif worker_status == "failed":
            state = "failed"
        else:
            state = "not_installed"
        return {
            "state": state,
            "enabled": self.guard.enabled,
            "model": {
                "id": self.model["id"],
                "revision": self.model["revision"],
                "license": self.model["license"],
                "destination": str(self.model_dir),
            },
            "installed": installed,
            "worker": worker,
            "device": worker.get("device") or self.guard.runtime.device,
            "downloaded_bytes": int(progress.get("downloaded_bytes", 0)),
            "total_bytes": int(progress.get("total_bytes", 0)),
            "error": progress.get("error") or (worker.get("error") if worker_status == "failed" else None),
        }

    @staticmethod
    def _validate_url(value: str | None, label: str) -> str | None:
        if not value:
            return None
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password:
            raise GatewayError(f"{label} must be an HTTP URL without credentials", 400, "invalid_install_url")
        return value.rstrip("/")

    def _start_powershell(self, script: Path, args: list[str], log_name: str) -> subprocess.Popen:
        self.log_dir.mkdir(parents=True, exist_ok=True)
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        with (self.log_dir / f"{log_name}.out.log").open("ab") as stdout, \
             (self.log_dir / f"{log_name}.err.log").open("ab") as stderr:
            return subprocess.Popen(
                [
                    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", str(script), *args,
                ],
                cwd=self.settings.resolve(Path(".")),
                stdout=stdout,
                stderr=stderr,
                creationflags=flags,
            )

    def start_install(self, proxy: str | None = None, pip_index_url: str | None = None) -> dict[str, Any]:
        if self._install_process is not None and self._install_process.poll() is None:
            raise GatewayError("Guard installation is already running", 409, "guard_install_running")
        proxy = self._validate_url(proxy, "Proxy")
        pip_index_url = self._validate_url(pip_index_url, "Package index")
        args: list[str] = []
        if proxy:
            args += ["-Proxy", proxy]
        if pip_index_url:
            args += ["-PipIndexUrl", pip_index_url]
        self._install_process = self._start_powershell(
            self.settings.resolve(Path("deploy/install-guard.ps1")),
            args,
            "guard-install",
        )
        return {"started": True, "pid": self._install_process.pid}

    def start_worker(self) -> dict[str, Any]:
        if not self._installed():
            raise GatewayError("Install and verify the guard model first", 409, "guard_not_installed")
        if self._worker_process is not None and self._worker_process.poll() is None:
            return {"started": False, "pid": self._worker_process.pid}
        self._worker_process = self._start_powershell(
            self.settings.resolve(Path("deploy/local-guard-worker.ps1")),
            [],
            "guard-worker",
        )
        return {"started": True, "pid": self._worker_process.pid}

    async def test(self) -> dict[str, Any]:
        client = self._client()
        result = await client.start("Hello, this is a safe connectivity test.")
        try:
            return result
        finally:
            await client.close(str(result["session_id"]))

    async def aclose(self) -> None:
        if self._client_instance is not None:
            await self._client_instance.aclose()
            self._client_instance = None
