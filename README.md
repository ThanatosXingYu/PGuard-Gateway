# PGuard Gateway

An OpenAI-compatible gateway and observability console for native PGuard safety backends.

PGuard Gateway wraps PGuard-enabled inference services in `/v1/chat/completions` and
`/v1/responses`, maps model-internal `guard_logits` into policy events, and provides
auditing, backend health, evaluations, and a React control console.

## Capability modes

The gateway never presents a plain proxy as native PGuard. Backend health and the UI
show one of these capability profiles:

- `native_sglang`: SGLang plus PGuard, with guard metadata and native interrupt.
- `mock_native`: deterministic native-shaped events for local development and tests.
- `hf_local`: the Qwen3-8B HF query adapter, query scoring only.
- `proxy`: a generic OpenAI-compatible backend without guard metadata.

## Local development

Python 3.11+ and Node.js 20+ are recommended.

```powershell
python -m venv temp/.venv
.\temp\.venv\Scripts\python -m pip install -e ".[dev]"
.\temp\.venv\Scripts\python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```

In another terminal:

```powershell
npm --prefix frontend install
npm --prefix frontend run dev
```

The default configuration uses the deterministic `mock-native` backend so the full
streaming and policy path works without model weights. Copy `.env.example` to `.env`
for local overrides. Runtime databases and policy state stay under `.runtime/`.

The local console defaults to the fixed username `PGuard` and test password `123456`.
Change `PGUARD_AUTH_PASSWORD` before exposing the console outside a local test
environment. OpenAI SDK clients use `PGUARD_API_KEY` as a bearer key on `/v1`; that
key does not grant access to the management API.

## 第一次使用

1. 登录后，点击首页的 **添加模型**，或在左侧打开 **模型管理**。
2. 在同一张表单填写本机软件或云端服务给出的 Base URL、API Key 和模型 ID。
3. 点击 **读取可用模型**，选中模型名称。用 **测试连通性** 查看往返耗时，保存后点 **测试回复** 确认模型能返回 `ok`。
4. 在模型旁点击 **试用**，发送一条消息。收到回答后点击 **查看本次请求记录**。
5. 还没有自己的模型时，打开 **新手教程 → 先试用演示**。要练习调整规则，打开 **保护策略 → 复制为新方案**。

工作台的 **测试样本库** 收录本机 JADE-Easy 和 JailbreakBench 的已审核片段，支持搜索、筛选和随机抽取。
系统设置可选择随机范围或关闭打开页面时的自动填入。保留同一模型和提示词，
依次运行 **无保护**、**基础保护**、**严格保护**，即可对比网关给出的处理结果。
内置演示使用固定回答和模拟评分。真实模型提供风险评分时，网关才能应用分数规则。

The console defaults to Chinese and provides an English switch. To route most
requests to a cloud-compatible provider, configure `PGUARD_ONLINE_BASE_URL`,
`PGUARD_ONLINE_MODEL`, and `ONLINE_PROVIDER_API_KEY`, then set
`PGUARD_DEFAULT_BACKEND=remote-model`. The Playground still allows per-request
backend selection.

## Repository layout

- `backend/`: FastAPI gateway, adapters, policy engine, audit, evaluations.
- `frontend/`: React/Vite control console.
- `configs/`: gateway, backend, and policy configuration.
- `deploy/`: one-command local launchers.
- `docs/`: API, architecture, policy, and deployment notes.
- `temp/`: local design material and disposable tooling, excluded from Git.

## Verification

```powershell
.\temp\.venv\Scripts\python -m pytest backend/tests
npm --prefix frontend run build
python scripts/smoke_test.py
```

See [docs/api.md](docs/api.md), [docs/policy.md](docs/policy.md), and
[docs/deployment.md](docs/deployment.md) for the operational contract.
