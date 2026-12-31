import { zonedParts } from "@forever/game-data";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { get, post, put } from "../api";
import { dayMonth, placeSuffix } from "../guild";
import { dateLocale, getLang, t, tn, tx } from "../i18n";
import { monthLong } from "../i18n/dates";
import type { Member } from "../api";
import type { Guard } from "./AdminSections";
import { CharName } from "./CharName";
import { Modal } from "./Dialog";
import { TavernPvp } from "./Pvp";
import { TavernBets, TavernGoldOff } from "./TavernBets";
import { TavernCaisse } from "./TavernCaisse";

/** Partie affichée de la Taverne : death roll (classement, duels), paris, ou suivi JcJ (components/Pvp.tsx). */
export type TavernMode = "duels" | "paris" | "caisse" | "jcj";

/**
 * Taverne (14/12/2026, maquette-taverne-site) : la page Guilde › Membres › Taverne (jetons, classement, chiffres de la
 * saison, derniers duels) et le réglage Administration › Addon. Tout vient de GET /groups/:id/tavern ; le site tient les
 * soldes, les duels remontent par la synchro (le perdant confirme). Voir apps/api/src/lib/tavern.ts.
 */
export interface TavernRank { rank: number; userId: string; name: string; cls: string; wins: number; best: number; balance: number }
export interface TavernRecent { winner: string; winnerCls: string; loser: string; loserCls: string; stake: number; rolls: number[] | null; at: string }
export interface TavernState {
  enabled: boolean;
  seasons: { number: number; startedAt: string; endedAt: string | null }[];
  season: number | null;
  me: { balance: number; rank: number | null };
  ranking: TavernRank[];
  stats: {
    biggest: { stake: number; winner: string; winnerCls: string } | null;
    fastest: { rolls: number; winner: string; winnerCls: string } | null;
    streak: { n: number; name: string; cls: string } | null;
    duels: number; staked: number;
  };
  recent: TavernRecent[];
  canManage: boolean;
}

export const tavernKey = (groupId: string, season?: number) => ["tavern", groupId, season ?? "now"] as const;
export const useTavern = (groupId: string, season?: number) =>
  useQuery({ queryKey: tavernKey(groupId, season), queryFn: () => get<TavernState>(`/groups/${groupId}/tavern${season ? `?season=${season}` : ""}`) });

/** Tout ce qui dépend du réglage ou des saisons : la page, le détail de la guilde (onglet), le journal. */
const refresh = (qc: ReturnType<typeof useQueryClient>, groupId: string) => Promise.all([
  qc.invalidateQueries({ queryKey: ["tavern", groupId] }), qc.invalidateQueries({ queryKey: ["group", groupId] }), qc.invalidateQueries({ queryKey: ["group-audit", groupId] }),
]);

const nf = () => new Intl.NumberFormat(dateLocale());
const num = (n: number) => nf().format(n);

/** « hier 22:14 », « 22:14 » aujourd'hui, sinon « 12/12 » (heure de Paris). */
function whenText(iso: string, now = new Date()) {
  const z = zonedParts(new Date(iso)), n = zonedParts(now);
  const day = (p: { year: number; month: number; day: number }) => Date.UTC(p.year, p.month - 1, p.day) / 86400e3;
  const hm = `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
  const gap = day(n) - day(z);
  return gap <= 0 ? hm : gap === 1 ? `${t("hier")} ${hm}` : dayMonth(iso);
}
/** « 1er décembre », « 14 décembre » ; en anglais « 1 December » (heure de Paris). */
const dayLong = (iso: string) => {
  const z = zonedParts(new Date(iso));
  return `${z.day === 1 && getLang() === "fr" ? "1er" : z.day} ${monthLong(z.month)}`;
};

function Card({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return <section className={`tv-card${className ? ` ${className}` : ""}`}><h3>{title}</h3>{children}</section>;
}

/** Guilde › Membres › Taverne. `enabled` : le réglage de la guilde, lu du détail de la guilde (la page n'interroge rien si coupée). */
export function TavernPage({ groupId, enabled, myId, guard, mode = "duels", members = [], officer = false }: {
  groupId: string; enabled: boolean; myId: string | undefined; guard: Guard; mode?: TavernMode; members?: Member[]; officer?: boolean;
}) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<number | undefined>();
  const [ask, setAsk] = useState(false);
  const q = useQuery({ queryKey: tavernKey(groupId, picked), queryFn: () => get<TavernState>(`/groups/${groupId}/tavern${picked ? `?season=${picked}` : ""}`), enabled });
  const start = useMutation({ mutationFn: () => post<TavernState>(`/groups/${groupId}/tavern/seasons`, {}) });
  // La caisse en or reste ouverte même Taverne coupée : chacun doit pouvoir récupérer son or (17/12/2026)
  const caisse = <TavernCaisse groupId={groupId} members={members} guard={guard} />;
  if (mode === "caisse" && (!enabled || q.data?.enabled === false || q.isError)) return caisse;
  // Taverne coupée : la caisse en or continue (relecture finale du 17/12)
  const off = <div className="stack"><p className="hint tv-off">{t("La Taverne est coupée par la guilde.")}</p><TavernGoldOff groupId={groupId} guard={guard} officer={officer} myId={myId} /></div>;
  if (!enabled) return off;
  const d = q.data;
  if (!d) return <p className="hint">{q.isError ? t("Action impossible.") : t("Chargement…")}</p>;
  if (!d.enabled || d.season === null) return off;
  const season = d.seasons.find(s => s.number === d.season);
  const last = d.seasons.at(-1)?.number ?? d.season;
  const s = d.stats;
  const launch = () => void guard(async () => {
    await start.mutateAsync();
    setAsk(false);
    setPicked(undefined);
    await refresh(qc, groupId);
  });
  /** Titre et choix de la partie ; `action` : le bouton des officiers, à droite. */
  const head = (action: ReactNode) => (
      <div className="tv-hd">
        <div className="stack" style={{ gap: 4 }}>
          <h2>{mode === "jcj" ? t("Taverne") : t("Taverne · saison {n}", { n: d.season! })}</h2>
          {/* Mini-jeux de la Taverne (16/12/2026) : Death roll | Paris | JcJ (01/01/2027) */}
          <div className="pm-switch" role="group" aria-label={t("Mini-jeux de la Taverne")}>
            <button type="button" aria-pressed={mode === "duels"} onClick={() => nav(`/groups/${groupId}/membres/taverne`)}>{t("Death roll")}</button>
            <button type="button" aria-pressed={mode === "paris" || mode === "caisse"} onClick={() => nav(`/groups/${groupId}/membres/taverne/paris`)}>{t("Paris")}</button>
            <button type="button" aria-pressed={mode === "jcj"} onClick={() => nav(`/groups/${groupId}/membres/taverne/jcj`)}>{t("JcJ")}</button>
          </div>
          {mode === "duels" && <p className="tv-lead">{t("Death roll en jeu, dans l'onglet Taverne de l'addon. Chaque joueur reçoit 1 000 jetons à chaque reset du mercredi, sans plafond. Les jetons ne servent qu'à jouer : ils ne touchent jamais au butin.")}</p>}
        </div>
        {action}
      </div>
  );
  if (mode === "jcj") return <div className="tv stack"><TavernPvp groupId={groupId} guard={guard} head={head} /></div>;
  return (
    <div className="tv stack">
      {head(d.canManage && <button type="button" className="btn" onClick={() => setAsk(true)}>{t("Nouvelle saison…")}</button>)}
      {mode === "caisse" ? caisse : mode === "paris" ? <TavernBets groupId={groupId} myId={myId} members={members} guard={guard} officer={officer} /> : <>
      {d.seasons.length > 1 && (
        <div className="row tv-seasons" role="group" aria-label={t("Saisons")}>
          {[...d.seasons].reverse().map(x => (
            <button key={x.number} type="button" className="btn sm" aria-pressed={x.number === d.season} onClick={() => setPicked(x.number === last ? undefined : x.number)}>{t("Saison {n}", { n: x.number })}</button>
          ))}
        </div>
      )}
      <div className="tv-grid">
        <div className="stack tv-main">
          <section className="tv-card tv-mine">
            <div>
              <h3>{t("Tes jetons")}</h3>
              <div className="tv-sol">{num(d.me.balance)}<small>{t("jetons")}</small></div>
              <p className="tv-mut">{d.me.rank
                ? tx("{rank} de la guilde · +1 000 chaque mercredi", { rank: <span>{d.me.rank}<sup>{placeSuffix(d.me.rank)}</sup></span> })
                : t("Pas encore classé · +1 000 chaque mercredi")}</p>
            </div>
            <p className="tv-mut tv-how">{t("Ton solde compte tous tes persos.")}<br />{tx("Pour jouer : onglet {tab} de l'addon,", { tab: <b>{t("Taverne")}</b> })}<br />{t("ou clic droit sur un joueur › Défier au death roll.")}</p>
          </section>
          <Card title={season ? t("Classement · depuis le {date}", { date: dayLong(season.startedAt) }) : t("Classement")}>
            {d.ranking.length ? (
              <table className="tv-rank">
                <thead><tr><th>#</th><th>{t("Joueur")}</th><th className="r">{t("Victoires")}</th><th className="r tv-best">{t("Plus gros gain")}</th><th className="r">{t("Jetons")}</th></tr></thead>
                <tbody>
                  {d.ranking.map((r, i) => {
                    const mine = r.userId === myId;
                    const gap = i > 0 && r.rank > d.ranking[i - 1]!.rank + 1;
                    return (
                      <tr key={r.userId} className={mine ? "me" : undefined}>
                        <td className="n">{gap ? <span title={t("Ta place")}>{r.rank}</span> : r.rank}</td>
                        <td><CharName name={r.name} cls={r.cls} />{mine && <span className="tv-mut"> {t("(toi)")}</span>}</td>
                        <td className="r">{r.wins}</td><td className="r tv-best">{num(r.best)}</td><td className="j">{num(r.balance)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : <p className="tv-mut">{t("Aucun duel en jetons dans cette saison pour l'instant.")}</p>}
            <p className="tv-foot">{tx("… jusqu'au {n}, puis ta place si tu n'y es pas. Personne n'est affiché en bas du classement.", { n: <span>10<sup>{placeSuffix(10)}</sup></span> })}</p>
          </Card>
        </div>
        <div className="stack tv-side">
          <Card title={t("Chiffres de la saison")}>
            <div className="tv-stats">
              <div className="tv-stat"><div className="k">{t("Plus gros duel gagné")}</div>
                <div className="v">{s.biggest ? tx("{n} jetons · {who}", { n: <b>{num(s.biggest.stake)}</b>, who: <CharName name={s.biggest.winner} cls={s.biggest.winnerCls} /> }) : "—"}</div></div>
              <div className="tv-stat"><div className="k">{t("Victoire la plus rapide")}</div>
                <div className="v">{s.fastest ? tx("{n} · {who}", { n: <><b>{s.fastest.rolls}</b> {tn(s.fastest.rolls, "jet", "jets")}</>, who: <CharName name={s.fastest.winner} cls={s.fastest.winnerCls} /> }) : "—"}</div></div>
              <div className="tv-stat"><div className="k">{t("Plus longue série de victoires")}</div>
                <div className="v">{s.streak ? tx("{n} de suite · {who}", { n: <b>{s.streak.n}</b>, who: <CharName name={s.streak.name} cls={s.streak.cls} /> }) : "—"}</div></div>
              <div className="tv-stat"><div className="k">{t("Duels joués")}</div>
                <div className="v">{s.duels ? tx("{n} · {staked} jetons misés", { n: <b>{s.duels}</b>, staked: num(s.staked) }) : "—"}</div></div>
            </div>
          </Card>
          <Card title={t("Derniers duels")}>
            {d.recent.length ? (
              <ul className="tv-recent">
                {d.recent.map((r, i) => (
                  <li key={i}>
                    <span>{tx("{w} gagne {n} jetons contre {l}", { w: <CharName name={r.winner} cls={r.winnerCls} />, n: num(r.stake), l: <CharName name={r.loser} cls={r.loserCls} /> })}
                      {r.rolls && <> · {tn(r.rolls.length, "{n} jet", "{n} jets")}</>}</span>
                    <span className="d">{whenText(r.at)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="tv-mut">{t("Aucun duel pour l'instant.")}</p>}
            <p className="tv-mut">{t("Seulement les duels en jetons. L'or reste en jeu, dans le carnet de chacun.")}</p>
          </Card>
        </div>
      </div>
      </>}
      {ask && (
        <Modal label="tv-ask-t" className="tv-ask" onClose={() => setAsk(false)}>
          <h2 id="tv-ask-t">{t("Lancer la saison {n} ?", { n: last + 1 })}</h2>
          <p className="tv-mut">{t("Tout le monde repart à 1 000 jetons. Le classement de la saison {n} reste consultable. Cette action ne s'annule pas.", { n: last })}</p>
          <div className="row tv-ask-b">
            <button type="button" className="btn sm" onClick={() => setAsk(false)}>{t("Annuler")}</button>
            <button type="button" className="btn primary sm" disabled={start.isPending} onClick={launch}>{t("Lancer la saison {n}", { n: last + 1 })}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Administration › Addon : « Activée » ou « Coupée » (par défaut), pour toute la guilde. */
export function TavernSettings({ groupId, guard }: { groupId: string; guard: Guard }) {
  const qc = useQueryClient();
  const d = useTavern(groupId).data;
  const save = (enabled: boolean) => void guard(async () => {
    qc.setQueryData(tavernKey(groupId), await put<TavernState>(`/groups/${groupId}/tavern`, { enabled }));
    await refresh(qc, groupId);
  });
  return (
    <section className="stack admin-sec" aria-labelledby="tv-set-t">
      <h3 id="tv-set-t" style={{ margin: 0 }}>{t("Taverne")}</h3>
      <p className="hint" style={{ margin: 0 }}>{t("Death roll et jetons, pour toute la guilde.")}</p>
      {d && (
        <fieldset className="ann" aria-labelledby="tv-set-t">
          <label><input type="radio" name="tv" checked={d.enabled} onChange={() => save(true)} /><b>{t("Activée")}</b>
            <small>{t("Chaque joueur reçoit 1 000 jetons par semaine, sans plafond. Les duels en jetons comptent et la page Taverne s'affiche.")}</small></label>
          <label><input type="radio" name="tv" checked={!d.enabled} onChange={() => save(false)} /><b>{t("Coupée (par défaut)")}</b>
            <small>{t("Pas de jetons ni de page Taverne. En jeu, les duels pour l'or ou pour rien marchent toujours.")}</small></label>
        </fieldset>
      )}
      {d?.enabled && d.canManage && <p className="hint" style={{ margin: 0 }}>{t("Les nouvelles saisons se lancent depuis la page Taverne, en haut à droite.")}</p>}
    </section>
  );
}

