<p align="right">
  <img alt="简体中文" src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-README-0969da?style=for-the-badge">
  &nbsp;|&nbsp;
  <a href="./README.en.md"><img alt="English" src="https://img.shields.io/badge/English-README-555555?style=for-the-badge"></a>
</p>

# PGuard Gateway

面向大模型应用的 OpenAI 兼容安全网关、运行时控制面与可观测平台。

PGuard Gateway 部署在业务应用与大模型服务之间，统一承接 OpenAI Chat
Completions、Responses 和 Anthropic Messages 请求，并在请求前后执行内容安全评分、
策略判断、流式中断、请求审计和风险观测。

项目支持两类主要安全路径：

1. **混合评分模式**：云端模型（如 DeepSeek）负责生成回答，本地
   Qwen3Guard-Stream 负责输入与输出评分。
2. **PGuard 原生/本地评分模式**：使用已经集成 PGuard 或本地评分能力的推理后端，
   直接消费模型侧风险信号。

没有评分能力的普通代理连接不会被标记为“已保护”。当基础或严格保护依赖的评分模型
不可用时，网关会明确拒绝启用相应保护，而不是静默放行。

<p>
  <img alt="Python" src="https://img.shields.io/badge/Python-3.11%2B-3776AB">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20%2B-339933">
  <img alt="FastAPI" src="https://img.shields.io/badge/API-FastAPI-009688">
  <img alt="License" src="https://img.shields.io/badge/License-Apache--2.0-blue">
</p>

## 背景

直接接入云端大模型通常只能获得文本回答，无法获知模型内部的中间表示、风险分数或
token 级安全判断。对于需要审计、策略治理和可解释处置的团队，仅有“模型服务是否可用”
并不足以回答以下问题：

- 哪些请求在发送给模型前已经被拦截？
- 哪些回答在流式输出过程中被终止？
- 风险类别、分数、动作和策略版本是什么？
- 当前实际使用的是回复模型、评分模型，还是二者组合？
- 当评分链路不可用时，系统是否仍然错误地显示“已检查”？

PGuard Gateway 通过统一的协议适配、风险事件模型和策略执行层解决这些问题，并明确
区分模型生成能力与安全评分能力。

## 系统定位

PGuard Gateway 是控制面与协议网关，不是新的基础大模型，也不是一个可以保证所有输出
绝对安全的替代品。

系统负责：

- OpenAI 兼容协议转换与统一路由。
- 输入阶段评分、规则匹配与前置拦截。
- 输出阶段滚动窗口评分、holdback 和生成中断。
- 模型连接、评分模型和本地 guard worker 的健康状态管理。
- 请求审计、风险事件、阶段、类别、分数、动作和延迟记录。
- 策略编辑、激活、评测和控制台可视化。

系统不负责：

- 训练基础模型或安全分类模型。
- 为普通代理模型伪造风险分数。
- 在评分模型不可用时把未检查请求标记为已保护。
- 替代业务系统完成身份授权、数据防泄漏或合规审查。

## 架构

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
          └── 策略、审计、评估、控制台
                              │
                              ▼
                    React Console :5173
```

### 混合评分模式

```text
用户请求
  → Qwen3Guard 输入评分
  → 未命中终止规则：调用 DeepSeek
  → DeepSeek 流式回答
  → Qwen3Guard 滚动窗口输出评分
  → 继续发送、记录、替换或中断
```

### PGuard 原生模式

原生 SGLang 或本地评分后端可在生成过程中直接返回 `guard_logits` 或等效风险事件。
网关负责把这些信号转换为统一事件并执行应用层策略。

## 后端能力模式

| 模式 | 回复来源 | 风险评分来源 | 保护能力 |
|---|---|---|---|
| `external_guard` | 云端或普通兼容模型 | 本地 Qwen3Guard Worker | 支持输入与流式输出策略 |
| `native_sglang` | SGLang + PGuard | 模型内部 guard signals | 支持原生信号与网关策略 |
| `hf_local` | 本地 HF 适配器 | 本地 PGuard/HF 评分头 | 取决于适配器的流式能力 |
| `mock_native` | 确定性演示模型 | 模拟原生风险事件 | 用于离线演示和测试 |
| `proxy` | 普通 OpenAI 兼容服务 | 无 | 不能执行依赖评分的保护 |

运行状态和控制台会明确显示模式、评分模型、设备、revision 和 guard 健康状态。

## 适用场景

- 企业知识助手、客服机器人和内部问答系统。
- 接入 DeepSeek、OpenAI 兼容服务或本地模型的安全代理层。
- 需要输入拦截、流式输出中断、策略审计和风险观测的大模型应用。
- 需要同时比较无保护、基础保护和严格保护效果的安全评测环境。
- 使用本地 Qwen3Guard 或 PGuard 原生后端进行模型安全研究。
- 需要离线演示、回归测试和策略验证的研发团队。

## 主要能力

- `/v1/chat/completions` 与 `/v1/responses` 的流式和非流式代理。
- `/v1/messages` Anthropic Messages 兼容转发。
- 输入阶段先评分，命中终止规则时不调用回复模型。
- 输出阶段按滚动文本窗口重新分词评分，并在 holdback 范围内停止后续输出。
- 输出安全评分默认关闭，可在系统设置中修改默认值并在工作台单次覆盖；关闭时仍执行输入评分和前置拦截。
- 策略动作：`pass`、`flag`、`review`、`terminate`、`replace`、`escalate`。
- 请求审计：策略、阶段、类别、分数、动作、guard 模型、revision 和延迟。
- Qwen3Guard 安装、完整性校验、worker 状态和 CPU/GPU 信息。
- 中文控制台、持久登录、模型管理、策略治理、评估和可取消的试用工作台。
- 三组真实越狱测试样本：基础保护拦截、仅严格保护拦截、回复模型与保护均拦截。

## 快速开始

### 环境要求

- Windows PowerShell 7 或 PowerShell 5.1。
- Python 3.11+。
- Node.js 20+。
- 如使用本地 Qwen3Guard GPU 推理，需要兼容的 NVIDIA 驱动和 CUDA 环境。

### 启动演示模式

```powershell
.\deploy\local-gateway.ps1
```

默认地址：

- 控制台：`http://127.0.0.1:5173`
- Gateway：`http://127.0.0.1:8000`

演示模式使用 `mock-native`，无需下载模型权重即可测试协议、策略、流式事件和审计。

### 安装本地评分模型

```powershell
.\deploy\install-guard.ps1
```

如需代理：

```powershell
.\deploy\install-guard.ps1 -Proxy "http://127.0.0.1:7897"
```

安装器会：

- 创建独立 guard Python 环境。
- 安装与 GPU 匹配的 PyTorch。
- 下载固定 revision 的 Qwen3Guard-Stream-0.6B。
- 校验文件大小和 SHA256。
- 将权重写入被 Git 忽略的 `models/downloaded/`。

模型未安装或损坏时，网关仍可运行演示模式和不保护的普通代理，但基础/严格保护会
明确不可用。

### 配置回复模型

打开控制台“模型管理”，添加支持 OpenAI Chat、Responses、Anthropic 或 Ollama
协议的模型连接。API Key 仅保存在本地加密运行时配置中，不写入源码或 Git。

普通代理模型在 Qwen3Guard 就绪后会自动使用 `external_guard` 混合评分模式。

## API 示例

```powershell
curl.exe http://127.0.0.1:8000/v1/responses `
  -H "Authorization: Bearer <PGUARD_API_KEY>" `
  -H "Content-Type: application/json" `
  -d '{"model":"deepseek-flash","input":"请简要说明什么是提示词注入。"}'
```

更多协议和字段说明见 [docs/api.md](docs/api.md)。

## 配置

主要配置位于：

- `configs/gateway.yaml`：服务端口、限制、默认后端和外部 guard 配置入口。
- `configs/backends.yaml`：部署级模型后端。
- `configs/guard.yaml`：Qwen3Guard 服务、运行时和风险类别映射。
- `configs/qwen3guard-model.yaml`：固定 revision、文件、大小、SHA256、许可证和镜像。
- `configs/policy.*.yaml`：策略规则、阈值和动作。

常用环境变量见 `.env.example`。

## 安全边界

- 生产环境必须修改默认账号密码并启用 HTTPS。
- API Key 不应写入命令行历史、日志、截图或版本控制。
- 普通 `proxy` 连接不能执行依赖评分的保护规则。
- `Safe`、`Controversial`、`Unsafe` 到 0-1 分数的映射是可校准策略值，不是模型概率。
- 安全评分不能替代人工审核、业务授权和合规流程。
- 模型权重、`.runtime/`、`temp/` 和本地环境不会提交到 Git。

## 验证

```powershell
.\temp\.venv\Scripts\python -m pytest backend/tests
npm --prefix frontend run build
```

当前测试覆盖协议转发、双后端路由、输入拦截、输出中断、模型不可用、类别映射、
安装清单、控制台状态和断连审计。

## 目录结构

```text
backend/              FastAPI Gateway、适配器、策略、审计和 guard worker
frontend/             React/Vite 控制台
configs/              网关、模型、guard 和策略配置
deploy/               本地启动与模型安装脚本
docs/                 API、架构、策略和部署文档
scripts/              安装、评测和辅助工具
models/downloaded/    本地模型权重，Git 忽略
temp/                 本地环境、日志和临时资料，Git 忽略
```

## 文档

- [架构说明](docs/architecture.md)
- [API 约定](docs/api.md)
- [策略配置](docs/policy.md)
- [部署说明](docs/deployment.md)

## 许可证

项目采用 Apache-2.0。第三方模型和依赖遵循各自许可证；Qwen3Guard-Stream-0.6B
许可证和固定 revision 记录在模型清单中。
