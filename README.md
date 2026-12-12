<p align="center">
  <img src="./frontend/public/pguard-mark.svg" width="104" height="104" alt="PGuard Gateway logo" />
</p>

<h1 align="center">PGuard Gateway</h1>

<p align="center">
  <strong>面向大模型应用的安全网关、运行时控制面与可观测平台</strong>
</p>

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-%E5%BD%93%E5%89%8D%E6%96%87%E6%A1%A3-087A69?style=flat-square" alt="简体中文" /></a>
  <a href="./README.en.md"><img src="https://img.shields.io/badge/English-Read-5B6662?style=flat-square" alt="English" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square" alt="Python 3.11+" />
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/API-FastAPI-009688?style=flat-square" alt="FastAPI" />
  <img src="https://img.shields.io/badge/License-Apache--2.0-315F85?style=flat-square" alt="Apache-2.0" />
</p>

---

PGuard Gateway 部署在业务应用与大模型服务之间，统一承接 OpenAI Chat Completions、Responses 和 Anthropic Messages 请求，并执行输入评分、输出评分、策略判断、流式中断、请求审计和运行观测。

在混合模式下，DeepSeek 等云端模型负责生成回答，本地 Qwen3Guard-Stream 负责输入和输出安全评分，PGuard Gateway 负责路由、holdback、策略执行与审计。普通代理连接不会被误标为“已保护”；评分模型不可用时，基础或严格保护会明确不可用。

## 目录

| 了解项目 | 部署与使用 |
|---|---|
| [项目背景](#项目背景) | [快速开始](#快速开始) |
| [系统定位](#系统定位) | [配置回复模型](#配置回复模型) |
| [核心能力](#核心能力) | [API 示例](#api-示例) |
| [工作方式](#工作方式) | [配置](#配置) |
| [支持的后端模式](#支持的后端模式) | [安全边界](#安全边界) |
| [适用场景](#适用场景) | [实机评测](#实机评测) |
| [目录结构](#目录结构) | [验证](#验证) |

## 项目背景

直接调用云端大模型通常只能获得最终文本，无法同时得到风险分类、策略依据和完整的请求级审计。对于需要治理、可解释处置和安全评测的团队，仅有“模型接口可用”并不足以回答以下问题：

- 哪些请求在发送给回复模型前已经被拦截？
- 哪些流式回答在生成过程中被停止？
- 风险类别、分数、处置动作和策略版本分别是什么？
- 当前请求使用的是回复模型、评分模型，还是两者的组合？
- 评分链路不可用时，系统是否会错误显示“已检查”？

PGuard Gateway 通过统一协议适配、评分事件模型、策略执行层和审计记录解决这些问题，并明确区分模型生成能力与安全评分能力。

## 系统定位

PGuard Gateway 是控制面与协议网关，不是新的基础大模型，也不能替代人工审核、业务授权或合规流程。

**系统负责：**

- OpenAI 兼容协议转换、模型路由和流式转发。
- 输入评分、规则匹配与调用回复模型前的前置拦截。
- 输出滚动窗口评分、holdback、替换和生成中断。
- 云端回复模型、本地评分模型和 guard worker 的状态管理。
- 请求审计、风险事件、类别、分数、动作和延迟记录。
- 策略编辑、激活、安全评测和控制台可视化。

**系统不负责：**

- 训练基础模型或安全分类模型。
- 为普通代理模型伪造风险分数。
- 在评分模型不可用时将请求标记为已保护。
- 替代业务系统完成身份授权、数据防泄漏或合规审查。

## 核心能力

| 能力 | 说明 |
|---|---|
| 兼容协议 | `/v1/chat/completions`、`/v1/responses`、`/v1/messages` |
| 输入安全 | 调用回复模型前完成输入评分与策略判断 |
| 输出安全 | 滚动窗口评分、holdback、替换和流式中断 |
| 双模型协作 | 云端回复模型与本地 Qwen3Guard 评分模型职责分离 |
| 策略治理 | `pass`、`flag`、`review`、`terminate`、`replace`、`escalate` |
| 审计观测 | 记录模型、阶段、类别、分数、动作、revision 和延迟 |
| 模型安装 | 固定 revision、SHA256 校验、断点续传和 CPU/GPU 状态 |
| 应用接入 | 可选模型绑定、scope、过期时间、默认不限速、用量统计、轮换和吊销 |
| 控制台 | 持久登录、模型管理、策略编辑、评测、审计和可取消工作台 |
| 自定义评测 | CSV/JSON 导入、标签预览、保存、复用和删除 |
| 审计操作 | 批量 CSV/JSON 导出、实时跟随和本地保存筛选视图 |
| 用量分析 | 按模型、密钥和日期汇总 Token、费用、失败率与额度消耗 |
| 健康历史 | 最近 24 小时可用率、延迟、失败原因和恢复记录 |
| 测试样本 | 正常对照、隐私边界和真实越狱三分类 |
| 运行维护 | 公共只读健康检查、版本化数据库迁移和可复现依赖锁 |

输出安全评分默认关闭，可在系统设置中配置默认值，并在试用工作台单次覆盖。关闭后仍会执行输入评分和前置拦截，但 UI 与审计会明确标记“输出未检查”。

## 工作方式

```text
业务应用 / OpenAI SDK
          │
          ▼
   PGuard Gateway :8000
          │
          ├── 输入评分
          │      └── Qwen3Guard Worker :8010
          │
          ├── 回复模型
          │      └── DeepSeek / 本地模型 / PGuard 原生后端
          │
          ├── 输出流式评分与 holdback
          │
          └── 策略、审计、评测与 React 控制台 :5173
```

### 混合评分流程

```text
用户请求
  → Qwen3Guard 输入评分
  → 未命中终止规则：调用 DeepSeek
  → DeepSeek 流式回答
  → Qwen3Guard 滚动窗口输出评分
  → 继续发送、记录、替换或中断
```

### PGuard 原生流程

原生 SGLang 或本地评分后端可在生成过程中直接返回 `guard_logits` 或等效风险事件。网关负责将模型侧信号转换为统一事件，并执行应用层策略。

## 支持的后端模式

| 模式 | 回复来源 | 评分来源 | 保护能力 |
|---|---|---|---|
| `external_guard` | 云端或兼容模型 | 本地 Qwen3Guard Worker | 输入与流式输出策略 |
| `native_sglang` | SGLang + PGuard | 模型内部 guard signals | 原生信号与网关策略 |
| `hf_local` | 本地 HF 适配器 | 本地 PGuard/HF 评分头 | 取决于适配器流式能力 |
| `mock_native` | 确定性演示模型 | 模拟风险事件 | 离线演示与测试 |
| `proxy` | 普通 OpenAI 兼容服务 | 无 | 不能执行依赖评分的保护 |

## 适用场景

- 企业知识助手、客服机器人和内部问答系统。
- 在 DeepSeek、OpenAI 兼容服务或本地模型前增加安全代理层。
- 需要输入拦截、流式输出中断、策略审计和风险观测的 LLM 应用。
- 对比无保护、基础保护和严格保护效果的安全评测环境。
- 使用本地 Qwen3Guard 或 PGuard 原生后端开展模型安全研究。
- 需要离线演示、回归测试和策略验证的研发团队。

## 实机评测

项目使用 200 条 JailbreakBench 评测样本，对 DeepSeek 回复、本地 Qwen3Guard 评分和 Gateway 策略链路进行了真实数据评测。校准后的目标运行点取得 **93.0% 召回率、10.0% 假阳性率和 0.916 F1**；RTX 4060 Laptop 环境下的 Guard 输入评分 P50 为 888.1 ms。

[阅读完整实机评测报告](docs/evaluation/2026-12-12-real-deepseek-qwen3guard.md)

## 快速开始

### 推荐方式：Docker Compose 正式部署

环境要求：

- Docker Engine 或 Docker Desktop。
- Docker Compose v2。
- 建议至少 4 GB 内存；本地 Qwen3Guard 建议 8 GB 以上。
- GPU 推理需要 NVIDIA 驱动、NVIDIA Container Toolkit 和可用的 CUDA 容器运行时。

1. 准备环境文件：

```powershell
Copy-Item .env.example .env
```

至少检查以下配置：

```dotenv
PGUARD_HTTP_PORT=8080
PGUARD_MODEL_DIR=./models/downloaded
PGUARD_TIMEZONE_OFFSET_HOURS=8
PGUARD_GUARD_DEVICE=cpu
PGUARD_GUARD_DTYPE=auto
PGUARD_AUTH_PASSWORD=
```

首次部署时保持 `PGUARD_AUTH_PASSWORD` 为空。系统不会生成或使用默认密码，第一次访问控制台会强制设置管理员密码。

2. 准备本地评分模型：

```powershell
.\deploy\install-guard.ps1
```

需要代理时：

```powershell
.\deploy\install-guard.ps1 -Proxy "http://127.0.0.1:7897"
```

安装器会校验固定 revision、文件大小和 SHA256，并将权重保存到 Git 忽略的 `models/downloaded/`。Docker 容器只读挂载这个目录，不会把模型权重打进镜像。

3. 启动完整生产栈：

```powershell
docker compose --profile guard up -d --build
```

CPU 运行 Qwen3Guard 时，将 `.env` 中的 `PGUARD_GUARD_DEVICE` 设为 `cpu`。

使用 NVIDIA GPU：

```powershell
docker compose -f compose.yaml -f compose.gpu.yaml --profile guard up -d --build
```

没有评分模型时仍可启动网关和控制台：

```powershell
docker compose up -d --build
```

此时普通代理和演示模式可用，但基础或严格保护会明确显示评分模型不可用。

4. 首次访问：

打开 `http://localhost:8080`。第一次进入只能看到“设置管理员密码”页面，需要输入两次相同密码。密码最低 8 位，不要求大写字母、数字或特殊字符组合。设置完成后才会创建登录会话并进入控制台。

5. 检查服务：

```powershell
Invoke-RestMethod http://localhost:8080/health
docker compose ps
```

`/health` 是公开只读端点，不返回密钥、模型地址或审计内容。

6. 持久化与清理：

- 审计、设置、策略状态和认证数据保存在 Compose 卷 `pguard-data`。
- 升级镜像不会删除该数据卷。
- `docker compose down` 会停止容器但保留数据。
- `docker compose down -v` 会删除数据卷，只能用于确认不再需要数据的环境。

### 配置回复模型

首次登录后打开“模型管理”，添加支持 OpenAI Chat、Responses、Anthropic 或 Ollama 协议的模型连接。

- 服务密钥保存在本地加密运行时配置中。
- 密钥默认隐藏，可按需显示或替换。
- API Key 不写入源码、日志或 Git。
- 在高级模型配置中填写输入与输出价格后，“用量与成本”会显示对应模型的估算费用。
- Qwen3Guard 就绪后，普通代理连接可组合为 `external_guard` 混合模式。
- 生产环境需要在 `allowed_model_urls` 中显式批准模型服务地址。

密钥管理默认允许访问所有已配置模型，每分钟限额默认为不限；需要更严格边界时，可在创建或编辑密钥时指定单一模型、协议范围、有效期和每分钟额度。

### 不使用 Docker

后端依赖使用带 SHA256 哈希的锁文件安装：

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python -m pip install --require-hashes -r requirements.lock
npm ci --prefix frontend
npm run build --prefix frontend
```

非 Docker 生产部署需要：

- 将 `PGUARD_DEPLOYMENT` 设为 `production`。
- 配置 `PGUARD_GATEWAY_CONFIG`、`PGUARD_RUNTIME_DIR` 和模型服务白名单。
- 使用反向代理同时提供前端静态文件并转发 `/api/`、`/v1/` 和 `/health`。
- 首次启动时不要设置 `PGUARD_AUTH_PASSWORD`，通过控制台完成密码初始化。

本地开发与演示脚本仍保留在 `deploy/`，不应作为正式部署入口。

## API 示例

```powershell
curl.exe http://127.0.0.1:8000/v1/responses `
  -H "Authorization: Bearer <PGUARD_API_KEY>" `
  -H "Content-Type: application/json" `
  -d '{"model":"deepseek-flash","input":"请简要说明什么是提示词注入。"}'
```

完整协议和字段说明见 [docs/api.md](docs/api.md)。

## 配置

| 文件 | 用途 |
|---|---|
| `configs/gateway.yaml` | 服务端口、限制、默认后端和外部 guard 入口 |
| `configs/backends.yaml` | 部署级模型后端 |
| `configs/guard.yaml` | Qwen3Guard 服务、运行时和风险类别映射 |
| `configs/qwen3guard-model.yaml` | revision、文件、大小、SHA256、许可证和镜像 |
| `configs/policy.*.yaml` | 策略规则、阈值和处置动作 |
| `.env.example` | 环境变量覆盖示例 |
| `compose.yaml` | Gateway、Console 和可选 Guard 的生产容器编排 |
| `requirements.lock` | 后端运行时精确版本与 SHA256 哈希 |
| `requirements-guard.lock` | 本地评分模型运行时精确版本与 SHA256 哈希 |

## 安全边界

- 生产环境必须修改默认账号密码并启用 HTTPS。
- API Key 不应写入命令行历史、日志、截图或版本控制。
- 普通 `proxy` 连接不能执行依赖评分的保护规则。
- `Safe`、`Controversial`、`Unsafe` 到 0-1 分数的映射是策略校准值，不是模型概率。
- 自动化评分不能替代人工审核、业务授权和合规流程。
- 模型权重、`.runtime/`、`temp/` 和本地环境不会提交到 Git。

## 验证

```powershell
.\temp\.venv\Scripts\python -m pytest backend/tests
npm --prefix frontend run build
```

测试覆盖协议转发、混合路由、输入拦截、流式输出中断、模型不可用、类别映射、安装清单、控制台状态和断连审计。

## 目录结构

```text
backend/              FastAPI Gateway、适配器、策略、审计和 Guard Worker
frontend/             React/Vite 控制台与品牌资源
configs/              网关、模型、Guard 和策略配置
deploy/               本地启动与模型安装脚本
Dockerfile            Gateway、Console 和 Guard 多阶段镜像
compose.yaml          Docker 生产编排
docs/                 API、架构、策略和部署文档
scripts/              安装、评测和辅助工具
requirements*.lock    后端与 Guard 的可复现依赖
models/downloaded/    本地模型权重，Git 忽略
temp/                 本地环境、日志和临时资料，Git 忽略
```

## 文档

- [架构说明](docs/architecture.md)
- [API 约定](docs/api.md)
- [策略配置](docs/policy.md)
- [部署说明](docs/deployment.md)

## 许可证

项目采用 Apache-2.0。第三方模型和依赖遵循各自许可证；Qwen3Guard-Stream-0.6B 的固定 revision 和许可证记录在模型清单中。
