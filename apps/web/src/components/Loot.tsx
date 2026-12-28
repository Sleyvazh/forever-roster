import { classColor, CLASSES, itemLinks, lootCategoryText, LOOT_COUNT_DAYS, lootModesOf, type ClassName, type LootCategoryCounts, type LootCountBy, type LootCountMode, type LootMode, type LootSettings } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, del, get, post, put, type Character } from "../api";
import { useSite } from "../site";
import { DialogHead, Modal } from "./Dialog";
import { ExternalLink } from "./ExternalLink";
import { dateLocale, getLang, N, t, tn } from "../i18n";
import { lootCountText, lootModeHintText, lootModeName } from "../i18n/game";

/**
 * Butin des raids (lot C2) : choix du mode, soft reserve d'un raid, réglages du groupe. Classes CSS « lt- ».
 */

const clsColor = (cls: string) => classColor(cls);
const hm = () => new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/* ---------- Choix du mode (création du raid, raids récurrents, page du raid) ---------- */

export function LootModePicker({ mode, hidden, onChange, idPrefix = "lt" }: {
  mode: LootMode; hidden: boolean; onChange: (mode: LootMode, hidden: boolean) => void; idPrefix?: string;
}) {
  const game = useSite().game;
  // Trois choix en un sélecteur ; l'explication seulement pour le choix fait (lot E)
  return (
    <div className="lt-pick">
      <div className="seg" role="radiogroup" aria-label={t("Butin")} id={`${idPrefix}-mode`}>
        {lootModesOf(game).map(m => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => onChange(m, hidden)}>{lootModeName(m, game)}</button>
        ))}
      </div>
      <p className="hint lt-hint">{lootModeHintText(mode, game)}</p>
      {mode === "softres" && (
        <label className="lt-check"><input type="checkbox" checked={hidden} onChange={e => onChange(mode, e.target.checked)} />
          {t("Réservations cachées jusqu'à la fermeture")} <span className="muted small">{t("(sinon visibles de tous)")}</span></label>
      )}
    </div>
  );
}

export function LootModeTag({ mode }: { mode: LootMode }) {
  const game = useSite().game;
  return mode === "journal" ? null : <span className="tag gold">{lootModeName(mode, game, true)}</span>;
}

/** Détail des objets reçus, après le total : « 2 BiS · 3 Up · 1 MS » ; rien si tout est à 0. Classe « lc-det ». */
export function LootDetail({ detail }: { detail: LootCategoryCounts | undefined }) {
  const text = detail ? lootCategoryText(detail) : "";
  return text ? <span className="lc-det" title={t("Conseil BiS · conseil Upgrade · jets MS (le reste compte dans le total seulement)")}>{text}</span> : null;
}

/* ---------- Soft reserve d'un raid ---------- */

interface Reserver { characterId: string | null; /** Ligne de la liste Softres.it. */ entryId: string | null; note: string; name: string; cls: string; owner: string; isMain: boolean; mine: boolean; bonus: number }
interface SoftResView {
  settings: { count: number; srPlus: boolean; step: number; mainsFirst: boolean };
  closesAt: string | null; open: boolean; hidden: boolean; total: number;
  /** Liste collée depuis Softres.it : elle remplace les réservations du site. */
  softres: { at: string; by: string } | null; players: number;
  items: { item: { id: number; name: string; quality: number }; boss: string; reservers: Reserver[] }[];
}
interface Options { catalog: { id: number; name: string; quality: number; boss: string; seen: number }[]; search: { id: number; name: string; quality: number }[] }

export function SoftReservePanel({ groupId, raidId, myChars, officer }: { groupId: string; raidId: string; myChars: Character[]; officer: boolean }) {
  const qc = useQueryClient();
  const view = useQuery({ queryKey: ["softres", raidId], queryFn: () => get<SoftResView>(`/groups/${groupId}/raids/${raidId}/soft-reserves`) });
  const [charId, setCharId] = useState("");
  const [q, setQ] = useState(""), [debounced, setDebounced] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false), [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { const timer = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(timer); }, [q]);
  useEffect(() => { if (!charId && myChars[0]) setCharId(myChars[0].id); }, [myChars, charId]);
  const options = useQuery({
    queryKey: ["loot-options", raidId, debounced], enabled: adding,
    queryFn: () => get<Options>(`/groups/${groupId}/raids/${raidId}/loot-options${debounced ? `?q=${encodeURIComponent(debounced)}` : ""}`),
  });
  const v = view.data;
  if (!v) return null;

  const char = myChars.find(c => c.id === charId);
  const mineFor = (cid: string) => v.items.filter(i => i.reservers.some(r => r.characterId === cid)).length;
  const used = char ? mineFor(char.id) : 0;
  const full = used >= v.settings.count;
  const run = async (fn: () => Promise<SoftResView>) => {
    setError(null);
    try { qc.setQueryData(["softres", raidId], await fn()); }
    catch (e) { setError(e instanceof ApiError ? e.message : t("Action impossible.")); }
  };
  const reserve = (itemId: number) => char && run(() => put<SoftResView>(`/groups/${groupId}/raids/${raidId}/soft-reserves`, { characterId: char.id, itemId }));
  const remove = (characterId: string, itemId: number) => run(() => del<SoftResView>(`/groups/${groupId}/raids/${raidId}/soft-reserves?characterId=${characterId}&itemId=${itemId}`));
  const dropEntry = (entryId: string | null) => run(() => del<SoftResView>(`/groups/${groupId}/raids/${raidId}/softres${entryId ? `?entryId=${entryId}` : ""}`));
  const reserved = new Set(v.items.filter(i => i.reservers.some(r => r.characterId === char?.id)).map(i => i.item.id));
  const closes = v.closesAt ? hm().format(new Date(v.closesAt)) : null;

  const pickList = (list: { id: number; name: string; quality: number; boss?: string }[], title: string) => list.length > 0 && (
    <div className="lt-opts">
      <div className="lt-sub">{title}</div>
      <ul>
        {list.map(o => (
          <li key={`${title}-${o.id}-${o.boss ?? ""}`}>
            <ExternalLink className={`q${o.quality}`} href={itemLinks(o.id).wowhead}>[{o.name}]</ExternalLink>
            {o.boss && <span className="muted small"> · {o.boss}</span>}
            <button type="button" className="btn sm" style={{ marginLeft: "auto" }} disabled={!char || full || reserved.has(o.id) || !v.open}
              onClick={() => void reserve(o.id)}>{reserved.has(o.id) ? t("★ Réservé") : t("Réserver")}</button>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section className="panel pad stack" aria-labelledby="sr-title">
      <div className="row between">
        <h3 id="sr-title" style={{ margin: 0 }}>{t("Soft reserve")}</h3>
        <span className="hint">{!v.softres && tn(v.settings.count, "{n} réservation par perso", "{n} réservations par perso")}{v.settings.srPlus && (v.softres ? t("SR+ : +{step} par raid réservé sans l'avoir eu", { step: v.settings.step }) : t(" · SR+ : +{step} par raid réservé sans l'avoir eu", { step: v.settings.step }))}
          {!v.softres && <>{" · "}{v.open ? (closes ? t("ferme {when}", { when: closes }) : t("ouvert")) : <b>{t("fermé")}</b>}</>}</span>
      </div>
      {v.softres ? (
        <div className="row lt-src">
          <span><b>{t("Liste de Softres.it")}</b> · {tn(v.total, "{n} réservation", "{n} réservations")} · {tn(v.players, "{n} joueur", "{n} joueurs")}<small>{t("collée par {name}, {when}", { name: v.softres.by, when: hm().format(new Date(v.softres.at)) })}</small></span>
          {officer && (asking
            ? <span className="row" role="group" aria-label={t("Retirer la liste")}><span className="small">{t("Retirer la liste ? Les réservations faites sur le site reviennent.")}</span>
              <button type="button" className="btn sm ghost" onClick={() => setAsking(false)}>{t("Annuler")}</button>
              <button type="button" className="btn sm danger" onClick={() => { setAsking(false); void dropEntry(null); }}>{t("Retirer")}</button></span>
            : <span className="row"><button type="button" className="btn sm" onClick={() => setImporting(true)}>{t("Mettre à jour")}</button>
              <button type="button" className="btn sm ghost" onClick={() => setAsking(true)}>{t("Retirer la liste")}</button></span>)}
        </div>
      ) : officer && (
        <div className="row lt-src">
          <span>{t("Tes joueurs réservent sur Softres.it ?")}<small>{t("Colle la liste ici : elle part dans l'addon, joueurs sans compte compris.")}</small></span>
          <button type="button" className="btn sm" onClick={() => setImporting(true)}>{t("Importer de Softres.it")}</button>
        </div>
      )}
      {v.softres && !officer && <p className="hint" style={{ margin: 0 }}>{t("Pour ce raid, réserve sur Softres.it : un officier met la liste à jour ici.")}</p>}
      {importing && <SoftresDialog groupId={groupId} raidId={raidId} more={v.softres ? v.total : 0} onSaved={view => qc.setQueryData(["softres", raidId], view)} onClose={() => setImporting(false)} />}
      {v.hidden && <p className="hint" style={{ margin: 0 }}>{t("Réservations cachées jusqu'à la fermeture : tu ne vois que les tiennes ({n} au total).", { n: v.total })}</p>}

      {myChars.length > 0 && v.open && !v.softres && (
        <div className="row lt-me">
          <b>{t("Mes réservations")}</b><span className="tag gold num">{used}/{v.settings.count}</span>
          {myChars.length > 1 && (
            <select aria-label={t("Perso qui réserve")} value={charId} onChange={e => setCharId(e.target.value)}>
              {myChars.map(c => <option key={c.id} value={c.id}>{c.isMain ? "★ " : ""}{c.name}</option>)}
            </select>
          )}
          {!adding
            ? <button type="button" className="btn sm primary" disabled={full} onClick={() => setAdding(true)}>{full ? t("Limite atteinte") : t("Réserver un objet")}</button>
            : <button type="button" className="btn ghost sm" onClick={() => { setAdding(false); setQ(""); }}>{t("Fermer")}</button>}
        </div>
      )}
      {adding && !v.softres && (
        <div className="lt-add stack">
          <input type="search" aria-label={t("Chercher un objet")} placeholder={t("Nom de l'objet (2 lettres au moins)…")} value={q} onChange={e => setQ(e.target.value)} autoFocus />
          {options.data && (
            <>
              {pickList(options.data.catalog, t("Vus tomber dans ce raid"))}
              {pickList(options.data.search, t("Autres objets"))}
              {!options.data.catalog.length && !options.data.search.length && (
                <p className="hint" style={{ margin: 0 }}>{debounced.length >= 2 ? t("Aucun objet trouvé.") : t("Le site apprend le butin de chaque raid grâce aux bilans de l'addon. En attendant, cherche l'objet par son nom.")}</p>
              )}
            </>
          )}
        </div>
      )}
      {error && <div className="alert error" role="alert">{error}</div>}

      {v.items.length === 0 ? <p className="muted" style={{ margin: 0 }}>{t("Aucune réservation pour l'instant.")}</p> : (
        <div className="tscroll"><table className="data lt-table">
          <thead><tr><th>{t("Objet")}</th><th>{t("Boss")}</th><th>{t("Réservé par")}</th></tr></thead>
          <tbody>{v.items.map(i => (
            <tr key={i.item.id}>
              <td><ExternalLink className={`q${i.item.quality}`} href={itemLinks(i.item.id).wowhead}>[{i.item.name}]</ExternalLink>
                {i.reservers.length > 1 && <span className="tag warn" style={{ marginLeft: 8 }}>{i.reservers.length} SR</span>}</td>
              <td className="muted small">{i.boss || "—"}</td>
              <td><span className="lt-who">{i.reservers.map(r => (
                <span key={r.entryId ?? r.characterId} className={`lt-res${r.mine ? " mine" : ""}`} title={[r.characterId ? `${r.owner}${r.isMain ? t(" · main") : t(" · alt")}` : t("Pas dans la guilde"), r.note].filter(Boolean).join(" · ")}>
                  {r.isMain ? "★ " : ""}<b style={{ color: clsColor(r.cls) }}>{r.name}</b>
                  {r.bonus > 0 && <span className="lt-bonus">+{r.bonus}</span>}
                  {(r.entryId ? officer : (r.mine || officer) && (v.open || officer)) && <button type="button" className="lt-x" aria-label={t("Retirer la réservation de {name}", { name: r.name })} onClick={() => void (r.entryId ? dropEntry(r.entryId) : remove(r.characterId!, i.item.id))}>×</button>}
                </span>
              ))}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="hint" style={{ margin: 0 }}>{t("En raid, les réservants d'un objet le jouent aux dés (bonus SR+ ajouté). Plusieurs réservations du même objet : « 2 SR ».")}</p>
    </section>
  );
}

/* ---------- Importer de Softres.it (28/12/2026) : coller, vérifier les noms, enregistrer ---------- */

interface SoftresPlayer { name: string; cls: string; characterId: string | null; how: "exact" | "several" | "near" | "class" | "chosen" | "none"; items: { id: number; name: string; quality: number; known: boolean }[] }
interface SoftresCheck { players: SoftresPlayer[]; reserves: number; duplicates: number; dropped: number; ignored: string[]; characters: { id: string; name: string; cls: string }[] }

function SoftresDialog({ groupId, raidId, more, onSaved, onClose }: { groupId: string; raidId: string; /** Réservations déjà dans la liste. */ more: number; onSaved: (v: SoftResView) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<SoftresCheck | null>(null);
  const [links, setLinks] = useState<Record<string, string | null>>({});
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const url = `/groups/${groupId}/raids/${raidId}/softres`;
  const go = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr(e instanceof ApiError ? e.message : t("Import impossible.")); setBusy(false); } };
  const check = () => go(async () => {
    const r = await post<SoftresCheck>(url, { text });
    setFound(r); setLinks(Object.fromEntries(r.players.map(p => [p.name, p.characterId]))); setAll(false); setBusy(false);
  });
  const save = (mode: "replace" | "add") => go(async () => { onSaved((await post<{ view: SoftResView }>(url, { text, links, mode, apply: true })).view); onClose(); });
  const doubt = (p: SoftresPlayer) => p.how === "near" || p.how === "several" || p.how === "class" || p.how === "none";
  const sure = found?.players.filter(p => !doubt(p)) ?? [], toCheck = found?.players.filter(doubt) ?? [];
  const guests = found?.players.filter(p => !links[p.name]).length ?? 0;
  const items = (p: SoftresPlayer) => p.items.map((i, k) => <span key={i.id}>{k > 0 && ", "}<span className={i.known ? `q${i.quality}` : ""}>{i.name}</span></span>);
  const twins = new Set(found?.characters.filter((c, i, l) => l.some((o, k) => k !== i && o.name === c.name)).map(c => c.id));
  const why = (p: SoftresPlayer) => p.how === "near" ? t("nom approchant") : p.how === "several" ? t("plusieurs persos portent ce prénom") : p.how === "class" ? t("autre classe que dans la guilde ({cls})", { cls: p.cls }) : null;
  const line = (p: SoftresPlayer) => (
    <li key={p.name}><span className="t"><b style={{ color: clsColor(p.cls) }}>{p.name}</b><small>{items(p)}</small>{why(p) && <small className="warn">{why(p)}</small>}</span>
      <select aria-label={t("Perso de {name}", { name: p.name })} value={links[p.name] ?? ""} onChange={e => setLinks({ ...links, [p.name]: e.target.value || null })}>
        <option value="">{t("Joueur de passage")}</option>
        {found?.characters.map(c => <option key={c.id} value={c.id}>{twins.has(c.id) ? `${c.name} · ${c.cls}` : c.name}</option>)}
      </select></li>);
  return (
    <Modal label="sx-t" onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); void (found ? save("replace") : check()); }}>
        <DialogHead id="sx-t" title={t("Importer de Softres.it")} onClose={onClose} sub={t("Sur Softres.it, ouvre l'export de ta feuille, choisis CSV, copie tout et colle-le ici.")} />
        <textarea rows={found ? 3 : 7} aria-label={t("Export CSV de Softres.it")} value={text} readOnly={busy} spellCheck={false} style={{ fontFamily: "var(--f-mono)", fontSize: 12.5 }} placeholder={"Item,ItemId,From,Name,Class,Spec,Note,Plus,Date"} onChange={e => { setText(e.target.value); setFound(null); }} />
        {found && <>
          <p style={{ margin: 0 }} role="status"><b>{tn(found.reserves, "{n} réservation", "{n} réservations")} · {tn(found.players.length, "{n} joueur", "{n} joueurs")}</b><span className="hint"> · {tn(found.players.length - guests, "{n} dans la guilde", "{n} dans la guilde")} · {tn(guests, "{n} de passage", "{n} de passage")}{found.duplicates > 0 && <> · {tn(found.duplicates, "{n} doublon écarté", "{n} doublons écartés")}</>}</span></p>
          {toCheck.length > 0 && <div className="stack" style={{ gap: 6 }}>
            <p className="lbl" style={{ margin: 0 }}>{t("À vérifier")}</p>
            <p className="hint" style={{ margin: 0 }}>{t("En jeu, le /roll est reconnu au prénom : un nom mal écrit sur Softres.it doit être relié au bon perso.")}</p>
            <ul className="srx" aria-label={t("À vérifier")}>{toCheck.map(line)}</ul>
          </div>}
          {sure.length > 0 && <div className="stack" style={{ gap: 6 }}>
            <button type="button" className="link" style={{ justifySelf: "start" }} aria-expanded={all} onClick={() => setAll(!all)}>{tn(sure.length, "{n} joueur reconnu", "{n} joueurs reconnus")}</button>
            {all && <ul className="srx" aria-label={t("Joueurs reconnus")}>{sure.map(line)}</ul>}
          </div>}
          {found.ignored.length > 0 && <p className="hint" style={{ margin: 0 }}>{t("Lignes ignorées : {list}", { list: found.ignored.slice(0, 3).join(" · ") + (found.ignored.length > 3 ? "…" : "") })}</p>}
          {found.dropped > 0 && <div className="alert info">{tn(found.dropped, "Liste trop longue : {n} réservation n'est pas gardée.", "Liste trop longue : {n} réservations ne sont pas gardées.")}</div>}
          {!more && <p className="hint" style={{ margin: 0 }}>{t("Cette liste remplace les réservations faites sur le site pour ce raid. Elles reviennent si tu la retires.")}</p>}
        </>}
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t("Annuler")}</button>
          {found && more > 0 && <button type="button" className="btn" disabled={busy} title={t("Pour une seconde feuille, par exemple celle de l'autre compo")} onClick={() => void save("add")}>{t("Ajouter à la liste")}</button>}
          {found ? <button type="submit" className="btn primary" disabled={busy}>{more > 0 ? t("Remplacer la liste") : t("Remplacer les réservations")}</button>
            : <button type="submit" className="btn primary" disabled={!text.trim() || busy}>{t("Vérifier")}</button>}
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Réglages du butin (Administration) ---------- */

/** Aujourd'hui à Paris (AAAA-MM-JJ) : début d'une nouvelle saison. */
const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

export function LootSettingsPanel({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["loot-settings", groupId], queryFn: () => get<{ settings: LootSettings }>(`/groups/${groupId}/loot-settings`) });
  const [s, setS] = useState<LootSettings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { if (data && !s) setS(data.settings); }, [data, s]);
  if (!s) return null;
  // Chaque réglage s'enregistre dès qu'il change (lot E), comme le reste du site
  const change = async (next: LootSettings) => {
    setS(next); setMsg(null);
    try {
      const r = await put<{ settings: LootSettings }>(`/groups/${groupId}/loot-settings`, next);
      qc.setQueryData(["loot-settings", groupId], r); setS(r.settings);
      setMsg({ ok: true, text: t("Enregistré.") });
    } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : t("Enregistrement impossible.") }); }
  };
  const setS2 = (next: LootSettings) => void change(next);
  return (
    <section className="stack admin-sec" aria-labelledby="lt-set">
      <h3 id="lt-set">{t("Butin")}</h3>
      <p className="hint" style={{ margin: 0 }}>{t("Le mode (journal, loot council, soft reserve) se choisit à la création de chaque raid. Ici, les réglages communs.")}</p>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="fld" style={{ flex: "0 1 170px" }}><label htmlFor="lt-count">{t("Réservations par perso")}</label>
          <select id="lt-count" value={s.srCount} onChange={e => setS2({ ...s, srCount: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
        <div className="fld" style={{ flex: "0 1 200px" }}><label htmlFor="lt-close">{t("Fermeture SR")}</label>
          <select id="lt-close" value={s.srCloseMinutes} onChange={e => setS2({ ...s, srCloseMinutes: Number(e.target.value) })}>
            {[[0, t("à l'heure du raid")], [30, t("30 min avant")], [60, t("1 h avant")], [120, t("2 h avant")], [1440, t("la veille")]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></div>
        <label className="lt-check"><input type="checkbox" checked={s.srPlus} onChange={e => setS2({ ...s, srPlus: e.target.checked })} /> {t("SR+ : bonus au jet")}</label>
        {s.srPlus && <div className="fld" style={{ flex: "0 1 140px" }}><label htmlFor="lt-step">{t("Bonus par raid")}</label>
          <select id="lt-step" value={s.srPlusStep} onChange={e => setS2({ ...s, srPlusStep: Number(e.target.value) })}>{[5, 10, 15, 20, 25].map(n => <option key={n} value={n}>+{n}</option>)}</select></div>}
        <label className="lt-check"><input type="checkbox" checked={s.mainsFirst} onChange={e => setS2({ ...s, mainsFirst: e.target.checked })} /> {t("Mains avant alts")}</label>
      </div>
      <h4 className="gm-sec" style={{ marginTop: 6 }}>{t("Objets reçus")}</h4>
      <p className="hint" style={{ margin: 0 }}>{t("Compte montré au conseil du butin (addon) et dans l'onglet Présence & butin. Comptent la soft reserve, les jets MS, le conseil BiS et Upgrade, et les objets notés sans méthode ; pas les jets OS, le jet libre, Off-Spec ni Transmo. Détail sous le total : BiS, Upgrade et jets MS. Corrections : fiche du joueur (onglet Membres) et bilan de chaque raid.")}</p>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="fld" style={{ flex: "0 1 200px" }}><label htmlFor="lt-cm">{t("Période")}</label>
          <select id="lt-cm" value={s.countMode} onChange={e => setS2({ ...s, countMode: e.target.value as LootCountMode })}>
            <option value="season">{t("Saison")}</option><option value="days">{t("{n} derniers jours", { n: LOOT_COUNT_DAYS })}</option><option value="raids">{t("Derniers raids")}</option>
          </select></div>
        {s.countMode === "season" && <>
          <div className="fld" style={{ flex: "0 1 180px" }}><label htmlFor="lt-ss">{t("Début de la saison")}</label>
            <input id="lt-ss" type="date" value={s.seasonStart ?? ""} max={todayParis()} onChange={e => setS2({ ...s, seasonStart: e.target.value || null })} /></div>
          <button type="button" className="btn sm" onClick={() => setS2({ ...s, seasonStart: todayParis() })} title={t("Le compte repart de zéro aujourd'hui ; l'historique reste")}>{t("Nouvelle saison aujourd'hui")}</button>
        </>}
        {s.countMode === "raids" && <div className="fld" style={{ flex: "0 1 160px" }}><label htmlFor="lt-cr">{t("Nombre de raids")}</label>
          <select id="lt-cr" value={s.countRaids} onChange={e => setS2({ ...s, countRaids: Number(e.target.value) })}>{[3, 5, 8, 10, 15, 20].map(n => <option key={n} value={n}>{t("{n} derniers", { n })}</option>)}</select></div>}
        <div className="fld" style={{ flex: "0 1 220px" }}><label htmlFor="lt-cb">{t("Compter par")}</label>
          <select id="lt-cb" value={s.countBy} onChange={e => setS2({ ...s, countBy: e.target.value as LootCountBy })}>
            <option value="player">{t("Joueur (main et alts)")}</option><option value="character">{t("Perso")}</option>
          </select></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>{s.countBy === "player" ? t("Compte actuel : objets reçus {period}, main et alts ensemble.", { period: lootCountText(s) }) : t("Compte actuel : objets reçus {period}, perso par perso.", { period: lootCountText(s) })}</p>
      {msg && (msg.ok ? <span className="small muted" role="status">{msg.text}</span> : <div className="alert error" role="alert">{msg.text}</div>)}
      <LootHistoryImport groupId={groupId} />
      <p className="hint" style={{ margin: 0 }}>{t("Loot council : les officiers de la guilde forment le conseil. En jeu, chaque joueur répond BiS, Upgrade, Off-Spec ou Transmo ; le conseil vote, objet par objet.")}</p>
    </section>
  );
}

/* ---------- Historique d'avant le site (Administration → Butin) ---------- */

interface HistoryRow {
  name: string; total: number; bis: number | null; ms: number | null; items: number;
  status: "new" | "exists" | "unknown" | "ambiguous" | "empty";
  character?: { id: string; name: string; owner: string }; candidates?: string[];
}
interface HistoryResult { label: string; rows: HistoryRow[]; created: number; ignored: string[] }
const HISTORY_STATUS: Record<HistoryRow["status"], [string, string]> = {
  new: [N("à ajouter"), "tag ok"], exists: [N("déjà importé"), "tag"], unknown: [N("pas dans la guilde"), "tag warn"],
  ambiguous: [N("plusieurs persos"), "tag warn"], empty: [N("rien à compter"), "tag"],
};
const HISTORY_SAMPLE = "Season loot count - 64 items (Season 2)\n\nQuinlan - BiS 3, Spé 1 4 (total 7)\n  - Crochet de malveillance ombreuse\n  - Crispins roussis par le venin\n…";
const HISTORY_SAMPLE_EN = "Season loot count - 64 items (Season 2)\n\nQuinlan - BiS 3, Spec 1 4 (total 7)\n  - Onslaught Girdle\n  - Band of Accuria\n…";

/** Liste d'objets reçus avant le site (autre outil, tableur) : une correction du compte par joueur reconnu. */
function LootHistoryImport({ groupId }: { groupId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [label, setLabel] = useState("");
  const [res, setRes] = useState<HistoryResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (apply: boolean) => {
    setBusy(true); setMsg(null);
    try {
      const r = await post<HistoryResult>(`/groups/${groupId}/loot-history`, { text, label: label.trim() || undefined, apply });
      setRes(r);
      if (apply) setMsg({ ok: true, text: r.created ? tn(r.created, "{n} joueur ajouté au compte ({label}).", "{n} joueurs ajoutés au compte ({label}).", { label: r.label }) : t("Rien de nouveau : ces joueurs ont déjà leur correction.") });
    } catch (e) { setRes(null); setMsg({ ok: false, text: e instanceof ApiError ? e.message : t("Import impossible.") }); }
    finally { setBusy(false); }
  };
  const toAdd = res?.rows.filter(r => r.status === "new").length ?? 0;
  if (!open) {
    return (
      <div className="row" style={{ alignItems: "center" }}>
        <button type="button" className="btn sm" onClick={() => setOpen(true)}>{t("Importer un historique")}</button>
        <span className="small muted">{t("Objets reçus avant le site (autre outil, tableur) : ajoutés au compte de chaque joueur.")}</span>
      </div>
    );
  }
  return (
    <div className="lt-add stack" style={{ gap: 8 }}>
      <div className="lt-sub">{t("Importer un historique")}</div>
      <p className="hint" style={{ margin: 0 }}>
        {t("Colle la liste telle quelle : une ligne par joueur « Nom - BiS 3, Spé 1 4 (total 7) », puis ses objets en « - objet ». Chaque joueur reconnu parmi les persos de la guilde (nom, avec ou sans royaume) reçoit une correction BiS et une correction Upgrade (« Spé 1 »), visibles sur sa fiche ; sans ce détail, une correction du total. Un joueur pas encore dans la guilde : recolle la même liste plus tard, ceux déjà importés ne sont pas comptés deux fois.")}</p>
      <textarea rows={8} value={text} onChange={e => { setText(e.target.value); setRes(null); }} placeholder={getLang() === "en" ? HISTORY_SAMPLE_EN : HISTORY_SAMPLE} aria-label={t("Liste des objets reçus")} />
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="fld" style={{ flex: "0 1 220px" }}><label htmlFor="lt-hl">{t("Nom de l'historique")}</label>
          <input id="lt-hl" value={label} maxLength={40} onChange={e => { setLabel(e.target.value); setRes(null); }} placeholder={t("Season 2 (lu dans la liste)")} /></div>
        <button type="button" className="btn sm" disabled={busy || !text.trim()} onClick={() => void run(false)}>{t("Vérifier")}</button>
        {res && toAdd > 0 && <button type="button" className="btn sm primary" disabled={busy} onClick={() => void run(true)}>{tn(toAdd, "Ajouter {n} joueur", "Ajouter {n} joueurs")}</button>}
        <button type="button" className="btn sm ghost" onClick={() => { setOpen(false); setRes(null); setMsg(null); }}>{t("Fermer")}</button>
      </div>
      {msg && <div className={`alert ${msg.ok ? "ok" : "error"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
      {res && <>
        <p className="small muted" style={{ margin: 0 }}>{t("Motif des corrections : « {label} : … ». Elles comptent tant que la période du compte inclut aujourd'hui (Saison : laisse le début de saison avant aujourd'hui).", { label: res.label })}</p>
        <div style={{ overflowX: "auto" }}>
          <table className="data">
            <thead><tr><th>{t("Dans la liste")}</th><th>{t("Objets")}</th><th>{t("Perso de la guilde")}</th><th>{t("État")}</th></tr></thead>
            <tbody>{res.rows.map((r, i) => (
              <tr key={i}>
                <td>{r.name}</td>
                <td>{r.total}{r.bis !== null && r.ms !== null && <span className="small muted">{t(" · {bis} BiS, {ms} Spé 1", { bis: r.bis, ms: r.ms })}</span>}</td>
                <td>{r.character ? <>{r.character.name} <span className="small muted">({r.character.owner})</span></> : r.candidates ? <span className="small muted">{r.candidates.join(", ")}</span> : <span className="small muted">—</span>}</td>
                <td><span className={HISTORY_STATUS[r.status][1]}>{t(HISTORY_STATUS[r.status][0])}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {res.rows.some(r => r.status === "ambiguous") && <p className="small muted" style={{ margin: 0 }}>{t("Plusieurs persos de ce nom : écris « Nom-Royaume » dans la liste pour choisir.")}</p>}
        {res.ignored.length > 0 && <p className="small muted" style={{ margin: 0 }}>{t("Lignes ignorées : {list}", { list: res.ignored.slice(0, 3).join(" · ") + (res.ignored.length > 3 ? "…" : "") })}</p>}
      </>}
    </div>
  );
}
