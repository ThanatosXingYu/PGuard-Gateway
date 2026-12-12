import pytest


@pytest.fixture(autouse=True)
def isolate_runtime(tmp_path, monkeypatch):
    monkeypatch.setenv("PGUARD_RUNTIME_DIR", str(tmp_path / "state"))
    monkeypatch.setenv("PGUARD_EXTERNAL_GUARD_ENABLED", "0")
