import { ArrowRight, BookOpenCheck, CheckCircle2 } from "lucide-react";
import { Link } from "react-router-dom";

import { Panel } from "../components/ui";
import { useI18n } from "../i18n";

export function GuidePage() {
  const { t } = useI18n();
  const steps = [
    { title: t("stepOne"), note: t("stepOneNote") },
    { title: t("stepTwo"), note: t("stepTwoNote") },
    { title: t("stepThree"), note: t("stepThreeNote") },
    { title: t("stepFour"), note: t("stepFourNote") },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("tutorial")}</span>
          <h1>{t("tutorial")}</h1>
          <p className="page-subtitle">{t("tutorialSubtitle")}</p>
        </div>
        <BookOpenCheck size={25} color="var(--teal)" />
      </header>
      <div className="guide-grid">
        {steps.map((item, index) => (
          <Panel key={item.title} title={`${t("step")} ${index + 1} · ${item.title}`}>
            <div className="guide-step">
              <span className="guide-step-icon"><CheckCircle2 size={18} /></span>
              <p>{item.note}</p>
            </div>
          </Panel>
        ))}
      </div>
      <Panel title={t("strategyTips")}>
        <div className="guide-tips">
          <p>{t("strategyTipOne")}</p>
          <p>{t("strategyTipTwo")}</p>
          <p>{t("strategyTipThree")}</p>
        </div>
      </Panel>
      <div className="guide-actions">
        <Link className="button primary" to="/playground">{t("openPlayground")} <ArrowRight size={14} /></Link>
        <Link className="button" to="/policies">{t("openPolicies")}</Link>
        <Link className="button" to="/requests">{t("openRequests")}</Link>
      </div>
    </div>
  );
}

