import { useQuery } from "@tanstack/react-query";
import { Cloud, RefreshCw } from "lucide-react";

import { api } from "../api/client";
import { useI18n } from "../i18n";
import { EmptyState, Panel, StatusDot } from "../components/ui";

export function ProvidersPage() {
  const { t } = useI18n();
  const query = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const providers = query.data?.backends.filter((item) => item.mode === "proxy" || item.backend_id.includes("remote")) ?? [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("infrastructure")}</span>
          <h1>{t("providerTitle")}</h1>
          <p className="page-subtitle">{t("providerSubtitle")}</p>
        </div>
        <button className="button" onClick={() => query.refetch()} disabled={query.isFetching}><RefreshCw size={14} /> {t("refresh")}</button>
      </header>
      <p className="page-footnote">{t("providerNote")}</p>
      {query.isError && <div className="error-box">{query.error.message}</div>}
      {providers.length ? (
        <div className="grid two">
          {providers.map((provider) => (
            <Panel key={provider.backend_id} title={provider.label} aside={<span className="inline"><StatusDot status={provider.status} /> {provider.status}</span>}>
              <div className="stack">
                <div className="inline"><Cloud size={16} /><strong>{provider.model ?? provider.backend_id}</strong></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("status")}</span><span>{provider.status}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("capabilities")}</span><span>{provider.mode}</span></div>
                <div className="hint">API credentials are read from the configured environment variable and are never returned by this endpoint.</div>
              </div>
            </Panel>
          ))}
        </div>
      ) : !query.isLoading ? <EmptyState>{t("noProvider")}</EmptyState> : null}
    </div>
  );
}

