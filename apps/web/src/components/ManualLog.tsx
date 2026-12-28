import { LOOT_HOWS, type LootHow, type SignupStatus } from "@forever/game-data";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { ApiError, get, patch, post, put } from "../api";
import { N, t, tn } from "../i18n";
import { signupLabel } from "../i18n/game";
import { CharName } from "./CharName";
import { DialogHead, Modal } from "./Dialog";

/**
 * Bilan rempli à la main (22/12/2026, maquette-butin-main) : un officier note après le raid qui a reçu quoi et qui était là,
 * quand personne n'avait l'addon, ou pour compléter son bilan. Gardé à part du bilan de l'addon, qui ne l'efface pas.
 * Routes : GET …/manual, GET …/manual/items?q=, POST/PATCH …/manual-loot, POST …/manual-loot/parse, PUT …/manual-presence.
 */
const HOW: Record<LootHow, string> = { bis: N("BiS"), upgrade: N("Upgrade"), ms: N("Jet MS"), os: N("Jet OS"), sr: N("Soft reserve"), off: N("Off-Spec"), transmo: N("Transmo"), none: N("Sans précision") };
export const howLabel = (h: LootHow) => t(HOW[h]);

interface Item { id: number; name: string; quality: number }
interface GuildChar { id: string; name: string; cls: string; signup: SignupStatus | null; /** Noté présent puis sorti de la guilde : à décocher, jamais à choisir. */ left: boolean }
interface ManualData { characters: GuildChar[]; /** Raid à deux compos : placés dans celle-ci. */ placed: string[] | null; present: string[] | null; bosses: { boss: string; items: Item[] }[] }
/** `comp` : compo du bilan rempli (raid « 2 × 10 »), 1 sinon. */
interface Ids { groupId: string; raidId: string; comp?: number }
const base = (x: Ids) => `/groups/${x.groupId}/raids/${x.raidId}`;
const useManual = (x: Ids) => useQuery({ queryKey: ["manual-log", x.raidId, x.comp ?? 1], queryFn: () => get<ManualData>(`${base(x)}/manual?comp=${x.comp ?? 1}`), staleTime: 0 });
const errorOf = (e: unknown) => (e instanceof ApiError ? e.message : t("Action impossible."));
const low = (s: string) => s.trim().toLocaleLowerCase();
const coming = (c: GuildChar) => c.signup === "present" || c.signup === "late";
const bossName = (b: string) => b || t("Trash et divers");

/** Objet déjà noté à la main, à modifier. */
export interface ManualEntry { id: string; itemId: number; itemName: string; quality: number; boss: string; how: LootHow; characterId: string | null; name: string }

/** « Ajouter un objet » (la fenêtre reste ouverte pour la suite) ou « Modifier l'objet ». */
export function LootDialog({ groupId, raidId, comp = 1, edit, onSaved, onPaste, onClose }: Ids & { edit?: ManualEntry; onSaved: () => void; onPaste?: () => void; onClose: () => void }) {
  const ids = { groupId, raidId, comp };
  const { data, error } = useManual(ids);
  const [boss, setBoss] = useState(edit?.boss ?? "");
  const [q, setQ] = useState("");
  const [item, setItem] = useState<Item | null>(edit ? { id: edit.itemId, name: edit.itemName, quality: edit.quality } : null);
  const [who, setWho] = useState("");
  const [to, setTo] = useState<{ characterId: string | null; name: string } | null>(edit ? { characterId: edit.characterId, name: edit.name } : null);
  const [how, setHow] = useState<LootHow>(edit?.how ?? "none");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ item: Item; name: string } | null>(null);

  const dq = useDeferredValue(q.trim());
  const search = useQuery({ queryKey: ["manual-items", raidId, dq], queryFn: () => get<{ items: Item[] }>(`${base(ids)}/manual/items?q=${encodeURIComponent(dq)}`), enabled: dq.length >= 2, placeholderData: keepPreviousData });
  const items = useMemo(() => {
    const known = (data?.bosses ?? []).filter(b => !boss || b.boss === boss).flatMap(b => b.items);
    const all = dq.length >= 2 ? [...known.filter(i => low(i.name).includes(low(dq))), ...(search.data?.items ?? []).filter(i => low(i.name).includes(low(dq)))] : boss ? known : [];
    const seen = new Set<number>();
    return [...(item ? [item] : []), ...all].filter(i => !seen.has(i.id) && !!seen.add(i.id));
  }, [data, boss, dq, search.data, item]);
  const needle = low(who);
  const people = useMemo(() => (data?.characters ?? []).filter(c => !c.left && (c.id === to?.characterId || (needle ? low(c.name).includes(needle) : coming(c))))
    .sort((a, b) => Number(b.id === to?.characterId) - Number(a.id === to?.characterId) || Number(coming(b)) - Number(coming(a)) || a.name.localeCompare(b.name)), [data, needle, to?.characterId]);
  // Le joueur de passage choisi, et le nom en cours de saisie s'il est différent
  const typed = who.trim().slice(0, 40);
  const guests = [...new Set([...(to && !to.characterId ? [to.name] : []), ...(typed.length >= 2 ? [typed] : [])])];

  const pickItem = (i: Item) => {
    setItem(i);
    // Objet d'un seul boss connu : c'est lui, même si un autre était resté choisi
    const from = (data?.bosses ?? []).filter(b => b.items.some(x => x.id === i.id));
    if (from.length === 1) setBoss(from[0]!.boss);
  };
  const save = async () => {
    if (!item || !to) return;
    setBusy(true); setErr(null);
    const body = { itemId: item.id, boss, how, ...(to.characterId ? { characterId: to.characterId } : { name: to.name }) };
    try {
      if (edit) { await patch(`${base(ids)}/manual-loot/${edit.id}`, body); onSaved(); onClose(); return; }
      await post(`${base(ids)}/manual-loot`, { comp, items: [body] });
      onSaved();
      setDone({ item, name: to.name }); setItem(null); setTo(null); setQ(""); setWho(""); setHow("none"); // le boss reste ; la façon se redonne à chaque objet
    } catch (e) { setErr(errorOf(e)); }
    setBusy(false);
  };
  return (
    <Modal label="ml-t" onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); void save(); }}>
        <DialogHead id="ml-t" title={edit ? t("Modifier l'objet") : t("Ajouter un objet")} onClose={onClose} />
        {error && <div className="alert error" role="alert">{errorOf(error)}</div>}
        {!!data?.bosses.length && <div className="fld"><label htmlFor="ml-boss">{t("Boss")}</label>
          <select id="ml-boss" value={boss} onChange={e => setBoss(e.target.value)}>
            <option value="">{t("Tous, ou je ne sais plus")}</option>
            {data.bosses.filter(b => b.boss).map(b => <option key={b.boss} value={b.boss}>{b.boss}</option>)}
            {boss && !data.bosses.some(b => b.boss === boss) && <option value={boss}>{boss}</option>}
          </select></div>}
        <div className="stack" style={{ gap: 6 }}>
          <label className="lbl" htmlFor="ml-item">{t("Objet")}</label>
          <input id="ml-item" type="search" autoComplete="off" placeholder={t("Chercher un objet (nom anglais)…")} value={q} onChange={e => setQ(e.target.value)} />
          {(items.length > 0 || dq.length >= 2) && <ul className="gd-list ml-list" aria-label={t("Objets")}>
            {items.map(i => <li key={i.id}><label className="gd-opt ml-opt"><input type="radio" name="ml-item" checked={item?.id === i.id} onChange={() => pickItem(i)} /><span className={`q${i.quality}`}>{i.name}</span></label></li>)}
            {!items.length && !search.isFetching && <li className="muted small">{t("Aucun objet ne correspond.")}</li>}
          </ul>}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <label className="lbl" htmlFor="ml-who">{t("Reçu par")}</label>
          <input id="ml-who" type="search" autoComplete="off" placeholder={t("Chercher un perso…")} value={who} onChange={e => setWho(e.target.value)} />
          <ul className="gd-list ml-list" aria-label={t("Persos de la guilde")}>
            {people.map(c => <li key={c.id}><label className="gd-opt ml-opt"><input type="radio" name="ml-who" checked={to?.characterId === c.id} onChange={() => setTo({ characterId: c.id, name: c.name })} />
              <span className="ml-line"><CharName name={c.name} cls={c.cls} />{c.signup && <small>{signupLabel(c.signup)}</small>}</span></label></li>)}
            {guests.map(guest => <li key={`g:${guest}`}><label className="gd-opt new ml-opt"><input type="radio" name="ml-who" checked={!!to && !to.characterId && to.name === guest} onChange={() => setTo({ characterId: null, name: guest })} />
              <span className="ml-line"><span>{guest}</span><small>{t("joueur de passage, ne compte pour personne")}</small></span></label></li>)}
            {!people.length && !guests.length && <li className="muted small">{data ? t("Cherche un perso de la guilde, ou écris le nom d'un joueur de passage.") : t("Chargement…")}</li>}
          </ul>
        </div>
        <fieldset className="ml-hows"><legend className="lbl">{t("Donné comment")}</legend>
          {LOOT_HOWS.map(h => <label key={h}><input type="radio" name="ml-how" checked={how === h} onChange={() => setHow(h)} />{howLabel(h)}</label>)}
        </fieldset>
        <div role="status">{done && !err && <p className="alert ok" style={{ margin: 0 }}>✓ {t("{item} → {name} : ajouté.", { item: done.item.name, name: done.name })}</p>}</div>
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          {onPaste && <button type="button" className="btn ghost sm" style={{ marginRight: "auto" }} onClick={onPaste}>{t("Coller une liste")}</button>}
          <button type="button" className="btn ghost" onClick={onClose}>{edit ? t("Annuler") : t("Terminé")}</button>
          <button type="submit" className="btn primary" disabled={!item || !to || busy}>{edit ? t("Enregistrer") : t("Ajouter")}</button>
        </div>
      </form>
    </Modal>
  );
}

interface Row { line: string; status: "ok" | "outsider" | "noitem" | "format"; characterId: string | null; name: string; cls: string; itemId: number | null; itemName: string; quality: number; boss: string; how: LootHow; fixed: boolean; dup: boolean; who: "exact" | "several" | "near" | null; rest: string }

/** « Coller une liste » : le site montre ce qu'il a compris ; rien n'est enregistré avant « Ajouter ». */
export function PasteLootDialog({ groupId, raidId, comp = 1, onSaved, onClose }: Ids & { onSaved: () => void; onClose: () => void }) {
  const ids = { groupId, raidId, comp };
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [on, setOn] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usable = (r: Row) => r.status === "ok" || r.status === "outsider";
  const check = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await post<{ rows: Row[] }>(`${base(ids)}/manual-loot/parse`, { text });
      setRows(r.rows);
      // Joueur inconnu ou pas sûr, objet déjà noté, texte pas compris : à cocher soi-même
      setOn(new Set(r.rows.flatMap((x, i) => (x.status === "ok" && !x.dup && x.who === "exact" && !x.rest ? [i] : []))));
    } catch (e) { setErr(errorOf(e)); }
    setBusy(false);
  };
  const save = async () => {
    const items = (rows ?? []).filter((r, i) => on.has(i) && usable(r)).map(r => ({ itemId: r.itemId!, boss: r.boss, how: r.how, ...(r.characterId ? { characterId: r.characterId } : { name: r.name }) }));
    setBusy(true); setErr(null);
    try { await post(`${base(ids)}/manual-loot`, { comp, items }); onSaved(); onClose(); }
    catch (e) { setErr(errorOf(e)); setBusy(false); }
  };
  const toggle = (i: number) => setOn(s => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; });
  const n = on.size;
  return (
    <Modal label="mp-t" onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); void (rows ? save() : check()); }}>
        <DialogHead id="mp-t" title={t("Coller une liste")} onClose={onClose} sub={t("Une ligne par objet : « perso - objet », et si tu veux « - BiS », « - Upgrade », « - MS », « - OS » ou « - SR ». Le nom anglais de l'objet, ou son lien Wowhead.")} />
        <textarea rows={7} aria-label={t("Liste du butin")} value={text} placeholder={"Greta - Onslaught Girdle - BiS\nVex - Band of Accuria - MS"} onChange={e => { setText(e.target.value); setRows(null); }} />
        {rows && <div className="stack" style={{ gap: 6 }}>
          <p className="lbl" style={{ margin: 0 }}>{t("Ce que le site a compris")}</p>
          {!rows.length && <p className="muted small" style={{ margin: 0 }}>{t("Rien à lire dans cette liste.")}</p>}
          <ul className="gd-list" aria-label={t("Ce que le site a compris")}>
            {rows.map((r, i) => <li key={i}><label className={`gd-opt ml-opt${usable(r) ? "" : " new"}`}>
              <input type="checkbox" checked={on.has(i)} disabled={!usable(r)} onChange={() => toggle(i)} />
              {r.status === "format" ? <span className="t"><span>{r.line}</span><small className="ml-bad">{t("pas compris : écris « perso - objet »")}</small></span>
                : <span className="t"><span className="ml-line"><span>{r.characterId ? <CharName name={r.name} cls={r.cls} /> : r.name} · <span className={`q${r.quality}`}>{r.itemName || "?"}</span></span><small>{howLabel(r.how)}</small></span>
                  {r.status === "noitem" && <small className="ml-bad">{t("objet introuvable")}</small>}
                  {r.status === "outsider" && <small className="ml-warn">{t("pas dans la guilde : coche pour le noter comme joueur de passage (ne compte pour personne)")}</small>}
                  {r.who === "near" && r.status === "ok" && <small className="ml-warn">{t("nom de perso approchant, vérifie puis coche : {line}", { line: r.line })}</small>}
                  {r.who === "several" && r.status === "ok" && <small className="ml-warn">{t("plusieurs persos portent ce prénom : coche si c'est le bon, sinon écris son nom entier")}</small>}
                  {r.rest && <small className="ml-warn">{t("pas compris : « {text} ». Coche si l'objet compte quand même.", { text: r.rest })}</small>}
                  {r.dup && <small className="ml-warn">{t("déjà noté pour ce joueur : coche s'il en a reçu un autre")}</small>}
                  {r.fixed && r.status !== "noitem" && <small className="ml-warn">{t("nom corrigé, vérifie : {line}", { line: r.line })}</small>}</span>}
            </label></li>)}
          </ul>
        </div>}
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t("Annuler")}</button>
          {rows ? <button type="submit" className="btn primary" disabled={!n || busy}>{tn(n, "Ajouter {n} objet", "Ajouter {n} objets")}</button>
            : <button type="submit" className="btn primary" disabled={!text.trim() || busy}>{t("Vérifier")}</button>}
        </div>
      </form>
    </Modal>
  );
}

/** « Noter la présence » : les inscrits (présents et en retard cochés d'avance), puis ceux venus sans s'inscrire. */
export function PresenceDialog({ groupId, raidId, comp = 1, onSaved, onClose }: Ids & { onSaved: () => void; onClose: () => void }) {
  const ids = { groupId, raidId, comp };
  const { data, error } = useManual(ids);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const chars = data?.characters ?? [];
  // Cochés d'avance : ceux de la compo, s'il y en a de placés ; sinon les inscrits qui venaient
  const on = picked ?? new Set(data?.present ?? (data?.placed?.length ? data.placed : chars.filter(coming).map(c => c.id)));
  const signed = chars.filter(c => c.signup && c.signup !== "absent").sort((a, b) => Number(coming(b)) - Number(coming(a)) || a.name.localeCompare(b.name));
  const isSigned = new Set(signed.map(c => c.id));
  const needle = low(q);
  const others = chars.filter(c => !isSigned.has(c.id) && (on.has(c.id) || (needle && low(c.name).includes(needle))));
  const toggle = (id: string) => { const n = new Set(on); if (!n.delete(id)) n.add(id); setPicked(n); };
  const save = async () => {
    setBusy(true); setErr(null);
    try { await put(`${base(ids)}/manual-presence`, { comp, characterIds: [...on] }); onSaved(); onClose(); }
    catch (e) { setErr(errorOf(e)); setBusy(false); }
  };
  const box = (c: GuildChar) => <li key={c.id}><label className="gd-opt ml-opt"><input type="checkbox" checked={on.has(c.id)} onChange={() => toggle(c.id)} />
    <span className="ml-line"><CharName name={c.name} cls={c.cls} />{c.signup && !coming(c) && <small>{signupLabel(c.signup)}</small>}</span></label></li>;
  return (
    <Modal label="mr-t" onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); void save(); }}>
        <DialogHead id="mr-t" title={data?.present ? t("Modifier la présence") : t("Noter la présence")} onClose={onClose} sub={data?.placed?.length ? t("Les joueurs placés dans la compo {n} sont cochés d'avance. Décoche ceux qui ne sont pas venus.", { n: comp }) : t("Les inscrits présents ou en retard sont cochés d'avance. Décoche ceux qui ne sont pas venus.")} />
        {error && <div className="alert error" role="alert">{errorOf(error)}</div>}
        <div className="stack" style={{ gap: 6 }}>
          <p className="lbl" style={{ margin: 0 }}>{t("Inscrits · {n} sur {total}", { n: signed.filter(c => on.has(c.id)).length, total: signed.length })}</p>
          <ul className="gd-list ml-two" aria-label={t("Inscrits")}>{signed.map(box)}{data && !signed.length && <li className="muted small">{t("Personne ne s'était inscrit avec un perso.")}</li>}</ul>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <label className="lbl" htmlFor="mr-q">{t("Venus sans s'inscrire")}</label>
          <input id="mr-q" type="search" autoComplete="off" placeholder={t("Chercher un perso de la guilde…")} value={q} onChange={e => setQ(e.target.value)} />
          {(others.length > 0 || needle) && <ul className="gd-list ml-list" aria-label={t("Venus sans s'inscrire")}>{others.map(box)}{!others.length && <li className="muted small">{t("Aucun perso ne correspond.")}</li>}</ul>}
        </div>
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t("Annuler")}</button>
          <button type="submit" className="btn primary" disabled={!data || busy || (!on.size && !data.present)}>{on.size ? tn(on.size, "Enregistrer · {n} présent", "Enregistrer · {n} présents") : t("Retirer la présence")}</button>
        </div>
      </form>
    </Modal>
  );
}

