import { ArrowRight, BookOpen, CheckCircle2, Cpu, FileText, MessagesSquare, ShieldCheck } from "lucide-react";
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
          "打开下方的「添加本地模型」，选择「这台电脑」。填写服务地址，然后点「读取可用模型」，选中实际返回的名称。",
          "Open Add a local model below. Choose Local computer, enter the service address, read the available models and select a returned name.",
        ),
        w(
          "使用云端服务时，点击「添加云端模型」。从服务商控制台复制兼容接口的 HTTPS 地址和服务密钥，填入表单后点「读取可用模型」。如果服务商不提供列表，可以手动填写它公布的模型名称。",
          "For a cloud model, choose Add a cloud model. Enter the HTTPS API base address and key from the provider dashboard, then read the available models. You can also enter the published model name manually.",
        ),
        w(
          "显示名称可以写「我的助手」。点击「保存连接」，回到列表后点击「检查连接」。如果服务商不提供列表，点「试用」发送一条消息也可以确认连接。",
          "Give the model a familiar display name, save it and check the connection. If the provider has no catalogue, use Try model to send a test message instead.",
        ),
      ],
      links: [
        [w("添加本地模型", "Add a local model"), "/backends?add=local"],
        [w("添加云端模型", "Add a cloud model"), "/backends?add=cloud"],
        [w("查看已有模型", "View model connections"), "/backends"],
      ],
      help: w(
        "读不到列表？核对模型软件里的端口和地址末尾的 /v1。还没有安装模型软件，可以先走下面的演示。",
        "No models listed? Check the port and the /v1 suffix against your model app. You can try the built-in demo before installing anything.",
      ),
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
          "输入「请用一句话介绍你自己」，点击「运行」。开启流式输出时，回答会分段出现。演示模型始终返回一段固定文字。",
          "Ask for a one-sentence introduction and click Run. Streaming displays the reply in pieces. The demo returns a fixed reply.",
        ),
      ],
      links: [
        [w("试用演示模型", "Try the demo"), "/playground?backend=mock-native"],
        [w("打开工作台", "Open Playground"), "/playground"],
      ],
      help: w(
        "普通模型可以正常聊天。只有提供安全评分的服务或演示模型才会显示风险分数。",
        "Ordinary models can chat. Risk scores require a scoring service or the demo.",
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
          "展开一条规则。先选检查问题还是回答，再选风险类别。第一次可以用「标记」记录命中，观察效果后再改成「终止」。",
          "Expand a rule. Choose questions or replies and the category to check. Start with Flag to record hits. Use Terminate when ready to stop matching requests.",
        ),
        w(
          "例如设为 85 分：拖动试算到 85 分会放行，到 86 分才触发。降低分数会更容易命中，也可能误拦正常内容。",
          "For a threshold of 85, a sample score of 85 passes and 86 triggers. Lower thresholds catch more cases and may flag ordinary content.",
        ),
        w(
          "点击「保存方案」，核对后再点「启用此方案」。新的请求会使用它；再次编辑使用中的方案时，保存便会生效。",
          "Save the copy, then activate it. New requests use that policy. Saving changes to an already active policy applies them directly.",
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
          "收到回答后，点击回答下方的「查看本次请求记录」。系统会打开这条记录，显示模型、策略、处理结果和耗时。以后也可以在「请求审计」按请求编号搜索。",
          "After the reply, select View this request in audit. The record shows the model, policy, outcome and elapsed time. You can also search by request ID later.",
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
        </div>
      </div>
    </div>
  );
}
