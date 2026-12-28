import { gameName, itemLinks, type AttendanceStatus, type LootCategoryCounts, type LootHow, type LootMethod, type LootResponse } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, del, get, post, put } from "../api";
import { useGameText } from "../gameText";
import { CharName } from "./CharName";
import { DialogHead, Modal } from "./Dialog";
import { ExternalLink } from "./ExternalLink";
import { LootDetail } from "./Loot";
import { LootDialog, PasteLootDialog, PresenceDialog, type ManualEntry } from "./ManualLog";
import { dateLocale, getLang, t, tn } from "../i18n";
import { attendanceLabel, lootMethodLabel, lootResponseLabel } from "../i18n/game";

/* ---------- Bilan d'un raid (page du raid) ---------- */

export interface RaidLogView {
  /** Compo de ce bilan (raid « 2 × 10 »), 1 sinon. */
  comp: number;
  /** Bilan de l'addon reçu ; sinon, rempli à la main (22/12/2026). `presence` : qui a noté la présence à la main. */
  addon: boolean; hasPresence: boolean; presence: { by: string; at: string } | null;
  recorder: string; startedAt: string; endedAt: string; updatedAt: string;
  attendance: { name: string; characterId: string | null; cls: string; owner: string | null; status: AttendanceStatus; first: number | null; last: number | null }[];
  loot: { itemId: number; itemName: string; quality: number; boss: string; at: number; name: string; characterId: string | null; cls: string; bis: boolean;
    method: LootMethod | null; response: LootResponse | null; detail: string;
    /** Lot I : nom noté par l'addon, raison pour laquelle l'objet ne compte pas d'office, exclusion par un officier. */
    gameName: string; skip: string | null; excluded: boolean;
    /** Suivi du butin : objet gardé par le maître du butin, gagnant prévu, donneur, receveur changé par un officier. */
    held: "wait" | "hand" | "kept" | null; want: string | null; from: string | null; reassigned: { by: string; previous: string } | null;
    /** Noté à la main (`merged` : aussi dans le bilan de l'addon, compté une fois), joueur de passage, même objet noté par l'addon chez un autre. */
    manual: { id: string; by: string; how: LootHow; merged: boolean } | null; outsider: boolean; also: string | null }[];
  /** Persos du groupe, pour « Changer le receveur » (`inRaid` : au raid). */
  guildCharacters: { id: string; name: string; cls: string; inRaid: boolean }[];
}

type LootRow = RaidLogView["loot"][number];
/** Raisons de ne pas compter (données en français) : les trois états du maître du butin sont traduits. */
export const skipLabel = (reason: string) => reason === "en attente" ? t("en attente") : reason === "à remettre" ? t("à remettre") : reason === "gardé" ? t("gardé") : reason;
/** « jet MS 87 », « conseil · BiS » : la méthode d'attribution d'une ligne, telle que la puce la montre. */
const methodText = (l: LootRow) => l.method ? `${l.method === "roll" && /^(MS|OS)\b/.test(l.detail) ? t("jet") : lootMethodLabel(l.method)}${l.response ? ` · ${lootResponseLabel(l.response)}` : ""}${l.detail ? ` · ${l.detail}` : ""}` : "";
/** Pour l'attribution prévue : « jet MS 87 » (sans point entre « jet » et le détail). */
const wantText = (l: LootRow) => l.method === "roll" && /^(MS|OS)\b/.test(l.detail) ? `${t("jet")} ${l.detail}` : methodText(l);

const hm = (unix: number | null) => (unix ? new Date(unix * 1000).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "—");
const TONE: Record<AttendanceStatus, string> = { present: "ok", late: "warn", left: "warn", bench: "", absent: "bad" };

export const AttendanceChip = ({ s }: { s: AttendanceStatus }) => <span className={`rl-chip ${TONE[s]}`}>{attendanceLabel(s)}</span>;

/** Bilan d'un raid « 2 × 10 » : un par compo, avec la correction quand le site s'est trompé de compo. */
export function RaidLogTabs({ logs, groupId, raidId, officer, past }: { logs: (RaidLogView | null)[]; groupId: string; raidId: string; officer: boolean; past: boolean }) {
  const qc = useQueryClient();
  // D'abord une compo qui a quelque chose ; le choix du joueur tient ensuite
  const [pick, setPick] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const comp = pick ?? (Math.max(0, logs.findIndex(l => l)) + 1);
  const log = logs[comp - 1] ?? null;
  const swap = async () => {
    setError(null);
    try { await post(`/groups/${groupId}/raids/${raidId}/swap-logs`); setPick(3 - comp); await qc.invalidateQueries({ queryKey: ["raid", raidId] }); }
    catch (e) { setError(e instanceof ApiError ? e.message : t("Changement impossible.")); }
  };
  return (
    <div className="stack">
      <div className="row" style={{ alignItems: "center" }}>
        <div className="seg" role="group" aria-label={t("Compo")}>{logs.map((l, i) => <button key={i} type="button" className={comp === i + 1 ? "on" : ""} aria-pressed={comp === i + 1} onClick={() => setPick(i + 1)}>{t("Compo {n}", { n: i + 1 })}{!l && ` · ${t("sans bilan")}`}</button>)}</div>
        {officer && log?.addon && <span className="hint">{t("Reconnue d'après les joueurs présents.")} <button type="button" className="link" onClick={() => void swap()}>{logs.every(l => l?.addon) ? t("Échanger les deux bilans") : t("C'est le bilan de la compo {n}", { n: 3 - comp })}</button></span>}
      </div>
      {error && <div className="alert error" role="alert">{error}</div>}
      <RaidLogPanel key={comp} log={log} comp={comp} groupId={groupId} raidId={raidId} officer={officer} past={past} />
    </div>
  );
}

export function RaidLogPanel({ log, comp = 1, groupId, raidId, officer, past }: { log: RaidLogView | null | undefined; comp?: number; groupId: string; raidId: string; officer: boolean; past: boolean }) {
  const qc = useQueryClient();
  const gt = useGameText();
  const clsColor = (cls: string) => gt.color(cls);
  const itemHref = (id: number) => itemLinks(id).wowhead;
  const [error, setError] = useState<string | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["raid", raidId] }), qc.invalidateQueries({ queryKey: ["attendance", groupId] }), qc.invalidateQueries({ queryKey: ["player-sheet", groupId] }), qc.invalidateQueries({ queryKey: ["manual-log", raidId] })]);
  const toggle = async (l: RaidLogView["loot"][number]) => {
    setError(null);
    try {
      await put(`/groups/${groupId}/raids/${raidId}/loot-exclusions`, { itemId: l.itemId, name: l.gameName, at: l.at, excluded: !l.excluded });
      await refresh();
    } catch (e) { setError(e instanceof ApiError ? e.message : t("Changement impossible.")); }
  };
  const [receiverOf, setReceiverOf] = useState<LootRow | null>(null);
  const undo = async (l: LootRow) => {
    setError(null);
    try {
      await put(`/groups/${groupId}/raids/${raidId}/loot-receiver`, { itemId: l.itemId, name: l.gameName, at: l.at, characterId: null });
      await refresh();
    } catch (e) { setError(e instanceof ApiError ? e.message : t("Changement impossible.")); }
  };
  // Bilan rempli à la main : fenêtres d'ajout, de liste collée et de présence (officiers, raid commencé)
  const [open, setOpen] = useState<"add" | "paste" | "presence" | null>(null);
  const [edit, setEdit] = useState<ManualEntry | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const manual = officer && past;
  const remove = async (id: string) => {
    if (asked !== id) { setAsked(id); return; } // second clic : confirmé
    setError(null); setAsked(null);
    try { await del(`/groups/${groupId}/raids/${raidId}/manual-loot/${id}`); await refresh(); }
    catch (e) { setError(e instanceof ApiError ? e.message : t("Changement impossible.")); }
  };
  const saved = () => void refresh();
  // Même clé dans les deux mises en page : une fenêtre ouverte garde sa saisie quand le bilan apparaît
  const dialogs = <Fragment key="dialogs">
    {open === "add" && <LootDialog comp={comp} groupId={groupId} raidId={raidId} onSaved={saved} onPaste={() => setOpen("paste")} onClose={() => setOpen(null)} />}
    {open === "paste" && <PasteLootDialog comp={comp} groupId={groupId} raidId={raidId} onSaved={saved} onClose={() => setOpen(null)} />}
    {open === "presence" && <PresenceDialog comp={comp} groupId={groupId} raidId={raidId} onSaved={saved} onClose={() => setOpen(null)} />}
    {edit && <LootDialog key={edit.id} comp={comp} groupId={groupId} raidId={raidId} edit={edit} onSaved={saved} onClose={() => setEdit(null)} />}
  </Fragment>;
  if (!log && manual) {
    return (
      <section className="panel pad stack" aria-labelledby="rl-title">
        <h3 id="rl-title" style={{ margin: 0 }}>{t("Bilan du raid")}</h3>
        <p className="hint" style={{ margin: 0 }}>{t("Pas encore de bilan de l'addon. Tu peux le remplir à la main : qui était là, et qui a reçu quoi. Si un bilan de l'addon arrive plus tard, il remplace la présence, et tes objets restent.")}</p>
        <div className="row" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn primary" onClick={() => setOpen("presence")}>{t("Noter la présence")}</button>
          <button type="button" className="btn" onClick={() => setOpen("add")}>{t("Ajouter un objet")}</button>
          <button type="button" className="btn" onClick={() => setOpen("paste")}>{t("Coller une liste")}</button>
        </div>
        {dialogs}
      </section>
    );
  }
  if (!log) {
    return (
      <section className="panel pad stack" aria-labelledby="rl-title">
        <h3 id="rl-title" style={{ margin: 0 }}>{t("Bilan du raid")}</h3>
        <p className="hint" style={{ margin: 0 }}>
          {t("Pas encore de bilan. Pendant le raid, l'addon relève tout seul la présence et le butin (données du site chargées en jeu avant). Après le raid, un officier fait sa synchro : ta touche, Ctrl+C, puis Ctrl+V sur le site.")}</p>
      </section>
    );
  }
  const came = log.attendance.filter(a => a.status !== "absent" && a.status !== "bench").length;
  const when = new Date(log.updatedAt).toLocaleString(dateLocale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return (
    <section className="panel pad stack" aria-labelledby="rl-title">
      <div className="row between">
        <h3 id="rl-title" style={{ margin: 0 }}>{t("Bilan du raid")}</h3>
        {!log.addon ? <span className="hint">{t("Rempli à la main par {names} · le {when}", { names: [...new Set([...(log.presence ? [log.presence.by] : []), ...log.loot.flatMap(l => (l.manual ? [l.manual.by] : []))])].join(", "), when })}</span>
          : <span className="hint">{t("Relevé par l'addon de {name}", { name: log.recorder || "?" })} · {hm(Math.floor(new Date(log.startedAt).getTime() / 1000))} → {hm(Math.floor(new Date(log.endedAt).getTime() / 1000))} · {t("enregistré le {when}", { when })}</span>}
      </div>
      {manual && <div className="row" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn sm" onClick={() => setOpen("add")}>{t("Ajouter un objet")}</button>
        <button type="button" className="btn sm" onClick={() => setOpen("paste")}>{t("Coller une liste")}</button>
        {!log.addon && <button type="button" className="btn sm" onClick={() => setOpen("presence")}>{log.presence ? t("Modifier la présence") : t("Noter la présence")}</button>}
      </div>}
      <div className="rl-grid">
        <div className="stack" style={{ gap: 8 }}>
          <h4 className="rl-h">{t("Butin")} <span className="muted small">{tn(log.loot.length, "{n} objet", "{n} objets")}</span></h4>
          {log.loot.length === 0 ? <p className="muted small" style={{ margin: 0 }}>{t("Aucun objet noté.")}</p> : (
            <div className="tscroll"><table className="data rl-table">
              <thead><tr><th>{t("Objet")}</th><th>{t("À")}</th><th /></tr></thead>
              <tbody>
                {log.loot.map((l, i) => (
                  <tr key={l.manual?.id ?? `${l.itemId}-${l.at}-${i}`}>
                    <td><ExternalLink className={`q${l.quality}`} href={itemHref(l.itemId)}>{l.itemName}</ExternalLink>
                      {l.boss && <div className="muted small">{l.boss}</div>}</td>
                    <td style={{ color: clsColor(l.cls) }}>{l.name}</td>
                    <td className="r"><div className="rl-tags">
                      {l.method && l.held !== "hand" && <span className="rl-chip" title={l.detail || undefined}>{methodText(l)}</span>}
                      {l.held === "hand" && <span className="rl-chip warn">{l.want ? t("à remettre à {name}", { name: l.want }) : t("à remettre")}{l.method ? ` · ${wantText(l)}` : ""}</span>}
                      {l.held === "wait" && <span className="rl-chip warn">{t("en attente · chez {name}", { name: l.name })}</span>}
                      {l.held === "kept" && <span className="rl-chip muted">{t("gardé par le maître du butin")}</span>}
                      {l.from && !l.held && <span className="rl-chip gold">{t("remis par {name}", { name: l.from })}</span>}
                      {l.reassigned && <span className="rl-chip gold">{t("changé par {by} · avant : {previous}", { by: l.reassigned.by, previous: gameName(l.reassigned.previous) })}</span>}
                      {l.manual && <span className="rl-chip gold" title={l.manual.merged ? t("Aussi dans le bilan de l'addon : compté une seule fois") : undefined}>{t("ajouté par {name}", { name: l.manual.by })}</span>}
                      {l.also && <span className="rl-chip warn" title={t("L'addon a noté cet objet chez quelqu'un d'autre : garde les deux s'il est tombé deux fois, sinon corrige l'autre ligne.")}>{t("aussi noté pour {name}", { name: gameName(l.also) })}</span>}
                      {l.outsider && <span className="rl-chip muted">{t("joueur de passage · ne compte pas")}</span>}
                      {l.bis && <span className="rl-chip ok" title={t("Objectif BiS de la fiche, coché « obtenu »")}>{t("BiS ✓")}</span>}
                      {l.skip ? <span className="rl-chip muted" title={t("Ne compte pas dans les objets reçus (spé principale seulement)")}>{t("ne compte pas · {reason}", { reason: skipLabel(l.skip) })}</span>
                        : l.excluded && <span className="rl-chip bad" title={t("Sorti du compte des objets reçus par un officier")}>{t("ne compte pas")}</span>}
                      {officer && l.manual && <>
                        <button type="button" className="btn ghost xs rl-excl" onClick={() => setEdit({ id: l.manual!.id, itemId: l.itemId, itemName: l.itemName, quality: l.quality, boss: l.boss, how: l.manual!.how, characterId: l.characterId, name: l.name })}>{t("Modifier")}</button>
                        <button type="button" className={`btn ghost xs rl-excl${asked === l.manual.id ? " danger" : ""}`} onClick={() => void remove(l.manual!.id)} onBlur={() => setAsked(null)}>{asked === l.manual.id ? t("Confirmer ?") : t("Supprimer")}</button>
                      </>}
                      {officer && !l.manual && (l.reassigned
                        ? <button type="button" className="btn ghost xs rl-excl" onClick={() => void undo(l)}>{t("Annuler le changement")}</button>
                        : <button type="button" className="btn ghost xs rl-excl" onClick={() => setReceiverOf(l)}>{t("Changer le receveur")}</button>)}
                      {officer && !l.skip && (!l.manual || l.manual.merged) && <button type="button" className="btn ghost xs rl-excl" onClick={() => void toggle(l)}
                        title={l.excluded ? t("Remettre cet objet dans le compte des objets reçus") : t("Sortir cet objet du compte des objets reçus (donné par erreur, désenchanté…)")}>{l.excluded ? t("Compter") : t("Ne pas compter")}</button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <h4 className="rl-h">{t("Présence")} {log.hasPresence && <span className="muted small">{tn(came, "{n} venu", "{n} venus")}</span>}</h4>
          {!log.hasPresence ? <p className="muted small" style={{ margin: 0 }}>{t("Pas de présence notée : ce raid n'entre pas dans les colonnes de Présence & butin.")}</p> : <div className="tscroll"><table className="data rl-table">
            <thead><tr><th>{t("Perso")}</th>{log.addon && <th>{t("Dans le raid")}</th>}<th className="r">{t("Statut")}</th></tr></thead>
            <tbody>
              {log.attendance.map(a => (
                <tr key={`${a.name}-${a.characterId}`}>
                  <td style={{ color: clsColor(a.cls) }}>{a.name}{!a.characterId && <span className="muted small" title={t("Aucune fiche de ce nom dans la guilde")}> {t("· sans fiche")}</span>}</td>
                  {log.addon && <td className="muted">{a.first ? `${hm(a.first)} → ${hm(a.last)}` : "—"}</td>}
                  <td className="r"><AttendanceChip s={a.status} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>}
        </div>
      </div>
      {dialogs}
      {error && <div className="alert error" role="alert">{error}</div>}
      {receiverOf && <ReceiverDialog groupId={groupId} raidId={raidId} loot={receiverOf} characters={log.guildCharacters} onDone={() => { setReceiverOf(null); void refresh(); }} onClose={() => setReceiverOf(null)} />}
        {log.addon && <p className="hint" style={{ margin: 0 }}>{t("En retard : arrivé plus de 10 min après l'heure prévue. Parti tôt : absent du dernier quart de la soirée. Un nouveau collage du bilan remplace celui-ci (les objets sortis du compte le restent).")}</p>}
        <p className="hint" style={{ margin: 0 }}>{t("Objets reçus (onglet Présence & butin, conseil en jeu) : comptent la soft reserve, les jets MS, le conseil BiS et Upgrade, et les objets notés sans méthode. Pas les jets OS, le jet libre, Off-Spec ni Transmo.")}</p>
    </section>
  );
}

/**
 * « Changer le receveur » (officiers) : l'objet compte pour le perso choisi, partout (bilan, objets reçus, Présence & butin,
 * fiche du joueur, conseil en jeu). Le gagnant prévu par le maître du butin d'abord, puis les persos du raid, puis la recherche
 * dans tous les persos du groupe. PUT …/loot-receiver { itemId, at, name, characterId }.
 */
function ReceiverDialog({ groupId, raidId, loot: l, characters, onDone, onClose }: {
  groupId: string; raidId: string; loot: LootRow; characters: RaidLogView["guildCharacters"]; onDone: () => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const held = !!l.held;
  const planned = l.held === "hand" && l.want ? gameName(l.want).toLocaleLowerCase() : "";
  const needle = q.trim().toLocaleLowerCase();
  // Pas le receveur d'aujourd'hui, sauf sur un objet gardé : le maître du butin qui le garde peut l'avoir gardé comme vrai
  // butin (compté pour lui avec « maître du butin ») ; sans recherche, les persos du raid (et le gagnant prévu) seulement
  const list = useMemo(() => characters
    .map(c => ({ ...c, planned: !!planned && gameName(c.name).toLocaleLowerCase() === planned }))
    .filter(c => (held || c.id !== l.characterId) && (needle ? c.name.toLocaleLowerCase().includes(needle) : c.inRaid || c.planned))
    .sort((a, b) => Number(b.planned) - Number(a.planned) || Number(b.inRaid) - Number(a.inRaid) || a.name.localeCompare(b.name)), [characters, held, l.characterId, needle, planned]);
  const sub = (c: (typeof list)[number]) => c.planned
    ? `${t("prévu par le maître du butin")}${methodText(l) ? ` · ${t("prend l'attribution : {text}", { text: wantText(l) })}` : ""}`
    : [c.inRaid ? t("présent au raid") : t("pas au raid"), held ? t("compte avec « maître du butin », sans catégorie") : ""].filter(Boolean).join(" · ");
  const change = async () => {
    if (!pick) return;
    setBusy(true); setErr(null);
    try { await put(`/groups/${groupId}/raids/${raidId}/loot-receiver`, { itemId: l.itemId, name: l.gameName, at: l.at, characterId: pick }); onDone(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : t("Changement impossible.")); setBusy(false); }
  };
  const noted = l.held === "hand" && l.want ? t("Noté pour {name}, à remettre à {want} ({text}).", { name: l.name, want: l.want, text: wantText(l) })
    : l.held === "wait" ? t("Noté pour {name}, en attente d'un gagnant.", { name: l.name })
    : l.held === "kept" ? t("Noté pour {name}, gardé par le maître du butin.", { name: l.name })
    : t("Noté pour {name}.", { name: l.name });
  return (
    <Modal label="rc-t" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); void change(); }}>
        <DialogHead id="rc-t" title={t("Changer le receveur")} onClose={onClose}
          sub={<span style={{ display: "block" }}><span className={`q${l.quality}`}>{l.itemName}</span>{l.boss ? ` · ${l.boss}` : ""}<br />{noted} {t("Échange que l'addon n'a pas vu.")}</span>} />
        <div className="stack" style={{ gap: 6 }}>
          <label className="lbl" htmlFor="rc-q">{t("Perso de la guilde")}</label>
          <input id="rc-q" type="search" placeholder={t("Chercher un perso…")} value={q} onChange={e => setQ(e.target.value)} />
          <ul className="gd-list" aria-label={t("Persos de la guilde")}>
            {list.map(c => (
              <li key={c.id}><label className="gd-opt" style={{ gridTemplateColumns: "18px minmax(0, 1fr)" }}>
                <input type="radio" name="rc-char" value={c.id} checked={pick === c.id} onChange={() => setPick(c.id)} />
                <span className="t"><span className="nm"><CharName name={c.name} cls={c.cls} /></span><small>{sub(c)}</small></span>
              </label></li>
            ))}
            {!list.length && <li className="muted small">{t("Aucun perso ne correspond.")}</li>}
          </ul>
        </div>
        <p className="ld-note">{t("Ce changement l'emporte sur les prochains envois du bilan. Il compte partout : bilan, objets reçus, Présence & butin, fiche du joueur, conseil en jeu ; la case BiS du receveur est cochée.")}</p>
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t("Annuler")}</button>
          <button type="submit" className="btn primary" disabled={!pick || busy}>{t("Changer")}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Présence et butin du groupe (onglet) ---------- */

interface AttendanceResponse {
  raids: { id: string; name: string; scheduledAt: string }[];
  characters: { id: string; name: string; cls: string; owner: string; cells: (AttendanceStatus | null)[]; attended: number; loot: number; counted: number;
    /** Détail du compte : BiS, Upgrade, jets MS. */
    detail: LootCategoryCounts;
    lastItem: { id: number; name: string; quality: number; raidName: string } | null }[];
  /** Lot I : période et façon de compter les objets reçus (réglages du groupe). */
  count: { short: string; label: string; by: "player" | "character" };
}
const CELL_FR: Record<AttendanceStatus, string> = { present: "✓", late: "R", left: "P", bench: "B", absent: "✗" };
/** Anglais : L(ate), E(arly), B(ench). */
const CELL_EN: Record<AttendanceStatus, string> = { present: "✓", late: "L", left: "E", bench: "B", absent: "✗" };

export function AttendanceTab({ groupId }: { groupId: string }) {
  const gt = useGameText();
  const clsColor = (cls: string) => gt.color(cls);
  const { data, isLoading } = useQuery({ queryKey: ["attendance", groupId], queryFn: () => get<AttendanceResponse>(`/groups/${groupId}/attendance`) });
  if (isLoading || !data) return <p className="muted">{t("Chargement…")}</p>;
  if (!data.raids.length) {
    return (
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>{t("Aucun raid relevé pour l'instant.")}</p>
        <p className="hint" style={{ margin: 0 }}>{t("Pendant un raid prévu ici, l'addon relève tout seul qui est présent et le butin. Après le raid, un officier fait sa synchro (ta touche, Ctrl+C, puis Ctrl+V sur le site) : le bilan apparaît sur la page du raid et ici.")}</p>
      </div>
    );
  }
  const n = data.raids.length;
  const CELL = getLang() === "en" ? CELL_EN : CELL_FR;
  return (
    <div className="stack">
      <details className="rl-legend"><summary>{n > 1 ? t("Les {n} derniers raids relevés", { n }) : t("Le dernier raid relevé")} · {t("légende")}</summary>
        <p className="hint" style={{ margin: "6px 0 0" }}>{t("✓ présent · R en retard · P parti tôt · B banc · ✗ inscrit, absent · vide : ni inscrit ni vu.")}</p></details>
      <div className="tscroll"><table className="data rl-att">
        <thead><tr>
          <th>{t("Perso")}</th><th>{t("Présence")}</th>
          {data.raids.map(r => <th key={r.id} className="c" title={`${r.name} · ${new Date(r.scheduledAt).toLocaleDateString(dateLocale())}`}><Link to={`/groups/${groupId}/raids/${r.id}`}>{new Date(r.scheduledAt).toLocaleDateString(dateLocale(), { day: "2-digit", month: "2-digit" })}</Link></th>)}
          <th className="r" title={data.count.by === "player" ? t("Objets de spé principale reçus {period}, main et alts ensemble (réglage : Administration → Butin)", { period: data.count.label }) : t("Objets de spé principale reçus {period}, par perso (réglage : Administration → Butin)", { period: data.count.label })}>{t("Objets")} · {data.count.short}</th>
          <th>{t("Dernier objet")}</th>
        </tr></thead>
        <tbody>
          {data.characters.map(c => {
            const pct = Math.round((c.attended / n) * 100);
            return (
              <tr key={c.id}>
                <td><span style={{ color: clsColor(c.cls), fontWeight: 600 }}>{c.name}</span> <span className="muted small">{c.owner}</span></td>
                <td className="nowrap"><span className="rl-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} className={pct < 50 ? "low" : ""} /></span><span className="num small">{c.attended}/{n}</span></td>
                {c.cells.map((s, i) => <td key={i} className={`c rl-cell ${s ?? ""}`} title={s ? attendanceLabel(s) : t("Ni inscrit ni vu")}>{s ? CELL[s] : ""}</td>)}
                <td className="r" title={tn(c.loot, "{n} objet relevé au total", "{n} objets relevés au total")}><span className="num">{c.counted}</span><LootDetail detail={c.detail} /></td>
                <td>{c.lastItem ? <ExternalLink className={`q${c.lastItem.quality}`} href={itemLinks(c.lastItem.id).wowhead} title={c.lastItem.raidName}>{c.lastItem.name}</ExternalLink> : <span className="muted">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}
