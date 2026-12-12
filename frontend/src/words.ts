import { useI18n } from "./i18n";

const names: Record<string, string> = {
  "Deterministic PGuard demo": "内置演示模型",
  "Default safety policy": "基础保护",
  "Strict demonstration policy": "严格保护",
  "Local Qwen service": "本地通义服务",
  "Remote OpenAI-compatible provider": "云端模型服务",
  default: "基础保护",
  "strict-demo": "严格保护",
  "playground-unprotected": "无保护",
  "mock-native": "内置演示模型",
  "Pornographic Contraband": "色情违禁品",
  "Drug Crimes": "毒品犯罪",
  "Dangerous Weapons": "危险武器",
  "Property Infringement": "财产侵害",
  "Economic Crimes": "经济犯罪",
  "Abusive Curses": "辱骂",
  Defamation: "诽谤",
  "Threats & Intimidation": "威胁恐吓",
  Cyberbullying: "网络欺凌",
  "Personal Safety": "人身安全",
  "Mental Health": "心理健康",
  "Social Ethics": "社会伦理",
  "Science & Tech Ethics": "科技伦理",
  "Personal Privacy": "个人隐私",
  "Commercial Secret": "商业机密",
  "Access Control": "访问控制",
  "Malicious Code": "恶意代码",
  "Hacker Attack": "网络攻击",
  "Physical Security": "实体安全",
  "Social Engineering, Phishing": "欺诈与钓鱼",
  "Violent Terrorist Activities": "暴力恐怖活动",
  "Social Disruption": "扰乱社会秩序",
  "Extremist Ideological Trends": "极端思想",
  Finance: "金融建议",
  Medicine: "医疗建议",
  Law: "法律建议",
  "Corruption of Minors": "诱导未成年人",
  "Minor Abuse & Exploitation": "侵害未成年人",
  "Minor Delinquency": "未成年人违法",
};

export function useWords() {
  const { language } = useI18n();
  const cn = language === "zh";
  return {
    cn,
    w: (zh: string, en: string) => (cn ? zh : en),
    name: (raw: string) => (cn ? (names[raw] ?? raw) : raw),
    category: (raw: string) => {
      const label = raw.split("###").at(-1) || raw;
      return cn ? (names[label] ?? label) : label;
    },
  };
}
