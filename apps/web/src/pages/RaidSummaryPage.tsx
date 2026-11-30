import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ApiError, get } from "../api";
import { RaidSummaryCard, type RaidSummaryView } from "../components/RaidSummary";
import { t } from "../i18n";
import { useTitle } from "./LegalPages";

/** Résumé public d'un raid (/resume/<id>, sans connexion) : lien posté par /logs ou depuis le Bilan du raid. */
export function RaidSummaryPage() {
  const { slug = "" } = useParams();
  const q = useQuery({
    queryKey: ["public-raid-summary", slug],
    queryFn: () => get<{ summary: RaidSummaryView }>(`/public/raid-summaries/${encodeURIComponent(slug)}`),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
  useTitle(q.data ? t("Résumé du raid · {name}", { name: q.data.summary.raidName ?? q.data.summary.summary.zone ?? q.data.summary.summary.title }) : t("Résumé du raid"));
  if (q.isPending) return <div className="rs-page panel pad"><p>{t("Chargement…")}</p></div>;
  if (q.isError) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="rs-page panel pad stack">
        <h2>{gone ? t("Résumé introuvable") : t("Erreur, réessaie.")}</h2>
        {gone && <p>{t("Ce résumé a été retiré, ou le lien est incomplet.")}</p>}
        <Link to="/">{t("Retour à l'accueil")}</Link>
      </div>
    );
  }
  return <article className="rs-page panel pad"><RaidSummaryCard view={q.data.summary} /></article>;
}
