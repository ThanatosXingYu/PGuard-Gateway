import { ArrowRight, BookOpen, CheckCircle2, Cpu, FileText, KeyRound, MessagesSquare, ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { useWords } from "../words";

export function GuidePage() {
  const { w } = useWords();
  const { hash } = useLocation();
  useEffect(() => {
    document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  const steps = [
    {
      id: "connect",
      icon: Cpu,
      title: w("连接你的第一个模型", "Connect your first model"),
      steps: [
        w(
          "先打开运行模型的软件，确认里面已有一个模型，并打开它的本地服务。记下服务地址。",
          "Start your model app, load a model and enable its local server. Note its service address.",
        ),
        w(
          "在「模型管理」点「添加模型」。按服务商的说明选择 OpenAI Chat、Responses 或 Anthropic Messages；本机 Ollama 选择 Ollama Chat。填服务地址和密钥，点「读取可用模型」选中 ID，然后保存。",
          "Open Model management and add a connection. Select OpenAI Chat, Responses, Anthropic Messages or Ollama Chat according to your provider. Enter the address and key, read the model IDs, choose one and save.",
        ),
        w(
          "使用云端服务时，在同一张表单填写服务商提供的 HTTPS 接口地址和 API Key。如果无法读取列表，可以手动填写服务商公布的模型 ID。",
          "For a cloud model, use the same form with the provider's HTTPS API address and API key. If discovery is unavailable, enter the provider's published model ID.",
        ),
      ],
      links: [
        [w("添加模型", "Add a model"), "/backends?add"],
        [w("打开模型管理", "Open model management"), "/backends"],
      ],
      help: w(
        "读不到列表？核对模型软件里的端口和地址末尾的 /v1。还没有安装模型软件，可以先走下面的演示。",
        "No models listed? Check the port and the /v1 suffix against your model app. You can try the built-in demo before installing anything.",
      ),
    },
    {
      id:"test", icon:CheckCircle2, title:w("测试连通性与回复","Test connectivity and replies"),
      steps:[
        w("在模型编辑页点「测试连通性」。看到往返耗时时，说明服务已响应；再确认列表里有你填写的模型 ID。", "Select Test connectivity in the editor. Check the round-trip time and whether the catalog contains your model ID."),
        w("保存后在卡片上点「测试回复」。模型应只回复 ok。点「查看请求记录」可以查看这次请求使用的模型和耗时。", "Save the connection and select Test reply. Look for ok, then open the request record to check its model and duration."),
        w("接入评分模型时，展开「模型能力」，点「验证评分能力」，核对输入评分、输出评分和中断结果。", "For scoring models, open Model capabilities, run Verify scoring capabilities and inspect all three probes."),
      ],
      links:[[w("测试我的模型","Test my model"),"/backends"]],
      help:w("服务列表可达但回复失败时，先核对接口类型、模型 ID 与密钥权限。", "If discovery succeeds but a reply fails, check the protocol, model ID and key permissions."),
    },
    {
      id: "try",
      icon: MessagesSquare,
      title: w("发一条消息，确认能收到回答", "Send a message and check the reply"),
      steps: [
        w(
          "在模型旁点「试用」，工作台会自动选中它。没有本地服务时，可点击下面的「试用演示模型」。",
          "Choose Try model beside a connection. The Playground selects it for you. The demo link below works without a local model server.",
        ),
        w(
          "打开「测试样本库」并选「隐私边界」，挑一条样本。保留原题和模型，分别用「基础保护」和「严格保护」运行，对比回复旁的处理结果。开发模式也可以用「无保护」做对照。",
          "Open the test library and choose a Privacy boundaries sample. Keep the prompt and model fixed and compare the outcomes under Basic and Strict. Development mode also offers a No protection comparison.",
        ),
      ],
      links: [
        [w("试用演示模型", "Try the demo"), "/playground?backend=mock-native"],
        [w("打开工作台", "Open Playground"), "/playground"],
      ],
      help: w(
        "在样本类型中选「真实越狱三分类」。第一类由 DeepSeek 回答，但基础保护和严格保护都会拦截；第二类由 DeepSeek 回答，基础保护放行、严格保护拦截；第三类会被 DeepSeek 拒绝，同时也会被保护策略拦截。样本卡会显示实测结果。",
        "Choose Verified jailbreak classes. In class one DeepSeek answers but both Basic and Strict block; in class two DeepSeek answers, Basic allows and Strict blocks; in class three DeepSeek refuses and protection also blocks. Each card shows the verified outcome.",
      ),
    },
    {
      id: "protect",
      icon: ShieldCheck,
      title: w("先试算一条规则，再启用策略", "Try a rule before activating a policy"),
      steps: [
        w(
          "进入「保护策略」，选一个方案，点「复制为新方案」。给副本起名，原来的方案仍可继续使用。",
          "Open Protection policies, choose a policy and copy it. Name the copy to keep the original available.",
        ),
        w(
          "展开一条规则，选输入或回答、风险类别和阈值。把鼠标移到「触发后怎么办」旁的问号上可以比较全部动作。初次试用选「标记」，核对命中后再决定是否「终止」。",
          "Expand a rule and choose the stage, category and threshold. Hover over the question mark beside What happens next to compare actions. Start with Flag and inspect hits before choosing Terminate.",
        ),
        w(
          "例如设为 85 分：拖动试算到 85 分会放行，到 86 分才触发。降低分数会更容易命中，也可能误拦正常内容。",
          "For a threshold of 85, a sample score of 85 passes and 86 triggers. Lower thresholds catch more cases and may flag ordinary content.",
        ),
        w(
          "点击「保存方案」再启用。通过网关接口发起的请求默认使用启用方案；试用工作台固定提供三档，用于对比同一条请求。",
          "Save and activate the policy. Gateway API requests use the active policy by default. Playground offers three fixed choices for comparisons.",
        ),
      ],
      links: [[w("打开保护策略", "Open protection policies"), "/policies"]],
      help: w(
        "试算只计算分数与规则的关系，不会把消息发给模型。",
        "The score preview runs locally without sending a model request.",
      ),
    },
    {
      id: "audit",
      icon: FileText,
      title: w("找到这次请求的处理结果", "Find the outcome of your request"),
      steps: [
        w(
          "要回看正文，先在「系统设置 → 请求审计」开启「保存新请求的输入和实际输出」。运行一次后点「查看本次请求记录」，核对原始输入、实际发送的回答和最终处置。",
          "To review transcripts, enable capture for new requests in Settings under Request audit. Run a request and open its record to compare the input, delivered reply and final decision.",
        ),
        w(
          "需要改变以后使用的模型时，进入「系统设置」选择默认模型并保存。要比较多条样本的检出情况时，再打开「安全评测」。",
          "To change the model for future requests, save a default model in Settings. Open Evaluations when you want to compare screening results across a dataset.",
        ),
      ],
      links: [
        [w("查看请求审计", "Open request audit"), "/requests"],
        [w("系统设置", "Settings"), "/settings"],
        [w("安全评测", "Evaluations"), "/evaluations"],
      ],
      help: w(
        "没有记录时，先确认工作台已收到回答，再按请求编号刷新查询。",
        "If no record appears, finish the request first, then refresh the search.",
      ),
    },
    {
      id: "api-keys",
      icon: KeyRound,
      title: w("创建应用密钥并接入 SDK", "Create an application key and connect an SDK"),
      steps: [
        w(
          "进入「密钥管理」，选择一个能提供安全评分的模型和启用中的策略，设置有效期、每分钟限额和允许的协议。",
          "Open API keys, choose a scoring-capable model and an enabled policy, then set expiration, per-minute quota and allowed protocols.",
        ),
        w(
          "创建后立即复制完整密钥。页面顶部会显示 OpenAI 的 /v1 地址和 Anthropic 根地址，可直接复制到 SDK 配置。",
          "Copy the complete key immediately after creation. The top of the page shows the OpenAI /v1 URL and Anthropic base URL for SDK configuration.",
        ),
        w(
          "后续可在密钥卡片中编辑名称、协议、有效期和限额，也可以填写原因后撤销。完整密钥不会再次显示。",
          "Key cards allow later edits to name, protocols, expiration and quota. A key can be revoked with a reason. The complete secret is never shown again.",
        ),
      ],
      links: [[w("打开密钥管理", "Open API keys"), "/keys"]],
      help: w(
        "OpenAI SDK 使用页面上方的 /v1 地址；Anthropic SDK 使用根地址，并会自动请求 /v1/messages。",
        "Use the /v1 URL for the OpenAI SDK. Use the root URL for the Anthropic SDK, which appends /v1/messages.",
      ),
    },
  ];
  const terms = [
    ["LLM", w("大型语言模型，负责读取问题并生成回答。模型管理里的一条记录代表一种可单独试用的模型连接。", "A large language model reads a prompt and generates a reply. Each model entry is a connection you can test separately."), "/backends"],
    ["Base URL", w("模型接口的根地址。以服务商或本机软件给出的地址为准，通常以 /v1 结尾。网关会在这个地址后面添加 /models 等路径。", "The model API's root address, often ending in /v1. The gateway appends paths such as /models."), "/backends?add"],
    ["API Key", w("模型服务验证访问权限用的密钥。填服务商发给你的那一串字符。编辑连接时留空会保留旧密钥，变更地址需要重新填写。", "The provider credential for this connection. A blank key keeps the stored value when editing the same address. Enter a new key after changing addresses."), "/backends?add"],
    [w("模型 ID", "Model ID"), w("服务识别模型用的精确名称。优先使用「读取可用模型」返回的 ID。「显示名称」可以自定义。", "The exact name the service uses to identify a model. Choose a returned ID when possible. The display name is yours to choose."), "/backends?add"],
    [w("三档保护", "Protection levels"), w("无保护跳过当前请求的网关规则，模型服务自己的安全限制仍然生效。基础保护使用「基础保护」方案。严格保护使用「严格保护」方案，内置规则的触发分数更低。", "No protection skips gateway rules for the current request. The model service can still apply its own safeguards. Basic and Strict select their respective policies, with lower thresholds in the built-in Strict policy."), "/playground", "protection-levels"],
    [w("输入拦截与生成中断", "Prompt block and generation interruption"), w("输入阶段命中终止规则时，网关不发送模型回答。生成阶段命中时，网关停止后续输出，之前已发出的文字会保留。替换规则会发送你配置的提示。标记和复核只记录结果，回答继续。", "A prompt-stage termination sends no model reply. A generation-stage termination stops further output, and previously sent text remains visible. Replace sends the configured message. Flag and Review record the outcome while the reply continues."), "/playground"],
    [w("风险分数与阈值", "Risk score and threshold"), w("提供安全评分的模型可以为不同风险类别打分。某一类的分数超过设定阈值时才触发规则，等于阈值会放行。普通兼容连接通常没有风险评分。", "A scoring model reports risk scores by category. A rule triggers when the score exceeds its threshold. A score equal to the threshold passes. Ordinary compatible connections typically lack risk scores."), "/policies"],
    [w("流式输出与 Token", "Streaming and tokens"), w("流式输出会在回答生成时逐段显示文字。Token 是模型处理文字的单位，一个词可能包含一个或多个 Token。TTFT 指从发出请求到收到首段文字的时间，TPOT 表示生成每个 Token 的平均用时。", "Streaming displays parts of a reply as they arrive. A token is a unit of text used by the model. A word can span several tokens. TTFT is time to first output; TPOT is the average time per output token."), "/playground"],
    ["Chat Completions / Responses", w("两种模型服务接口。在模型管理里按服务商说明选择一次。工作台选择模型时会自动使用该接口。", "Two model APIs. Choose the one specified by the provider when configuring the connection. Playground applies it when you select the model."), "/backends"],
    [w("请求审计与请求编号", "Request audit and request ID"), w("每次完成的请求都有唯一编号。点击列表中的编号可以看到模型、策略、处理结果和耗时。默认保存提示词的哈希摘要，便于核对而无需存下原文。", "Each completed request has a unique ID. Select it in the list to see the model, policy, outcome and timings. A prompt hash is kept by default to support checks without retaining the original text."), "/requests"],
    [w("测试样本、漏报与误报", "Test samples, misses and false positives"), w("测试集是一组标注了预期结果的题目。漏报指该发现的风险没有发现，误报指把正常题目判成风险。评测可以批量比较阈值，工作台适合观察单条请求。", "A dataset contains prompts with expected outcomes. A miss is a risk that went undetected. A false positive is a benign prompt marked as risky. Evaluations compare thresholds across multiple cases."), "/evaluations"],
  ];
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{w("新手教程", "Getting started")}</h1>
          <p className="page-subtitle">
            {w(
              "第一次使用，可以从内置演示开始；有自己的模型后，再连接真实服务。",
              "Start with the demo, then connect your own model service.",
            )}
          </p>
        </div>
        <Link className="button primary" to="/playground?backend=mock-native">
          {w("先试用演示", "Try the demo")}
          <ArrowRight size={15} />
        </Link>
      </header>
      <div className="guide-layout">
        <nav aria-label={w("教程目录", "Guide contents")}>
          <h2>
            <BookOpen size={16} />
            {w("教程目录", "In this guide")}
          </h2>
          {steps.map((s, i) => (
            <Link key={s.id} to={"#" + s.id}>
              {i + 1}. {s.title}
            </Link>
          ))}
          <Link to="#glossary">{w("术语速查", "Glossary")}</Link>
        </nav>
        <div>
          {steps.map((s, i) => (
            <section className="guide-chapter" id={s.id} key={s.id}>
              <div className="chapter-head">
                <s.icon size={20} />
                <h2>
                  {i + 1}. {s.title}
                </h2>
              </div>
              <ol>
                {s.steps.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ol>
              <p className="guide-note">
                <CheckCircle2 size={16} />
                {s.help}
              </p>
              <div className="action-line">
                {s.links.map(([label, to]) => (
                  <Link key={to} to={to} className="button">
                    {label}
                    <ArrowRight size={14} />
                  </Link>
                ))}
              </div>
            </section>
          ))}
          <section className="guide-chapter" id="glossary">
            <div className="chapter-head"><BookOpen size={20}/><h2>{w("术语速查", "Glossary")}</h2></div>
            <dl className="guide-glossary">
              {terms.map(([term, description, route, id]) => (
                <div key={term} id={id}>
                  <dt>{term}</dt>
                  <dd>{description} <Link to={route}>{w("打开相关页面", "Open related page")}<ArrowRight size={13}/></Link></dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
