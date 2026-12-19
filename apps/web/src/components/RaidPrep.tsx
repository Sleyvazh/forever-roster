import { classColor, bossKey, matchJournalBoss, CLASSES, concerns, CONSUMABLE_TARGETS, PREP_LIMITS, sheetHasContent, type BossSheet, type ClassName, type ConsumableLine, type ConsumableTarget, type RaidPrep, type Role } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, get, put } from "../api";
import { syncAge } from "../addonImport";
import { dateLocale, ordinal, t, tn, tx } from "../i18n";
import { consumableTargetLabel } from "../i18n/game";
import { BossPlan } from "./BossPlan";
import { BossTactic } from "./BossTactic";

/**
 * Onglet « Préparation » de la page du raid (lot G) : consommables demandés et qui est prêt, puis fiches de boss
 * (attributions). Repris du dernier raid du même nom ; l'addon les reçoit avec la synchro. Classes CSS « pr- ».
 * Aussi : choix du conseil du butin (onglet Butin, raid en loot council).
 */

interface RosterRow {
  signupId: string; characterId: string | null; name: string; cls: string; spec: string; role: Role | null; status: string;
  counts: Record<string, number> | null; source: "call" | "noaddon" | "sync" | "nocount" | "never" | "noconsent"; at: string | null;
}
export interface PrepData {
  /** tracking : suivi des consommables activé par la guilde (Administration › Addon) ; coupé, rien n'est compté (noconsent). */
  prep: RaidPrep; canEdit: boolean; tracking: boolean;
  known: BossSheet[]; instances: { key: string; name: string }[];
  items: Record<string, { id: number; name: string; quality: number }>;
  characters: { id: string; name: string; cls: string }[]; roster: RosterRow[];
  call: { at: string; by: string } | null;
  council: string[] | null; members: { userId: string; name: string; officer: boolean }[];
}

const clsColor = (cls: string) => classColor(cls);
const hm = () => new Intl.DateTimeFormat(dateLocale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const day = () => new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "numeric", month: "short" });

export const usePrep = (groupId: string, raidId: string) =>
  useQuery({ queryKey: ["prep", raidId], queryFn: () => get<PrepData>(`/groups/${groupId}/raids/${raidId}/prep`) });

/** Ce qui part au serveur (les noms des objets sont recopiés côté serveur). */
const body = (p: RaidPrep) => ({
  instance: p.instance,
  consumables: p.consumables.map(c => ({ itemId: c.itemId, n: c.n, for: c.for })),
  // Notes de strat (1.9.0) : rappel envoyé avec la fiche (les lignes gardent leur case « dans l'ordre »)
  bosses: p.bosses.map(b => ({ name: b.name, encounterId: b.encounterId, npcIds: b.npcIds, rows: b.rows, strat: b.strat ?? [] })),
});

export function RaidPrepPanel({ groupId, raidId }: { groupId: string; raidId: string }) {
  const qc = useQueryClient();
  const q = usePrep(groupId, raidId);
  const [error, setError] = useState<string | null>(null);
  // Enregistrements l'un après l'autre (chacun envoie toute la Préparation : un envoi en retard écraserait les suivants),
  // et la version du serveur relue seulement après le dernier (une relecture plus tôt effacerait un ajout en route)
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const save = async (next: RaidPrep) => {
    setError(null);
    // Affichage immédiat ; une relecture en cours ne doit pas le remplacer
    await qc.cancelQueries({ queryKey: ["prep", raidId] });
    qc.setQueryData<PrepData>(["prep", raidId], d => (d ? { ...d, prep: next } : d));
    pending.current++;
    const run = queue.current.then(async () => {
      try { await put(`/groups/${groupId}/raids/${raidId}/prep`, body(next)); }
      catch (e) { setError(e instanceof ApiError ? e.message : t("Enregistrement impossible.")); }
    });
    queue.current = run;
    await run;
    if (--pending.current === 0) await qc.invalidateQueries({ queryKey: ["prep", raidId] });
  };
  if (!q.data) return null;
  const d = q.data;
  return (
    <div className="stack pr">
      {error && <div className="alert error" role="alert">{error}</div>}
      <Consumables d={d} save={save} />
      <Bosses d={d} groupId={groupId} raidId={raidId} save={save} />
    </div>
  );
}

/* ---------- Consommables ---------- */

function Consumables({ d, save }: { d: PrepData; save: (p: RaidPrep) => Promise<void> }) {
  const list = d.prep.consumables;
  const set = (consumables: ConsumableLine[]) => void save({ ...d.prep, consumables });
  const [adding, setAdding] = useState(false);
  return (
    <section className="stack" aria-labelledby="pr-cons">
      <div className="row between"><h3 id="pr-cons" style={{ margin: 0 }}>{t("Consommables")}</h3>
        {d.canEdit && !adding && <button type="button" className="btn sm" onClick={() => setAdding(true)}>{t("+ Consommable")}</button>}</div>
      {adding && <ItemSearch onPick={it => { setAdding(false); if (!list.some(c => c.itemId === it.id)) set([...list, { itemId: it.id, name: it.name, n: 1, for: "all" }]); }} onCancel={() => setAdding(false)} />}
      {list.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>{d.canEdit ? t("Aucun consommable demandé. Ajoute flacons, potions ou nourriture : l'addon les compte dans les sacs de chacun.") : t("Aucun consommable demandé pour ce raid.")}</p>
      ) : d.canEdit ? (
        <div className="pr-cons">
          {list.map((c, i) => (
            <div key={`${c.itemId}:${c.n}`} className="pr-crow">
              <span className={`q${d.items[c.itemId]?.quality ?? 1} pr-item`}>[{d.items[c.itemId]?.name ?? c.name}]</span>
              <input type="number" min={1} max={200} aria-label={t("Quantité : {name}", { name: c.name })} defaultValue={c.n} className="num"
                onBlur={e => { const n = Math.min(200, Math.max(1, Number(e.target.value) || 1)); if (n !== c.n) set(list.map((x, j) => (j === i ? { ...x, n } : x))); }} />
              <select aria-label={t("Pour qui : {name}", { name: c.name })} value={c.for} onChange={e => set(list.map((x, j) => (j === i ? { ...x, for: e.target.value as ConsumableTarget } : x)))}>
                {CONSUMABLE_TARGETS.map(tg => <option key={tg} value={tg}>{consumableTargetLabel(tg)}</option>)}
              </select>
              <button type="button" className="pr-x" aria-label={t("Retirer {name}", { name: c.name })} onClick={() => set(list.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      ) : (
        <ul className="pr-clist">{list.map(c => <li key={c.itemId}><b className={`q${d.items[c.itemId]?.quality ?? 1}`}>[{d.items[c.itemId]?.name ?? c.name}]</b> ×{c.n} <span className="muted">· {consumableTargetLabel(c.for)}</span></li>)}</ul>
      )}
      {list.length > 0 && (d.tracking ? <Readiness d={d} />
        : <p className="pr-off">{t("Suivi des consommables coupé par la guilde (Administration › Addon) : l'addon ne compte rien et il n'y a pas d'appel en raid. Chacun voit la liste pour savoir quoi apporter.")}</p>)}
    </section>
  );
}

function ItemSearch({ onPick, onCancel }: { onPick: (it: { id: number; name: string }) => void; onCancel: () => void }) {
  const [q, setQ] = useState(""), [debounced, setDebounced] = useState("");
  useEffect(() => { const timer = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(timer); }, [q]);
  const hits = useQuery({ queryKey: ["consumable-search", debounced], enabled: debounced.length >= 2,
    queryFn: () => get<{ items: { id: number; name: string; quality: number }[] }>(`/gamedata/items?kind=consumable&limit=12&q=${encodeURIComponent(debounced)}`) });
  return (
    <div className="pr-search">
      <div className="row"><input type="search" autoFocus aria-label={t("Chercher un consommable")} placeholder={t("Flask of the Titans, Major Healing Potion…")} value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
        <button type="button" className="btn ghost sm" onClick={onCancel}>{t("Annuler")}</button></div>
      {debounced.length >= 2 && hits.data && (hits.data.items.length
        ? <ul className="pr-hits">{hits.data.items.map(it => <li key={it.id}><button type="button" className={`q${it.quality}`} onClick={() => onPick(it)}>[{it.name}]</button></li>)}</ul>
        : <p className="hint" style={{ margin: 0 }}>{t("Aucun consommable trouvé.")}</p>)}
    </div>
  );
}

/**
 * Qui est prêt : une colonne par consommable demandé, la quantité de chacun (appel en raid, sinon synchro). Un inscrit qui
 * n'a pas accepté le suivi (refus ou pas encore de réponse, mêlés) : « ne partage pas ses consommables ».
 */
function Readiness({ d }: { d: PrepData }) {
  const list = d.prep.consumables;
  const rows = d.roster.filter(r => r.status !== "bench").map(r => {
    const need = list.map(c => concerns(c, { role: r.role, cls: r.cls, spec: r.spec }) ? c.n : 0);
    const has = list.map(c => (r.counts ? r.counts[c.itemId] ?? 0 : null));
    const ready = r.counts ? need.every((n, i) => !n || (has[i] ?? 0) >= n) : null;
    return { r, need, has, ready };
  });
  const ok = rows.filter(x => x.ready === true).length, missing = rows.filter(x => x.ready === false).length, unknown = rows.filter(x => x.ready === null).length;
  const source = (r: RosterRow) => {
    if (r.source === "call") return { text: r.at ? t("appel {time}", { time: hm().format(new Date(r.at)) }) : t("appel"), old: false };
    if (r.source === "noaddon") return { text: t("appel : pas de réponse"), old: true };
    if (r.source === "sync") { const a = syncAge(r.at); return { text: a.text, old: Date.now() - new Date(r.at!).getTime() > 24 * 3600e3 }; }
    if (r.source === "nocount") return { text: t("addon trop ancien ou synchro avant la liste"), old: true };
    if (r.source === "noconsent") return { text: "—", old: false };
    return { text: t("jamais synchronisé"), old: true };
  };
  return (
    <div className="stack pr-ready" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <b>{t("Qui est prêt")}</b>
        <span className="tag ok">{t("Prêts {n}/{total}", { n: ok, total: rows.length })}</span>
        {missing > 0 && <span className="tag warn">{t("Incomplets {n}", { n: missing })}</span>}
        {unknown > 0 && <span className="tag bad">{t("Pas comptés {n}", { n: unknown })}</span>}
        <span className="muted small" style={{ marginLeft: "auto" }}>{d.call ? t("Dernier appel en raid : {day} {time} ({name})", { day: day().format(new Date(d.call.at)), time: hm().format(new Date(d.call.at)), name: d.call.by }) : t("Pas encore d'appel en raid : quantités de la dernière synchro.")}</span>
      </div>
      {rows.length === 0 ? <p className="hint" style={{ margin: 0 }}>{t("Personne d'inscrit pour l'instant.")}</p> : (
        <div className="tscroll"><table className="data pr-table">
          <thead><tr><th>{t("Joueur")}</th>{list.map(c => <th key={c.itemId} className="c" title={c.name}>{short(c.name)} ×{c.n}</th>)}<th>{t("Compté")}</th></tr></thead>
          <tbody>{rows.map(({ r, need, has }) => {
            const s = source(r);
            return (
              <tr key={r.signupId}>
                <td><span style={{ color: clsColor(r.cls), fontWeight: 600 }}>{r.name}</span>{r.status === "tentative" && <span className="muted small"> {t("· peut-être")}</span>}</td>
                {r.counts ? list.map((c, i) => <td key={c.itemId} className={`c num ${!need[i] ? "pr-na" : (has[i] ?? 0) >= need[i]! ? "pr-ok" : has[i] ? "pr-low" : "pr-no"}`}>{need[i] ? has[i] : "—"}</td>)
                  : <td colSpan={list.length} className="muted small">{r.source === "noconsent" ? t("ne partage pas ses consommables") : r.source === "noaddon" ? t("pas d'addon (pas de réponse à l'appel)") : t("pas encore compté")}</td>}
                <td className={`small ${s.old ? "warnmsg" : "muted"}`}>{s.text}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      <p className="hint" style={{ margin: 0 }}>{t("À la synchro, l'addon compte ces objets dans les sacs (et la banque si elle a été ouverte). En raid, le chef lance « Appel aux consommables » (onglet En raid de l'addon) : son résultat arrive avec sa synchro. On informe seulement.")}</p>
    </div>
  );
}
/** « Greater Fire Protection Potion » → « Greater Fire Protection… » pour l'en-tête du tableau. */
const short = (name: string) => (name.length > 18 ? `${name.slice(0, 17)}…` : name);

/* ---------- Fiches de boss ---------- */

function Bosses({ d, groupId, raidId, save }: { d: PrepData; groupId: string; raidId: string; save: (p: RaidPrep) => Promise<void> }) {
  // Boss de l'instance (dans l'ordre), remplacés par les fiches remplies, puis les boss ajoutés à la main
  const list = useMemo(() => {
    const stored = new Map(d.prep.bosses.map(b => [bossKey(b.name), b]));
    const known = d.known.map(k => stored.get(bossKey(k.name)) ?? k);
    const knownKeys = new Set(d.known.map(k => bossKey(k.name)));
    return [...known, ...d.prep.bosses.filter(b => !knownKeys.has(bossKey(b.name)))];
  }, [d]);
  const visible = d.canEdit ? list : list.filter(b => sheetHasContent(b));
  const [sel, setSel] = useState<string | null>(null);
  const cur = visible.find(b => bossKey(b.name) === sel) ?? visible.find(b => sheetHasContent(b)) ?? visible[0] ?? null;
  const [newBoss, setNewBoss] = useState("");
  const [view, setView] = useState<"fiche" | "tactique" | "plan">("fiche");
  // Boss d'un des trois raids du Journal : sa fiche a deux onglets de plus, « Tactique » et « Plan »
  const journalKey = cur && d.prep.instance ? matchJournalBoss(d.prep.instance, cur.name) : null;

  const setSheet = (sheet: BossSheet) => {
    // Remplace la fiche (ou l'ajoute), dans l'ordre de la liste ; le serveur écarte les fiches vides des boss connus
    const k = bossKey(sheet.name);
    const order = new Map(list.map((b, i) => [bossKey(b.name), i]));
    const bosses = [...d.prep.bosses.filter(b => bossKey(b.name) !== k), sheet]
      .sort((a, b) => (order.get(bossKey(a.name)) ?? 999) - (order.get(bossKey(b.name)) ?? 999));
    void save({ ...d.prep, bosses });
  };
  const roster = new Set(d.roster.flatMap(r => (r.characterId ? [r.characterId] : [])));

  return (
    <section className="stack" aria-labelledby="pr-boss">
      <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
        <h3 id="pr-boss" style={{ margin: 0 }}>{t("Fiches de boss")}</h3>
        {d.canEdit && (
          <label className="row small muted" style={{ gap: 6 }}>{t("Boss de")}
            <select aria-label={t("Instance")} value={d.prep.instance ?? ""} onChange={e => void save({ ...d.prep, instance: e.target.value || null })}>
              <option value="">{t("Autre raid (boss à ajouter)")}</option>
              {d.instances.map(i => <option key={i.key} value={i.key}>{i.name}</option>)}
            </select></label>
        )}
      </div>
      <p className="hint" style={{ margin: 0 }}>{t("Une fiche par boss : des lignes de tâches (des persos ou une consigne) et un rappel de strat. En jeu, le cadre « Strat » montre à chacun sa tâche et le rappel, même pendant le combat.")}</p>
      {visible.length === 0 ? <p className="hint" style={{ margin: 0 }}>{d.canEdit ? t("Choisis l'instance ou ajoute un boss.") : t("Aucune fiche pour ce raid.")}</p> : (
        <div className="pr-bosses">
          <div className="pr-blist" role="tablist" aria-label={t("Boss")}>
            {visible.map(b => (
              <button key={b.name} type="button" role="tab" aria-selected={cur?.name === b.name} className={`pr-b${sheetHasContent(b) ? "" : " empty"}`} onClick={() => setSel(bossKey(b.name))}>
                <span>{b.name}</span><small>{sheetSummary(b)}</small>
              </button>
            ))}
          </div>
          {cur && (
            <div className="stack" style={{ gap: 8 }}>
              {journalKey && (
                <div className="pr-views" role="tablist" aria-label={t("Fiche du boss")}>
                  <button type="button" role="tab" aria-selected={view === "fiche"} className={`btn sm${view === "fiche" ? "" : " ghost"}`} onClick={() => setView("fiche")}>{t("Fiche")}</button>
                  <button type="button" role="tab" aria-selected={view === "tactique"} className={`btn sm${view === "tactique" ? "" : " ghost"}`} onClick={() => setView("tactique")}>{t("Tactique")}</button>
                  <button type="button" role="tab" aria-selected={view === "plan"} className={`btn sm${view === "plan" ? "" : " ghost"}`} onClick={() => setView("plan")}>{t("Plan")}</button>
                </div>
              )}
              {journalKey && view === "tactique" ? <BossTactic key={journalKey} groupId={groupId} bossKey={journalKey} />
                : journalKey && view === "plan" ? <BossPlan key={journalKey} groupId={groupId} raidId={raidId} bossKey={journalKey} bossName={cur.name} /> : (
                <Sheet key={cur.name} sheet={cur} d={d} roster={roster} onChange={d.canEdit ? setSheet : null}
                  onDrop={d.canEdit && !d.known.some(k => bossKey(k.name) === bossKey(cur.name)) ? () => void save({ ...d.prep, bosses: d.prep.bosses.filter(b => bossKey(b.name) !== bossKey(cur.name)) }) : null} />
              )}
            </div>
          )}
        </div>
      )}
      {d.canEdit && (
        <form className="row pr-newboss" style={{ gap: 6 }} onSubmit={e => { e.preventDefault(); const n = newBoss.trim(); if (!n) return; setNewBoss(""); setSel(bossKey(n));
          if (!list.some(b => bossKey(b.name) === bossKey(n))) setSheet({ name: n, encounterId: null, npcIds: [], rows: [] }); }}>
          <input type="text" maxLength={60} aria-label={t("Nouveau boss")} placeholder={t("Boss d'un nouveau raid…")} value={newBoss} onChange={e => setNewBoss(e.target.value)} />
          <button type="submit" className="btn ghost sm" disabled={!newBoss.trim()}>{t("+ Boss")}</button>
        </form>
      )}
    </section>
  );
}

/** Résumé d'une fiche dans la liste des boss : « 2 lignes », « 2 lignes · strat », « strat » ou « vide ». */
function sheetSummary(b: BossSheet): string {
  const strat = (b.strat ?? []).some(x => x.trim());
  if (b.rows.length) return strat ? t("{lines} · strat", { lines: tn(b.rows.length, "{n} ligne", "{n} lignes") }) : tn(b.rows.length, "{n} ligne", "{n} lignes");
  return strat ? t("strat") : t("vide");
}
/** Tâche d'un perso sur une ligne, comme en jeu : « Kick : 2e (après Gorrak, puis Kaelis) », ou l'intitulé seul. */
function taskText(row: BossSheet["rows"][number], id: string, nameOf: (id: string) => string): string {
  const label = row.label || t("ta tâche");
  if (!row.ordered) return label;
  const i = row.characterIds.indexOf(id);
  const text = t("{label} : {place}", { label, place: ordinal(i + 1) });
  const before = i > 0 ? nameOf(row.characterIds[i - 1]!) : null, after = i < row.characterIds.length - 1 ? nameOf(row.characterIds[i + 1]!) : null;
  if (before && after) return t("{text} (après {before}, puis {after})", { text, before, after });
  if (before) return t("{text} (après {before})", { text, before });
  if (after) return t("{text} (puis {after})", { text, after });
  return text;
}

function Sheet({ sheet, d, roster, onChange, onDrop }: { sheet: BossSheet; d: PrepData; roster: Set<string>; onChange: ((s: BossSheet) => void) | null; onDrop: (() => void) | null }) {
  const charOf = new Map(d.characters.map(c => [c.id, c]));
  const nameOf = (id: string) => charOf.get(id)?.name ?? "?";
  const setRows = (rows: BossSheet["rows"]) => onChange?.({ ...sheet, rows });
  const setRow = (i: number, row: Partial<BossSheet["rows"][number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...row } : r)));
  const rows = sheet.rows;
  const strat = sheet.strat ?? [];
  const hasStrat = strat.some(x => x.trim());
  const first = rows.find(r => r.characterIds.length);
  const firstId = first?.characterIds[0];
  // Ordre d'une rotation : un perso avance (‹) ou recule (›) d'une place
  const move = (i: number, id: string, dir: -1 | 1) => {
    const ids = [...rows[i]!.characterIds];
    const k = ids.indexOf(id), to = k + dir;
    if (k < 0 || to < 0 || to >= ids.length) return;
    [ids[k], ids[to]] = [ids[to]!, ids[k]!];
    setRow(i, { characterIds: ids });
  };
  const setStrat = (i: number, value: string) => {
    const next = [0, 1, 2].map(j => (j === i ? value.trim() : (strat[j] ?? "")));
    while (next.length && !next[next.length - 1]) next.pop();
    onChange?.({ ...sheet, strat: next });
  };
  // Persos proposés : inscrits d'abord, puis le reste du groupe
  const options = [...d.characters].sort((a, b) => Number(roster.has(b.id)) - Number(roster.has(a.id)) || a.name.localeCompare(b.name));
  return (
    <div className="pr-sheet">
      <div className="pr-sh"><h4>{sheet.name}</h4>
        {onChange && <div className="row" style={{ gap: 6 }}>
          {sheetHasContent(sheet) && <button type="button" className="btn ghost sm" onClick={() => onChange({ ...sheet, rows: [], strat: [] })}>{t("Vider")}</button>}
          {onDrop && <button type="button" className="btn ghost sm" onClick={onDrop}>{t("Retirer ce boss")}</button>}
        </div>}
      </div>
      {!sheetHasContent(sheet) && !onChange && <p className="hint">{t("Fiche vide.")}</p>}
      {rows.map((row, i) => (
        <div key={`${i}:${row.label}:${row.text}:${row.characterIds.join()}:${row.ordered ? 1 : 0}`} className="pr-arow">
          {onChange ? <input type="text" maxLength={40} aria-label={t("Intitulé")} placeholder={t("Tank principal, Décurse…")} defaultValue={row.label}
            onBlur={e => { if (e.target.value.trim() !== row.label) setRow(i, { label: e.target.value.trim() }); }} />
            : <b className="pr-lab">{row.label || "—"}</b>}
          <div className="pr-who">
            {row.characterIds.map((id, k) => {
              const c = charOf.get(id);
              return (
                <span key={id} className="pr-pc" style={{ borderLeftColor: clsColor(c?.cls ?? "") }} title={roster.has(id) ? undefined : t("Pas inscrit à ce raid")}>
                  {row.ordered && <span className="pr-n">{k + 1}</span>}
                  {c?.name ?? "?"}{!roster.has(id) && <span className="warnmsg"> ⚠</span>}
                  {onChange && row.ordered && k > 0 && <button type="button" className="pr-mv" aria-label={t("Avancer {name}", { name: c?.name ?? "" })} onClick={() => move(i, id, -1)}>‹</button>}
                  {onChange && row.ordered && k < row.characterIds.length - 1 && <button type="button" className="pr-mv" aria-label={t("Reculer {name}", { name: c?.name ?? "" })} onClick={() => move(i, id, 1)}>›</button>}
                  {onChange && <button type="button" aria-label={t("Retirer {name}", { name: c?.name ?? "" })} onClick={() => setRow(i, { characterIds: row.characterIds.filter(x => x !== id) })}>✕</button>}
                </span>
              );
            })}
            {onChange && row.characterIds.length < 10 && (
              <select aria-label={t("Ajouter un perso : {label}", { label: row.label || t("ligne") })} value="" onChange={e => { const id = e.target.value; if (id) setRow(i, { characterIds: [...row.characterIds, id] }); }}>
                <option value="">{t("+ perso")}</option>
                {options.filter(c => !row.characterIds.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}{roster.has(c.id) ? "" : t(" (pas inscrit)")}</option>)}
              </select>
            )}
            {onChange && row.characterIds.length > 0 && (
              <label className="pr-ord"><input type="checkbox" checked={row.ordered === true} onChange={e => setRow(i, { ordered: e.target.checked })} />{t("Dans l'ordre (rotation)")}</label>
            )}
            {onChange ? <input type="text" maxLength={120} className="pr-text" aria-label={t("Consigne")} placeholder={t("ou une consigne")} defaultValue={row.text}
              onBlur={e => { if (e.target.value.trim() !== row.text) setRow(i, { text: e.target.value.trim() }); }} />
              : row.text && <span className="pr-pc txt">{row.text}</span>}
          </div>
          {onChange && <button type="button" className="pr-x" aria-label={t("Retirer la ligne")} onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>}
        </div>
      ))}
      {onChange && rows.length < 12 && <div><button type="button" className="btn sm" onClick={() => setRows([...rows, { label: "", characterIds: [], text: "" }])}>{t("+ Ligne")}</button></div>}
      {(onChange || hasStrat) && (
        <div className="pr-strat">
          <div className="pr-strat-h"><b>{t("Rappel de strat")}</b>{onChange && <small>{t("3 lignes de 100 caractères au plus · vu par tout le raid")}</small>}</div>
          {onChange ? [0, 1, 2].map(i => (
            <input key={`${i}:${strat[i] ?? ""}`} type="text" maxLength={PREP_LIMITS.stratText} aria-label={t("Rappel de strat, ligne {n}", { n: i + 1 })}
              placeholder={i === 0 ? t("Fils de la flamme à la submersion : tout le monde dessus") : t("Ligne facultative")} defaultValue={strat[i] ?? ""}
              onBlur={e => { if (e.target.value.trim() !== (strat[i] ?? "")) setStrat(i, e.target.value); }} />
          )) : strat.filter(x => x.trim()).map((x, i) => <p key={i} className="pr-strat-l">{x}</p>)}
        </div>
      )}
      {first && firstId && <p className="pr-prev">{tx(hasStrat
        ? "En jeu, {name} verra en ciblant {boss}, et pendant le combat : « {task} », puis le rappel de strat."
        : "En jeu, {name} verra en ciblant {boss}, et pendant le combat : « {task} », et le reste de la fiche en dessous.",
        { name: <b>{nameOf(firstId)}</b>, boss: sheet.name, task: taskText(first, firstId, nameOf) })}</p>}
    </div>
  );
}

/* ---------- Conseil du butin (onglet Butin) ---------- */

type CouncilData = Pick<PrepData, "council" | "members" | "canEdit">;

/** Conseil choisi pour le raid (null : les officiers du groupe). Seul, sans le reste de la préparation (Roster : lot R3b). */
export function CouncilPicker({ groupId, raidId }: { groupId: string; raidId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["council", raidId], queryFn: () => get<CouncilData>(`/groups/${groupId}/raids/${raidId}/council`) });
  const [error, setError] = useState<string | null>(null);
  if (!q.data) return null;
  const d = q.data;
  const chosen = new Set(d.council ?? d.members.filter(m => m.officer).map(m => m.userId));
  const save = (userIds: string[] | null) => void put(`/groups/${groupId}/raids/${raidId}/council`, { userIds })
    .then(() => Promise.all([qc.invalidateQueries({ queryKey: ["council", raidId] }), qc.invalidateQueries({ queryKey: ["prep", raidId] })]))
    .catch(e => setError(e instanceof ApiError ? e.message : t("Enregistrement impossible.")));
  if (!d.canEdit) {
    return <p style={{ margin: 0 }}>{tx("Conseil du butin : {names}", { names: <b>{d.members.filter(m => chosen.has(m.userId)).map(m => m.name).join(", ") || "—"}</b> })}</p>;
  }
  return (
    <section className="stack" aria-labelledby="pr-council" style={{ gap: 8 }}>
      <div className="row between"><h3 id="pr-council" style={{ margin: 0 }}>{t("Conseil du butin")}</h3>
        {d.council && <button type="button" className="btn ghost sm" onClick={() => save(null)}>{t("Revenir aux officiers")}</button>}</div>
      <p className="hint" style={{ margin: 0 }}>{d.council ? t("Choisi pour ce raid (repris au prochain raid du même nom).") : t("Par défaut : les officiers de la guilde.")} {t("En jeu, réponses et votes ne sont envoyés qu'à eux et au maître du butin.")}</p>
      <div className="pr-council">
        {d.members.map(m => (
          <label key={m.userId} className="pr-cm">
            <input type="checkbox" checked={chosen.has(m.userId)} onChange={() => { const next = new Set(chosen); if (next.has(m.userId)) next.delete(m.userId); else next.add(m.userId); save([...next]); }} />
            {m.name}{m.officer && <span className="muted small"> {t("· officier")}</span>}
          </label>
        ))}
      </div>
      {error && <div className="alert error" role="alert">{error}</div>}
    </section>
  );
}
