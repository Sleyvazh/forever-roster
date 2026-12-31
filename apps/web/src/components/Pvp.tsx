import { PVP_MAX_RANK, PVP_REWARDS, pvpEstimate, pvpMapName, pvpProgress, pvpTally, pvpTitle, RACES, zonedParts, type PvpGame, type PvpResult, type PvpSummary } from "@forever/game-data";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { get, put } from "../api";
import { agoText, dayMonth } from "../guild";
import { dateLocale, getLang, N, t, tn, tx } from "../i18n";
import type { Guard } from "./AdminSections";
import { CharName } from "./CharName";
import { Modal } from "./Dialog";

/**
 * Suivi JcJ (01/01/2027, maquette-jcj-site) : l'onglet « JcJ » de la Taverne (un officier l'ouvre, chaque joueur l'active pour lui,
 * liste des persos montrés à la guilde) et l'onglet « JcJ » d'une fiche (frise des 14 rangs, parties). Les parties viennent de
 * l'addon 1.14.0, par la synchro ; voir apps/api/src/lib/pvp.ts.
 */
interface PvpRow { id: string; name: string; cls: string; race: string; mine: boolean; level: number; total: number; steps: number[]; wins: number; losses: number }
interface PvpState { tavern: boolean; open: boolean; canManage: boolean; me: { on: boolean; visible: boolean; lastSync: string | null }; characters: PvpRow[] }
interface CharPvp { group: { id: string; name: string } | null; open: boolean; on: boolean; visible: boolean; lastSync: string | null; summary: PvpSummary | null; games: PvpGame[] }

const pvpKey = (groupId: string) => ["pvp", groupId] as const;
export const useCharPvp = (characterId: string) => useQuery({ queryKey: ["char-pvp", characterId], queryFn: () => get<CharPvp>(`/characters/${characterId}/pvp`) });

/** Réglages (guilde ou joueur) : réponse gardée, et tout ce qui en dépend rechargé. */
function useSetPvp(groupId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (x: { path: "" | "/me"; body: Record<string, boolean> }) => put<PvpState>(`/groups/${groupId}/pvp${x.path}`, x.body),
    onSuccess: d => { qc.setQueryData(pvpKey(groupId), d); return Promise.all([qc.invalidateQueries({ queryKey: ["char-pvp"] }), qc.invalidateQueries({ queryKey: ["group-audit", groupId] })]); },
  });
}

function VisibleBox({ groupId, checked, guard }: { groupId: string; checked: boolean; guard?: Guard }) {
  const set = useSetPvp(groupId);
  // Case cochée tout de suite ; elle revient à l'état du site si l'envoi échoue
  const [want, setWant] = useState<boolean | null>(null);
  const change = (visible: boolean) => {
    setWant(visible);
    const go = async () => { await set.mutateAsync({ path: "/me", body: { visible } }); };
    void (guard ? guard(go) : go().catch(() => {})).finally(() => setWant(null));
  };
  return (
    <label className="jc-ck" title={t("Pour tous tes persos rangés dans cette guilde")}>
      <input type="checkbox" checked={want ?? checked} disabled={want !== null} onChange={e => change(e.target.checked)} /> {t("Visible par la guilde")}
    </label>
  );
}

function Ask({ title, text, action, busy, onOk, onClose }: { title: string; text: string; action: string; busy: boolean; onOk: () => void; onClose: () => void }) {
  return (
    <Modal label="jc-ask-t" className="tv-ask" onClose={onClose}>
      <h2 id="jc-ask-t">{title}</h2>
      <p className="tv-mut">{text}</p>
      <div className="row tv-ask-b">
        <button type="button" className="btn sm" onClick={onClose}>{t("Annuler")}</button>
        <button type="button" className="btn danger sm" disabled={busy} onClick={onOk}>{action}</button>
      </div>
    </Modal>
  );
}

/** Place sur la frise, en % : 0 au rang 1, 100 au rang 14. */
const along = (s: Pick<PvpSummary, "level" | "total" | "steps">) => Math.max(0, Math.min(1, (s.level - 1 + pvpProgress(s)) / (PVP_MAX_RANK - 1))) * 100;

/** Taverne › JcJ. `head` : l'en-tête de la Taverne (titre et mini-jeux), qui reçoit le bouton des officiers. */
export function TavernPvp({ groupId, guard, head }: { groupId: string; guard: Guard; head: (action: ReactNode) => ReactNode }) {
  const q = useQuery({ queryKey: pvpKey(groupId), queryFn: () => get<PvpState>(`/groups/${groupId}/pvp`) });
  const set = useSetPvp(groupId);
  const [ask, setAsk] = useState<"close" | "stop" | null>(null);
  const send = (path: "" | "/me", body: Record<string, boolean>) => void guard(async () => { await set.mutateAsync({ path, body }); setAsk(null); });
  const d = q.data;
  if (!d) return <>{head(null)}<p className="hint">{q.isError ? t("Action impossible.") : t("Chargement…")}</p></>;
  if (!d.open) return <>{head(null)}
    <div className="jc-open">
      <h3>{t("Le suivi JcJ est fermé")}</h3>
      <p>{t("Une fois ouvert, chaque membre pourra envoyer ses champs de bataille avec sa synchro et retrouver ses rangs sur sa fiche. Rien n'est montré à la guilde sans son accord.")}</p>
      {d.canManage ? <button type="button" className="btn primary" disabled={set.isPending} onClick={() => send("", { open: true })}>{t("Ouvrir à la guilde")}</button>
        : <p className="hint">{t("Un officier peut l'ouvrir ici.")}</p>}
    </div></>;
  return <>
    {head(d.canManage && <button type="button" className="btn sm" onClick={() => setAsk("close")}>{t("Fermer pour la guilde…")}</button>)}
    {d.me.on ? (
      <div className="jc-me">
        <p><b className="jc-g">{t("Ton suivi est actif.")}</b> {d.me.lastSync ? t("Dernières parties reçues {ago}.", { ago: agoText(d.me.lastSync) }) : t("Rien reçu pour l'instant : allume l'onglet JcJ de l'addon (/fr jcj), puis fais ta synchro.")}</p>
        <VisibleBox groupId={groupId} checked={d.me.visible} guard={guard} />
        <button type="button" className="btn ghost sm" onClick={() => setAsk("stop")}>{t("Arrêter…")}</button>
      </div>
    ) : (
      <div className="jc-open">
        <h3>{t("Suis tes champs de bataille ici")}</h3>
        <p>{t("L'addon enverra tes parties avec ta synchro : résultat, points, honneur et scores. Jamais le nom des joueurs de ton groupe.")}</p>
        <button type="button" className="btn primary" disabled={set.isPending} onClick={() => send("/me", { on: true })}>{t("Activer pour moi")}</button>
      </div>
    )}
    {d.characters.length > 0 && (
      <ul className="jc-list">
        {d.characters.map(c => (
          <li key={c.id}>
            <Link to={c.mine ? `/persos/${c.id}/jcj` : `/groups/${groupId}/membres/persos?perso=${c.id}`}>
              <CharName name={c.name} cls={c.cls} />
              <span className="jc-line" style={{ "--p": `${along(c)}%` } as CSSProperties} aria-hidden="true"><i /><em /></span>
              <span title={pvpTitle(c.level, RACES[c.race]?.faction ?? "Horde", getLang()) ?? undefined}>{c.level ? t("rang {n}", { n: c.level }) : t("sans rang")}</span>
              <span className="num jc-wl" aria-label={t("{w} victoires, {l} défaites", { w: c.wins, l: c.losses })}>{c.wins} – {c.losses}</span>
            </Link>
          </li>
        ))}
      </ul>
    )}
    <p className="hint" style={{ margin: 0 }}>{d.characters.length ? t("Seuls ceux qui ont coché « Visible par la guilde » apparaissent. Un clic ouvre la fiche.") : t("Personne n'a encore coché « Visible par la guilde ».")}</p>
    {ask === "close" && <Ask title={t("Fermer le JcJ pour la guilde ?")} action={t("Fermer et effacer")} busy={set.isPending} onClose={() => setAsk(null)} onOk={() => send("", { open: false })}
      text={t("Le suivi de chaque membre s'arrête et leurs parties sont effacées du site. Leurs addons gardent tout en jeu.")} />}
    {ask === "stop" && <Ask title={t("Arrêter ton suivi JcJ ?")} action={t("Arrêter et effacer")} busy={set.isPending} onClose={() => setAsk(null)} onOk={() => send("/me", { on: false })}
      text={t("Tes parties et tes rangs sont effacés du site. Ton addon garde tout en jeu : si tu réactives le suivi, il les renverra.")} />}
  </>;
}

/* ---------- Fiche d'un perso ---------- */

const RESULT: Record<PvpResult, string> = { w: N("Victoire"), l: N("Défaite"), d: N("Match nul"), q: N("Quittée") };
const SHOWN = 10;
const iso = (at: number) => new Date(at * 1000).toISOString();
const hour = (at: number) => { const z = zonedParts(new Date(at * 1000)); return `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`; };
const num = (n: number) => new Intl.NumberFormat(dateLocale()).format(n);
const plus = (n: number | null) => (n === null ? "—" : `+${num(n)}`);
/** Nom court des champs de bataille connus ; les autres gardent le nom donné par le jeu. */
const SHORT: Record<number, { fr: string; en: string }> = { 489: { fr: "Goulet", en: "Warsong" }, 529: { fr: "Arathi", en: "Arathi" }, 30: { fr: "Alterac", en: "Alterac" } };

/** Onglet « JcJ » d'une fiche. `mine` : mon perso (réglages) ; sinon la fiche vue par la guilde, en lecture. */
export function CharacterPvp({ characterId, race, mine }: { characterId: string; race: string; mine: boolean }) {
  const q = useCharPvp(characterId);
  const d = q.data;
  if (!d) return <p className="hint">{q.isError ? t("Action impossible.") : t("Chargement…")}</p>;
  if (!d.summary) {
    if (!mine || !d.group) return <p className="hint">{t("Rien à montrer ici.")}</p>;
    if (!d.on) return <div className="jc-open"><p>{t("Ton suivi JcJ n'est pas activé dans {name}.", { name: d.group.name })}</p>
      <Link className="btn primary" to={`/groups/${d.group.id}/membres/taverne/jcj`}>{t("L'activer dans la Taverne")}</Link></div>;
    return <p className="hint">{t("Rien reçu pour l'instant : allume l'onglet JcJ de l'addon (/fr jcj), puis fais ta synchro.")}</p>;
  }
  return <Sheet s={d.summary} games={d.games} faction={RACES[race]?.faction ?? "Horde"} box={mine && d.group ? <VisibleBox groupId={d.group.id} checked={d.visible} /> : null} />;
}

function Sheet({ s, games, faction, box }: { s: PvpSummary; games: PvpGame[]; faction: string; box: ReactNode }) {
  const lang = getLang();
  const [sel, setSel] = useState(Math.min(s.level + 1, s.max));
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const tally = pvpTally(s.maps);
  const upAt = (r: number) => s.ups.find(u => u.rank === r);
  const up = upAt(sel), est = pvpEstimate(s, games, sel);
  const map = (id: number, short = true) => (short && SHORT[id]?.[lang]) || pvpMapName(id, lang, s.names);
  const right = sel <= s.level
    ? { big: t("Déjà passé"), small: up ? t("le {date}, après {n}", { date: dayMonth(iso(up.at)), n: tn(up.games, "{n} partie", "{n} parties") }) : t("avant le suivi") }
    : !est ? { big: "—", small: t("le jeu ne l'a pas encore donné") }
      : est.capped ? { big: t("Plafond atteint"), small: t("plus de points avant la remise à zéro de la semaine") }
        : { big: tn(est.games, est.rough ? "Environ {n} partie" : "Encore {n} partie", est.rough ? "Environ {n} parties" : "Encore {n} parties"),
            small: est.beyond ? t("au-delà du plafond de cette semaine") : tn(est.wins, "ou {n} victoire", "ou {n} victoires de suite") };
  const reward = PVP_REWARDS[sel - 1];
  return (
    <div className="jc">
      <div className="jc-hd">
        <div><h3>{pvpTitle(s.level, faction, lang) ?? t("Sans rang")}</h3>{s.level > 0 && <span>{t("rang {n}", { n: s.level })}</span>}</div>
        {box}
      </div>
      <ol className="jc-fr" style={{ "--p": `${along(s)}%` } as CSSProperties} aria-label={t("Les 14 rangs")}>
        {Array.from({ length: PVP_MAX_RANK }, (_, i) => i + 1).map(r => {
          const u = r <= s.level ? upAt(r) : undefined;
          return (
            <li key={r} className={r < s.level ? "on" : r === s.level ? "now" : undefined}>
              <button type="button" aria-pressed={r === sel} aria-label={`${t("rang {n}", { n: r })} · ${pvpTitle(r, faction, lang)}`} onClick={() => setSel(r)}>
                <time dateTime={u && iso(u.at)}>{u && dayMonth(iso(u.at))}</time><i /><b>{r}</b>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="jc-dt" style={{ "--at": (sel - 0.5) / PVP_MAX_RANK } as CSSProperties} aria-live="polite">
        <div><small>{t("Au rang {n}, {title}", { n: sel, title: pvpTitle(sel, faction, lang) ?? "" })}</small><strong>{reward?.[lang] ?? t("récompense inconnue")}</strong></div>
        <div className="r"><strong className="jc-g">{right.big}</strong><span>{right.small}</span></div>
      </div>
      <div className="jc-rec">
        <p><b>{tally.w}</b> {tn(tally.w, "victoire", "victoires")} <b className="l">{tally.l}</b> {tn(tally.l, "défaite", "défaites")}</p>
        <div className="jc-bg">{Object.entries(s.maps).sort((a, b) => b[1].w + b[1].l - a[1].w - a[1].l).map(([id, m]) => (
          <div key={id} title={map(Number(id), false)}><small>{map(Number(id))}</small><strong>{m.w} – {m.l}</strong></div>
        ))}</div>
      </div>
      {games.length > 0 && (
        <table className="jc-t">
          <thead><tr><th>{t("Dernières parties")}</th><th><span className="sr-only">{t("Résultat")}</span></th><th><span className="sr-only">{t("Champ de bataille")}</span></th><th className="r">{t("points")}</th><th className="r">{t("honneur")}</th></tr></thead>
          <tbody>
            {games.slice(0, all ? undefined : SHOWN).map(g => {
              const more = [
                g.duration !== null && t("{n} min de jeu", { n: Math.round(g.duration / 60) }), g.wait !== null && t("{n} min d'attente", { n: Math.round(g.wait / 60) }),
                g.kills !== null && tn(g.kills, "{n} coup fatal", "{n} coups fatals"), g.deaths !== null && tn(g.deaths, "{n} mort", "{n} morts"),
                g.damage !== null && t("{n} dégâts", { n: num(g.damage) }), g.healing !== null && t("{n} soins", { n: num(g.healing) }),
                g.cap && t("jouée au plafond de la semaine"),
              ].filter(Boolean).join(" · ");
              const isOpen = open === g.at;
              return [
                <tr key={g.at} className={isOpen ? "open" : undefined}>
                  <td className="num"><button type="button" aria-expanded={isOpen} disabled={!more} onClick={() => setOpen(isOpen ? null : g.at)}>{dayMonth(iso(g.at))} {hour(g.at)}</button></td>
                  <td className={g.result === "w" ? "w" : g.result === "l" ? "l" : undefined}>{t(RESULT[g.result])}</td><td>{map(g.map)}</td>
                  <td className="r num">{plus(g.points)}</td><td className="r num">{plus(g.honor)}</td>
                </tr>,
                isOpen && <tr key={`${g.at}+`} className="jc-more"><td colSpan={5}>{more}</td></tr>,
              ];
            })}
          </tbody>
        </table>
      )}
      {!all && games.length > SHOWN && <button type="button" className="btn ghost sm" onClick={() => setAll(true)}>{tx("Voir les {n} dernières", { n: games.length })}</button>}
    </div>
  );
}
