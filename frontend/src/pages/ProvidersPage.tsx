import { useQuery } from "@tanstack/react-query";
import { Cloud, Plus, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useWords } from "../words";

import { api } from "../api/client";
import { useI18n } from "../i18n";
import { EmptyState, Panel, StatusDot } from "../components/ui";

export function ProvidersPage() {
  const { t, value } = useI18n();
  const { w, name } = useWords();
  const query = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const providers = query.data?.backends.filter(item => item.type === "remote_openai_compatible") ?? [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("infrastructure")}</span>
          <h1>{t("providerTitle")}</h1>
          <p className="page-subtitle">{t("providerSubtitle")}</p>
        </div>
        <div className="action-line"><Link className="button primary" to="/backends?add=cloud"><Plus size={16}/>{w("添加云端模型","Add cloud model")}</Link>
          <button className="icon-button" aria-label={t("refresh")} onClick={() => query.refetch()} disabled={query.isFetching}><RefreshCw size={14}/></button></div>
      </header>
      <p className="page-footnote">{t("providerNote")}</p>
      {query.isError && <div className="error-box">{query.error.message}</div>}
      {providers.length ? (
        <div className="grid two">
          {providers.map((provider) => (
            <Panel key={provider.backend_id} title={name(provider.label)} aside={<span className="inline"><StatusDot status={provider.status} /> {value(provider.status)}</span>}>
              <div className="stack">
                <div className="inline"><Cloud size={16} /><strong>{provider.model ?? provider.backend_id}</strong></div>
                <Link className="back-link" to={provider.managed ? "/backends?edit="+provider.backend_id : "/backends"}>{w("管理连接","Manage connection")}</Link>
              </div>
            </Panel>
          ))}
        </div>
      ) : !query.isLoading ? <EmptyState>{t("noProvider")}</EmptyState> : null}
    </div>
  );
}

