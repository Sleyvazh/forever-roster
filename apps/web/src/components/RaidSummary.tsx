import { classColor, type PrizeKey, type RaidLogSummary } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ApiError, del, get, post } from "../api";
import { dateLocale, N, t, tn } from "../i18n";
import { ExternalLink } from "./ExternalLink";

/**
 * Résumé du raid et podium (Warcraft Logs, 30/11/2026) : la carte (page publique /resume/<id> et Bilan du raid), et
 * l'encadré du Bilan (poser le lien du rapport, actualiser, retirer). Que du positif nommé : les morts sont un total.
 */

export interface RaidSummaryView {
  id: string; slug: string; url: string; reportUrl: string; raidId: string | null; raidName: string | null;
  group: { id: string; name: string; lang: "fr" | "en"; game: "forever" | "retail" };
  summary: Omit<RaidLogSummary, "players">; present: string[]; loot: { itemId: number; name: string }[];
  createdAt: string; updatedAt: string; canManage: boolean;
}

const MEDALS = ["🥇", "🥈", "🥉"];
export const PRIZES: Record<PrizeKey, { emoji: string; label: string; hint: string }> = {
  guardian: { emoji: "😇", label: N("Ange gardien"), hint: N("le plus de soins") },
  bulwark: { emoji: "🛡️", label: N("Rempart"), hint: N("le plus de coups encaissés en tank") },
  silence: { emoji: "🤫", label: N("Silence !"), hint: N("le plus d'interruptions") },
  antidote: { emoji: "🧪", label: N("Antidote"), hint: N("le plus de poisons, maladies, malédictions et magie retirés aux alliés") },
  purge: { emoji: "✨", label: N("Purge !"), hint: N("le plus de buffs retirés aux ennemis") },
  standing: { emoji: "🧍", label: N("Toujours debout"), hint: N("debout du premier au dernier boss") },
};

const nf = (n: number) => Math.round(n).toLocaleString(dateLocale());
const duration = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? t("{n} min", { n: min }) : t("{h} h {m}", { h: Math.floor(min / 60), m: String(min % 60).padStart(2, "0") });
};
/** Nom à la couleur de sa classe, assombrie en thème clair pour rester lisible (.cn). */
const Name = ({ name, cls }: { name: string; cls: string }) => <b className="cn" style={{ "--cc": classColor(cls) ?? "var(--ink)" } as CSSProperties}>{name}</b>;

export function RaidSummaryCard({ view }: { view: RaidSummaryView }) {
  const s = view.summary;
  const raw = new Date(s.startTime).toLocaleDateString(dateLocale(), { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });
  const day = raw.charAt(0).toUpperCase() + raw.slice(1);
  const killed = s.bosses.filter(b => b.kill).length;
  return (
    <div className="rs stack">
      <header className="rs-head">
        <div className="eyebrow">{view.group.name}</div>
        <h2>{view.raidName ?? (s.zone || s.title)}</h2>
        <p className="rs-sub">{[day, s.zone && view.raidName !== s.zone ? s.zone : null, duration(s.durationMs)].filter(Boolean).join(" · ")}</p>
      </header>

      {s.podium.length > 0 && (
        <section className="stack" aria-label={t("Podium des DPS")}>
          <h3>{t("Podium des DPS")}</h3>
          <ol className="rs-podium">
            {s.podium.map((p, i) => (
              <li key={p.name} className={`rs-step rs-step-${i + 1}`}>
                <span className="rs-medal" aria-hidden="true">{MEDALS[i]}</span>
                <Name name={p.name} cls={p.cls} />
                <span className="rs-dps">{t("{n} DPS", { n: nf(p.dps) })}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {s.prizes.length > 0 && (
        <section className="stack">
          <h3>{t("Les prix de la soirée")}</h3>
          <ul className="rs-prizes">
            {s.prizes.map(p => (
              <li key={p.key}>
                <span className="rs-prize-emoji" aria-hidden="true">{PRIZES[p.key].emoji}</span>
                <span><b>{t(PRIZES[p.key].label)}</b> <span className="rs-hint">{t(PRIZES[p.key].hint)}</span></span>
                <span className="rs-prize-names">{p.names.map((n, i) => <span key={n.name}>{i > 0 && ", "}<Name {...n} /></span>)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="stack">
        <h3>{t("Les boss")}</h3>
        <p className="rs-stats">
          {[t("{k} / {n} boss", { k: killed, n: s.bosses.length }), tn(s.wipes, "{n} essai", "{n} essais"), tn(s.deaths, "{n} mort dans le raid", "{n} morts dans le raid")].join(" · ")}
        </p>
        <ul className="rs-bosses">
          {s.bosses.map(b => (
            <li key={b.name} className={b.kill ? "ok" : ""}>
              <span aria-hidden="true">{b.kill ? "✓" : "✗"}</span> {b.name}
              <span className="rs-hint"> · {b.kill ? tn(b.tries, "tombé au 1er essai", "tombé au {n}e essai") : tn(b.tries, "{n} essai", "{n} essais")}</span>
            </li>
          ))}
        </ul>
      </section>

      {view.present.length > 0 && (
        <section className="stack">
          <h3>{tn(view.present.length, "{n} présent", "{n} présents")}</h3>
          <p className="rs-names">{view.present.join(", ")}</p>
        </section>
      )}
      {view.loot.length > 0 && (
        <section className="stack">
          <h3>{t("Le butin")}</h3>
          <p className="rs-names">{view.loot.map(l => l.name).join(", ")}</p>
        </section>
      )}

      <p className="rs-foot"><ExternalLink href={view.reportUrl}>{t("Le rapport sur Warcraft Logs")}</ExternalLink></p>
    </div>
  );
}

/** Encadré du Bilan : le résumé de ce raid, ou le champ « Lien du rapport ». */
export function RaidSummaryPanel({ groupId, raidId }: { groupId: string; raidId: string }) {
  const qc = useQueryClient();
  const key = ["raid-summary", raidId];
  const q = useQuery({ queryKey: key, queryFn: () => get<{ summary: RaidSummaryView | null; configured: boolean; canPost: boolean }>(`/groups/${groupId}/raids/${raidId}/raid-summary`) });
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!q.data) return null;
  const { summary, configured, canPost } = q.data;
  if (!summary && (!canPost || !configured)) return null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: key }); setLink(""); }
    catch (e) { setError(e instanceof ApiError ? e.message : t("Erreur, réessaie.")); }
    finally { setBusy(false); }
  };
  return (
    <section className="panel pad stack rs-panel">
      <div className="row between">
        <h3 style={{ margin: 0 }}>{t("Résumé Warcraft Logs")}</h3>
        {summary && <Link to={`/resume/${summary.slug}`}>{t("Voir le résumé public")}</Link>}
      </div>
      {summary ? (
        <>
          <RaidSummaryCard view={summary} />
          {(canPost || summary.canManage) && (
            <div className="row">
              {canPost && <button type="button" className="btn sm" disabled={busy} onClick={() => run(() => post(`/raid-summaries/${summary.id}/refresh`))}>{t("Actualiser")}</button>}
              {summary.canManage && <button type="button" className="btn ghost sm" disabled={busy}
                onClick={() => { if (window.confirm(t("Retirer ce résumé ? Son lien public ne marchera plus."))) void run(() => del(`/raid-summaries/${summary.id}`)); }}>{t("Retirer")}</button>}
            </div>
          )}
        </>
      ) : (
        <form className="stack" onSubmit={e => { e.preventDefault(); if (link.trim()) void run(() => post(`/groups/${groupId}/raid-summaries`, { link: link.trim(), raidId })); }}>
          <p>{t("Une fois le rapport publié sur Warcraft Logs (public ou non listé), colle son lien : le site en tire le podium et les prix de la soirée. Sur Discord, /logs fait pareil.")}</p>
          <label className="rs-field stack">
            <span>{t("Lien du rapport")}</span>
            <input type="url" inputMode="url" value={link} onChange={e => setLink(e.target.value)} placeholder="https://forever.warcraftlogs.com/reports/…" />
          </label>
          <div className="row"><button type="submit" className="btn primary" disabled={busy || !link.trim()}>{busy ? t("Lecture du rapport…") : t("Faire le résumé")}</button></div>
        </form>
      )}
      {error && <div className="alert error" role="alert">{error}</div>}
    </section>
  );
}
