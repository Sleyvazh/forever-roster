import { REP_ADJUST_MAX, REP_REASON, REP_TITLE_MAX, type RepDetail, type RepRecentResponse, type ReputationResponse, type RepSource, type RepTitledTier } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type CSSProperties } from "react";
import { ApiError, get, post, put } from "../api";
import { dateLocale, t } from "../i18n";
import { REP_SOURCE_LABEL, REP_TIER_COLOR, repTierLabel } from "../reputation";

/**
 * Réputation envers la guilde (Forever, 01/12/2026) : barre comme en jeu, fiche du joueur (d'où elle vient, titre,
 * correction d'un officier), carte de l'Accueil, titres dans Administration.
 */

const fmt = (n: number) => new Intl.NumberFormat(dateLocale()).format(n);
const day = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: "2-digit", month: "2-digit", timeZone: "Europe/Paris" });
const TITLED: RepTitledTier[] = ["friendly", "honored", "revered", "exalted"];
const SOURCES: RepSource[] = ["quest", "order", "questPaid", "raid", "outing", "adjust"];

export const repKeys = {
  all: (g: string) => ["reputation", g] as const,
  one: (g: string, u: string) => ["reputation", g, u] as const,
  recent: (g: string) => ["reputation", g, "recent"] as const,
};
/** Paliers et titres de tous les membres (Membres › Par joueur). */
export const useGuildReputation = (groupId: string, enabled = true) =>
  useQuery({ queryKey: repKeys.all(groupId), queryFn: () => get<ReputationResponse>(`/groups/${groupId}/reputation`), staleTime: 60_000, enabled });

/** Palier en couleur et barre « 6 230 / 10 500 ». */
export function RepBar({ d, compact = false }: { d: Pick<RepDetail, "tier" | "total" | "floor" | "next" | "inTier" | "span">; compact?: boolean }) {
  const pct = d.next == null ? 100 : Math.min(100, Math.round(d.inTier / d.span * 100));
  const color = REP_TIER_COLOR[d.tier];
  return (
    <div className={`rep-bar${compact ? " sm" : ""}`} style={{ "--rc": color } as CSSProperties}>
      <span className="rep-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={t("Réputation : {tier}", { tier: repTierLabel(d.tier) })}>
        <i style={{ width: `${pct}%` }} />
        <b>{repTierLabel(d.tier)}</b>
      </span>
      <span className="rep-num num">{d.next == null ? fmt(d.total) : `${fmt(d.total)} / ${fmt(d.next)}`}</span>
    </div>
  );
}

/** Section de la fiche du joueur. */
export function ReputationSection({ groupId, userId, mine, officer }: { groupId: string; userId: string; mine: boolean; officer: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: repKeys.one(groupId, userId), queryFn: () => get<{ reputation: RepDetail }>(`/groups/${groupId}/reputation/${userId}`) });
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const d = q.data?.reputation;
  if (!d) return null;
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ["reputation", groupId] }); } catch (e) { setError(e instanceof ApiError ? e.message : t("Enregistrement impossible.")); }
  };
  const n = Number(delta);
  const valid = Number.isInteger(n) && n !== 0 && Math.abs(n) <= REP_ADJUST_MAX && reason.trim().length >= REP_REASON.min;
  const sources = SOURCES.filter(s => d.bySource[s]);
  return (
    <section className="rep-sec" aria-labelledby={`rep-${userId}`}>
      <h4 className="gm-sec" id={`rep-${userId}`}>{t("Réputation auprès de la guilde")}</h4>
      <div className="rep-who">
        {d.title ? <span className="rep-title">« {d.title} »</span> : <span className="muted small">{t("Pas de titre")}</span>}
      </div>
      <RepBar d={d} />
      <details className="rep-from">
        <summary>{mine ? t("D'où vient ta réputation") : t("D'où vient sa réputation")}</summary>
        {sources.length === 0 ? <p className="muted small">{t("Rien pour l'instant : quêtes, commandes, raids et sorties en rapportent.")}</p> : (
          <ul className="rep-src">{sources.map(s => <li key={s}><span>{t(REP_SOURCE_LABEL[s])}</span><b className="num">{d.bySource[s]! > 0 ? "+" : ""}{fmt(d.bySource[s]!)}</b></li>)}</ul>
        )}
        {d.recent.length > 0 && (
          <ul className="rep-recent" aria-label={t("Derniers gains")}>
            {d.recent.map((g, i) => (
              <li key={i}><span className={`num ${g.points < 0 ? "minus" : "plus"}`}>{g.points > 0 ? `+${fmt(g.points)}` : fmt(g.points)}</span>
                <span>{t(REP_SOURCE_LABEL[g.source])}{g.label ? ` : ${g.label}` : ""}</span><span className="muted small">{day(g.at)}</span></li>
            ))}
          </ul>
        )}
      </details>
      {mine && d.reached.length > 0 && (
        <div className="fld rep-choice">
          <label htmlFor="rep-title">{t("Titre affiché")}</label>
          <select id="rep-title" value={d.choice ?? ""} onChange={e => void run(() => put(`/groups/${groupId}/reputation/title`, { title: e.target.value === "" ? null : e.target.value }))}>
            <option value="">{t("Le plus haut atteint")}</option>
            {d.reached.map(r => <option key={r} value={r}>{repTierLabel(r)}</option>)}
            <option value="none">{t("Aucun")}</option>
          </select>
        </div>
      )}
      {officer && (
        <form className="lc-form" onSubmit={e => { e.preventDefault(); if (valid) void run(async () => { await post(`/groups/${groupId}/reputation/${userId}/adjust`, { delta: n, reason: reason.trim() }); setDelta(""); setReason(""); }); }}>
          <div className="fld"><label htmlFor={`rep-d-${userId}`}>{t("Corriger la réputation")}</label>
            <input id={`rep-d-${userId}`} type="number" inputMode="numeric" min={-REP_ADJUST_MAX} max={REP_ADJUST_MAX} step={50} value={delta} onChange={e => setDelta(e.target.value)} placeholder="+250" style={{ width: 110 }} /></div>
          <div className="fld" style={{ flex: "1 1 200px" }}><label htmlFor={`rep-r-${userId}`}>{t("Motif")}</label>
            <input id={`rep-r-${userId}`} type="text" minLength={REP_REASON.min} maxLength={REP_REASON.max} value={reason} onChange={e => setReason(e.target.value)} placeholder={t("Ex. organisation de la soirée")} /></div>
          <button type="submit" className="btn sm" disabled={!valid}>{t("Corriger")}</button>
        </form>
      )}
      {error && <div className="alert error" role="alert">{error}</div>}
    </section>
  );
}

/** Carte de l'Accueil : ma réputation et les paliers de la guilde des 7 derniers jours. */
export function ReputationHomeCard({ groupId, groupName }: { groupId: string; groupName: string }) {
  const q = useQuery({ queryKey: repKeys.recent(groupId), queryFn: () => get<RepRecentResponse>(`/groups/${groupId}/reputation/recent`), staleTime: 60_000 });
  const d = q.data;
  if (!d?.me) return null;
  return (
    <section className="hm-card rep-home" aria-labelledby="hm-rep">
      <div className="hm-h"><h3 id="hm-rep">{t("Réputation")} <small>{groupName}</small></h3>{d.me.title && <span className="rep-title small">« {d.me.title} »</span>}</div>
      <RepBar d={d.me} compact />
      {d.milestones.length > 0 && (
        <ul className="rep-ms" aria-label={t("Paliers de la guilde, 7 derniers jours")}>
          {d.milestones.map(m => (
            <li key={`${m.userId}-${m.tier}`}><i className="rep-dot" style={{ background: REP_TIER_COLOR[m.tier] }} aria-hidden="true" />
              <span>{t("{name} est maintenant {tier}", { name: m.name, tier: repTierLabel(m.tier) })}</span><span className="muted small">{day(m.at)}</span></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Administration › Réputation : les officiers renomment les titres ({guilde} = nom de la guilde). */
export function ReputationTitlesAdmin({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  const q = useGuildReputation(groupId);
  const [draft, setDraft] = useState<Partial<Record<RepTitledTier, string>> | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!q.data) return <p className="muted">{t("Chargement…")}</p>;
  const values = draft ?? q.data.custom;
  const save = async () => {
    setMsg(null);
    try {
      await put(`/groups/${groupId}/reputation/titles`, Object.fromEntries(TITLED.map(k => [k, (values[k] ?? "").trim()])));
      await qc.invalidateQueries({ queryKey: ["reputation", groupId] });
      setDraft(null); setMsg({ ok: true, text: t("Titres enregistrés.") });
    } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : t("Enregistrement impossible.") }); }
  };
  return (
    <form className="stack" onSubmit={e => { e.preventDefault(); void save(); }}>
      <p className="hint" style={{ margin: 0 }}>{t("Chaque palier donne un titre que le joueur peut afficher. Laisse vide pour garder le titre par défaut ; {guilde} est remplacé par le nom de la guilde.")}</p>
      {TITLED.map(k => (
        <div className="fld" key={k}>
          <label htmlFor={`rt-${k}`}><b style={{ color: REP_TIER_COLOR[k] }}>{repTierLabel(k)}</b></label>
          <input id={`rt-${k}`} type="text" maxLength={REP_TITLE_MAX} value={values[k] ?? ""} placeholder={q.data!.titles[k]} onChange={e => setDraft({ ...values, [k]: e.target.value })} />
        </div>
      ))}
      <div className="row"><button type="submit" className="btn primary sm" disabled={!draft}>{t("Enregistrer")}</button></div>
      {msg && <div className={`alert ${msg.ok ? "ok" : "error"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
    </form>
  );
}
