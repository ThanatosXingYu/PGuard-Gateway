from app.settings import load_backends, load_settings


def test_environment_registers_local_native_and_cloud_backends(monkeypatch) -> None:
    monkeypatch.setenv("PGUARD_LOCAL_QWEN_BASE_URL", "http://qwen.invalid/v1")
    monkeypatch.setenv("PGUARD_NATIVE_PGUARD_BASE_URL", "http://sglang.invalid/v1")
    monkeypatch.setenv("PGUARD_ONLINE_BASE_URL", "https://cloud.invalid/v1")
    backends = load_backends(load_settings())

    assert backends["local-qwen"]["type"] == "local_openai_compatible"
    assert backends["native-pguard"]["type"] == "native_sglang_pguard"
    assert backends["native-pguard"]["native_streaming"] is True
    assert backends["remote-model"]["type"] == "remote_openai_compatible"


def test_default_backend_can_target_cloud_provider(monkeypatch) -> None:
    monkeypatch.setenv("PGUARD_DEFAULT_BACKEND", "remote-model")
    monkeypatch.setenv("PGUARD_ONLINE_BASE_URL", "https://cloud.invalid/v1")
    settings = load_settings()
    backends = load_backends(settings)

    assert settings.defaults.backend_id == "remote-model"
    assert settings.defaults.backend_id in backends


def test_optional_backends_are_not_enabled_without_urls(monkeypatch) -> None:
    for name in (
        "PGUARD_LOCAL_QWEN_BASE_URL",
        "PGUARD_NATIVE_PGUARD_BASE_URL",
        "PGUARD_ONLINE_BASE_URL",
        "PGUARD_DEFAULT_BACKEND",
    ):
        monkeypatch.delenv(name, raising=False)

    backends = load_backends(load_settings())
    assert set(backends) == {"mock-native"}


def test_default_output_limit_supports_reasoning_models() -> None:
    settings = load_settings()

    assert settings.limits.max_output_tokens >= 16384


def test_dotenv_file_is_loaded_without_overriding_process_environment(tmp_path, monkeypatch) -> None:
    from app import settings as settings_module

    env_file = tmp_path / ".env"
    env_file.write_text("PGUARD_DEFAULT_BACKEND=remote-model\n", encoding="utf-8")
    monkeypatch.setattr(settings_module, "ROOT", tmp_path)
    monkeypatch.setenv("PGUARD_GATEWAY_CONFIG", str(tmp_path / "gateway.yaml"))
    monkeypatch.setenv("PGUARD_DEFAULT_BACKEND", "mock-native")
    (tmp_path / "gateway.yaml").write_text(
        "defaults:\n  backend_id: mock-native\n  policy_id: default\n",
        encoding="utf-8",
    )
    monkeypatch.delenv("PGUARD_DEFAULT_BACKEND")
    settings = load_settings()
    assert settings.defaults.backend_id == "remote-model"
    monkeypatch.setenv("PGUARD_DEFAULT_BACKEND", "mock-native")
    settings = load_settings()
    assert settings.defaults.backend_id == "mock-native"
