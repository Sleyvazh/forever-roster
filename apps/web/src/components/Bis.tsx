import {
  bisProfile, effectValues, GEAR_SLOTS, gearHit, hasEffect, hitCap, hitTalents, isPvp, mergeWeights, parseTalentLink, parseWeightsImport, proposeBis,
  RACE_HIT, RACES, rankAll, scoreItem, scoreSelection, sourceLabel, WEIGHT_KEYS, withBuild,
  type BisFilters, type BisItem, type BisProposal, type EffectRating, type GearSlot, type HitTarget, type ItemDetails, type WeightKey, type Weights, type WeightsSource,
} from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useRef, useState } from "react";
import { get, put, type Character, type GameItem, type GearEntry } from "../api";
import { useMe } from "../auth";
import { withRating, type EffectOpinions } from "../effectRatings";
import { slotName } from "../gearSlots";
import { getLang, N, t, tn, tx } from "../i18n";
import { DialogHead, Modal } from "./Dialog";
import { ItemIcon } from "./ItemTooltip";
import { ranksFrom, useTalentData } from "./TalentTrees";

/**
 * Module BiS (24/11/2026, refonte du 24/12) : les données et les calculs de la vue « Objectif BiS » (useBis), la provenance
 * lisible d'un objet, « Proposer la BiS » (aperçu puis valider) et l'écran des poids. La fiche est dans Paperdoll.tsx, le
 * détail d'un emplacement dans GearDetail.tsx, le bandeau, les réglages et le bas de page dans BisPanels.tsx.
 */

type Mode = "default" | "group" | "me";
type PvpChoice = "all" | "none" | number;
interface Prefs { target: HitTarget; pvp: PvpChoice; boe: boolean; mode: Mode | null; build: string | null }

const PREFS_KEY = (p: string) => `fr-bis-${p}`;
const DEFAULT_PREFS: Prefs = { target: "raid", pvp: "all", boe: true, mode: null, build: null };
function loadPrefs(p: string): Prefs {
  try { const v = JSON.parse(localStorage.getItem(PREFS_KEY(p)) ?? "null"); if (v && typeof v === "object") return { ...DEFAULT_PREFS, ...v }; } catch { /* stockage indisponible */ }
  return DEFAULT_PREFS;
}
function savePrefs(p: string, v: Prefs) { try { localStorage.setItem(PREFS_KEY(p), JSON.stringify(v)); } catch { /* stockage indisponible */ } }

interface WeightsResponse { profile: string; defaults: Weights; group: Weights | null; me: Weights | null; canEditGroup: boolean }
export interface EnchantView {
  fr: string; en: string;
  recipe: { spellId: number; name: string; reqSkill: number } | null;
  /** Patron de la recette, ou l'arcanum lui-même : son icône. */
  item: Pick<GameItem, "id" | "name" | "quality" | "inventoryType" | "details"> | null;
  reagents: { n: number; item: Pick<GameItem, "id" | "name" | "quality" | "inventoryType" | "details"> }[];
}
export interface EnchantsResponse { profile: string; slots: Partial<Record<GearSlot, { best: EnchantView; cheaper: EnchantView | null }>> }

/** Une provenance lisible et son ton (vert : connue, orange : à trouver, rouge : JcJ). */
export function sourceOf(it: BisItem | undefined): { text: string; tone: "ok" | "warn" | "bad" } | null {
  if (!it) return null;
  const lang = getLang();
  if (isPvp(it)) return { text: it.pvpRank ? t("JcJ · rang {n}", { n: it.pvpRank }) : t("JcJ"), tone: "bad" };
  if (it.source && it.source.from !== "auto") return { text: sourceLabel(it.source, lang), tone: "ok" };
  if (it.source) return { text: sourceLabel(it.source, lang), tone: it.seen ? "ok" : "warn" };
  if (it.seen) return { text: t("vu en jeu · provenance à trouver"), tone: "warn" };
  return { text: t("pas encore vu en jeu"), tone: "warn" };
}

/** Objet que seul un site externe connaît (raid-items-web.ts) : l'explication de « à confirmer ». */
export function webNote(it: BisItem | undefined): string | null {
  return it?.web ? t("Stats et provenance lues sur {site}, pas encore vues en jeu.", { site: it.web.site }) : null;
}

/** Provenance courte, pour une ligne de la fiche : lieu et boss, métier, réputation (sans le prix ni le jeton). */
export function shortSource(it: BisItem | undefined): string | null {
  if (!it) return null;
  if (isPvp(it) || !it.source) return sourceOf(it)?.text ?? null;
  return sourceLabel({ ...it.source, cost: undefined, token: undefined }, getLang());
}
/** La provenance de l'objet est-elle connue ? */
export const sourceKnown = (it: BisItem | undefined) => !!it && (isPvp(it) || !!it.source);

export const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString(getLang() === "en" ? "en-US" : "fr-FR");

const NO_ITEMS: BisItem[] = [];
const NO_RATINGS: EffectOpinions["me"] = {};

/** Tout ce dont la vue « Objectif BiS » a besoin, pour un perso dont la spé a un profil BiS (null sinon). */
export function useBis(c: Character, on: boolean, items: Record<number, GameItem>) {
  const base = bisProfile(c.cls, c.spec1);
  const key = base?.key ?? "";
  const enabled = on && !!base;
  const groupId = c.group?.id;
  const itemsQ = useQuery({ queryKey: ["bis-items", key], enabled, staleTime: 5 * 60_000, queryFn: () => get<{ items: BisItem[] }>(`/bis/${key}/items`) });
  const weightsQ = useQuery({ queryKey: ["bis-weights", key, groupId ?? ""], enabled, staleTime: 60_000,
    queryFn: () => get<WeightsResponse>(`/bis/${key}/weights${groupId ? `?groupId=${groupId}` : ""}`) });
  const enchQ = useQuery({ queryKey: ["bis-enchants", key], enabled, staleTime: 10 * 60_000, queryFn: () => get<EnchantsResponse>(`/bis/${key}/enchants`) });
  const talentsQ = useTalentData(c.cls, enabled);
  const [prefs, setPrefsState] = useState<Prefs>(() => loadPrefs(key));
  const setPrefs = (p: Partial<Prefs>) => setPrefsState(old => { const v = { ...old, ...p }; savePrefs(key, v); return v; });
  /** Le profil avec les poids et les armes du montage choisi dans les réglages. */
  const profile = useMemo(() => (base ? withBuild(base, prefs.build) : null), [base, prefs.build]);
  // Avis sur les effets : les miens (dans mon score) et le total de ma guilde
  const qc = useQueryClient();
  const fxKey = ["bis-effects", key, groupId ?? ""];
  const fxQ = useQuery({ queryKey: fxKey, enabled, staleTime: 60_000, queryFn: () => get<EffectOpinions>(`/bis/${key}/effects${groupId ? `?groupId=${groupId}` : ""}`) });
  const ratings = fxQ.data?.me ?? NO_RATINGS;
  /** Mes avis en points, à l'échelle des poids de la spé. */
  const fx = useMemo(() => effectValues(ratings, profile), [ratings, profile]);
  const [rateError, setRateError] = useState<string | null>(null);
  const saving = useRef(0), queue = useRef(Promise.resolve());
  /** Donner, changer ou retirer (null) mon avis : affiché tout de suite, remis comme avant si l'enregistrement échoue. */
  const rate = async (itemId: number, rating: EffectRating | null) => {
    const before = ratings[itemId] ?? null;
    const show = (v: EffectRating | null) => qc.setQueryData<EffectOpinions>(fxKey, d => withRating(d ?? { me: {}, guild: {} }, itemId, v, !!groupId));
    saving.current++;
    setRateError(null);
    await qc.cancelQueries({ queryKey: fxKey });
    show(rating);
    // L'un après l'autre : le dernier clic est aussi le dernier enregistré
    const sent = queue.current.then(() => put(`/bis/${key}/effects/${itemId}`, { rating }));
    queue.current = sent.then(() => {}, () => {});
    try { await sent; }
    catch (e) {
      // Un autre avis a pu être donné entre-temps : il reste
      if ((qc.getQueryData<EffectOpinions>(fxKey)?.me[itemId] ?? null) === rating) show(before);
      setRateError((e as Error).message);
    }
    finally { if (--saving.current === 0) void qc.invalidateQueries({ queryKey: ["bis-effects", key] }); }
  };
  const [whatIf, setWhatIf] = useState<number | null>(null);

  // Toucher hors équipement : talents (lien ou relevé de l'addon) et race
  const talentPart = useMemo(() => {
    const talents = talentsQ.data?.talents ?? [];
    const link = c.talentLink ? parseTalentLink(c.talentLink) : null;
    const ranks = ranksFrom(talents, { nodes: c.talentNodes ?? null, blocks: link?.ok ? link.blocks : null });
    const list = ranks ? talents.map(tt => ({ name: tt.name, rank: ranks.get(tt.id) ?? 0 })).filter(x => x.rank > 0) : [];
    const taken = hitTalents(c.cls, list, c.spec1);
    return {
      hit: taken.reduce((n, h) => n + h.hit, 0),
      label: taken.map(h => t("{name} {r}/{m} · {p} % (lu sur tes talents)", { name: h.name, r: h.rank, m: h.max, p: fmt(h.hit) })).join(", "),
    };
  }, [talentsQ.data, c.talentLink, c.talentNodes, c.cls, c.spec1]);
  const raceHit = RACE_HIT[c.race] ?? 0;
  const baseHit = whatIf ?? talentPart.hit + raceHit;
  const target = profile?.target ?? prefs.target;
  const cap = profile ? hitCap(profile, target) : 0;

  const w = weightsQ.data;
  const mode: Mode = prefs.mode ?? (w?.me ? "me" : w?.group ? "group" : "default");
  const weights = useMemo(() => w && profile ? mergeWeights(profile.weights, mode !== "default" ? w.group : null, mode === "me" ? w.me : null) : profile?.weights ?? {}, [w, mode, profile]);
  const faction = RACES[c.race]?.faction ?? null;
  const filters: BisFilters = { faction, level: 60, pvp: prefs.pvp, noBoe: !prefs.boe };
  const all = itemsQ.data?.items ?? NO_ITEMS;
  const byId = useMemo(() => new Map(all.map(it => [it.id, it])), [all]);

  // Toucher de l'objectif BiS actuel (objets de la base, chiffrés), bonus de set compris
  const objective = GEAR_SLOTS.map(s => { const id = c.gear[s]?.bisId; return id ? (byId.get(id) ?? (items[id] as { details?: ItemDetails } | undefined)) : null; });
  const objHit = gearHit(objective);
  const hitOf = (id?: number | null) => (id ? gearHit([byId.get(id) ?? (items[id] as { details?: ItemDetails } | undefined)]) : 0);
  /** Toucher qui manque encore pour un emplacement, sans compter l'objet qu'il porte. */
  const roomFor = (slot: GearSlot) => Math.max(0, cap - baseHit - (objHit - hitOf(c.gear[slot]?.bisId)));

  // Objectif actuel en objets du module (bonus de set compris) : score, sets, toucher
  const objItems = GEAR_SLOTS.map(s => { const id = c.gear[s]?.bis?.trim() ? c.gear[s]?.bisId : null; return id ? byId.get(id) ?? null : null; });
  const objKey = objItems.map(o => o?.id ?? 0).join(",");
  const objSel = useMemo(() => scoreSelection(objItems, weights, Math.max(0, cap - baseHit), fx, GEAR_SLOTS), [objKey, weights, cap, baseHit, fx]); // eslint-disable-line react-hooks/exhaustive-deps
  const objScore = objSel.total;
  // Ce que tu portes, chiffré pareil : pour le gain de chaque emplacement et le total « À gagner »
  // (un objet porté trop faible pour la liste du module vient de la base des objets)
  const worn = (slot: GearSlot): BisItem | null => {
    const id = c.gear[slot]?.curId;
    if (!id) return null;
    const it = byId.get(id), base = items[id];
    return it ?? (base ? { ...base, details: base.details ?? {}, classId: 4, subclassId: 0 } : null);
  };
  const curItems = GEAR_SLOTS.map(worn);
  const curKey = curItems.map(o => o?.id ?? 0).join(",");
  const curScore = useMemo(() => scoreSelection(curItems, weights, Math.max(0, cap - baseHit), fx, GEAR_SLOTS).total, [curKey, weights, cap, baseHit, fx]); // eslint-disable-line react-hooks/exhaustive-deps
  const others = (slot: GearSlot, list: (BisItem | null)[]) => GEAR_SLOTS.filter(s => s !== slot).map(s => list[GEAR_SLOTS.indexOf(s)]);
  /** Score d'un objet dans un emplacement (bonus de set compris avec le reste de l'objectif) ; null : objet inconnu du module. */
  const slotScore = (slot: GearSlot, it: BisItem | null | undefined) => {
    if (!profile || !it) return null;
    const open = { ...filters, includeUnobtainable: true, pvp: "all" as const, noBoe: false, faction: null };
    return rankAll([it], slot, profile, weights, roomFor(slot), open, others(slot, objItems), fx)[0]?.score ?? scoreItem(it, weights, roomFor(slot), fx, slot);
  };
  /** Un emplacement de l'objectif : l'objet visé, celui porté, leurs scores, et ce que l'objectif apporte. */
  const goalOf = (slot: GearSlot) => {
    const g = c.gear[slot] ?? {};
    const item = g.bis?.trim() && g.bisId ? byId.get(g.bisId) : undefined;
    const got = !!g.got || (!!item && g.curId === item.id);
    const score = slotScore(slot, item);
    const mine = worn(slot);
    const from = mine ? slotScore(slot, mine)?.total ?? 0 : 0;
    // Porté saisi à la main (hors base) : rien à comparer
    const blind = !!g.cur?.trim() && !mine;
    /** Effet que le joueur n'a pas encore jugé : « effet » à la place du gain. */
    const unjudged = !!item && hasEffect(item) && ratings[item.id] === undefined;
    return { item, got, score, from, blind, unjudged, gain: score && !got && !blind && !unjudged ? Math.round(score.total - from) : 0 };
  };
  return {
    objScore, profile, ready: enabled && itemsQ.isSuccess, loading: enabled && itemsQ.isPending, all, byId, weights, weightsData: w, mode, prefs, setPrefs, target,
    filters, cap, baseHit, talentPart, raceHit, whatIf, setWhatIf, objHit, roomFor, enchants: enchQ.data?.slots ?? {},
    /** Toutes les options d'un emplacement, de la plus forte à la moins forte (effets jugés compris). */
    rank: (slot: GearSlot) => (profile ? rankAll(all, slot, profile, weights, roomFor(slot), filters, others(slot, objItems), fx) : []),
    propose: (): BisProposal | null => {
      if (!profile) return null;
      const fixed: Partial<Record<GearSlot, BisItem>> = {};
      for (const s of GEAR_SLOTS) { const g = c.gear[s]; const it = g?.got && g.bisId ? byId.get(g.bisId) : undefined; if (it) fixed[s] = it; }
      return proposeBis(all, profile, weights, { hitHave: baseHit, hitCap: cap, filters, fixed, fx });
    },
    curScore, slotScore, goalOf, ratings, guildRatings: fxQ.data?.guild ?? {}, inGuild: !!groupId, rate, rateError,
  };
}
export type BisState = ReturnType<typeof useBis>;

/* ---------- Proposer la BiS : aperçu puis valider ---------- */

export function BisProposalDialog({ bis, c, onApply, onClose }: {
  bis: BisState; c: Character; onApply: (gear: Record<string, GearEntry>) => void; onClose: () => void;
}) {
  const id = useId();
  // Calculée une fois à l'ouverture : cocher ou décocher une ligne ne relance pas le calcul
  const [proposal] = useState(() => bis.propose());
  const rows = useMemo(() => GEAR_SLOTS.flatMap(s => {
    const p = proposal?.slots[s];
    if (!p) return [];
    const g = c.gear[s] ?? {};
    return [{ slot: s, item: p.item, score: p.score, same: g.bisId === p.item.id, curName: g.bis?.trim() || "" }];
  }), [proposal, c.gear]);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const changes = rows.filter(r => !r.same && !off[r.slot]);
  const apply = () => {
    const gear = { ...c.gear };
    for (const r of changes) {
      const g = gear[r.slot] ?? {};
      gear[r.slot] = { ...g, bis: r.item.name, bisId: r.item.id, bisQ: r.item.quality, got: !!g.curId && g.curId === r.item.id };
    }
    // Deux mains proposée : l'objectif de la main gauche se vide
    const mh = changes.find(r => r.slot === "Main Hand");
    if (mh && mh.item.inventoryType === 17 && gear["Off Hand"]?.bis) gear["Off Hand"] = { ...gear["Off Hand"], bis: "", bisId: null, bisQ: null, got: false };
    onApply(gear);
    onClose();
  };
  return (
    <Modal label={`${id}-h`} onClose={onClose} className="bis-dlg">
      <DialogHead id={`${id}-h`} title={t("Proposer la BiS")} onClose={onClose}
        sub={proposal && !bis.cap ? t("Score {s}", { s: fmt(proposal.total) }) : proposal ? t("Toucher de la BiS : {p} % sur {cap} % · score {s}", { p: fmt(Math.min(proposal.totalHit, bis.cap)), cap: bis.cap, s: fmt(proposal.total) }) : undefined} />
      {!rows.length ? <p className="hint">{t("Aucun objet obtenable à proposer pour l'instant.")}</p> : (
        <ul className="bis-plist">
          {rows.map(r => (
            <li key={r.slot} className={r.same ? "same" : ""}>
              <label>
                <input type="checkbox" disabled={r.same} checked={!r.same && !off[r.slot]} onChange={e => setOff(o => ({ ...o, [r.slot]: !e.target.checked }))} />
                <span className="bis-pslot">{slotName(r.slot)}</span>
                <ItemIcon item={r.item} size={32} />
                <span className="bis-pname"><span className={`q${r.item.quality}`}>{r.item.name}</span>
                  <small>{r.same ? t("déjà ton objectif") : r.curName ? t("remplace {name}", { name: r.curName }) : t("emplacement vide")}{r.score.hit > 0 ? ` · ${t("+{p} % toucher", { p: fmt(r.score.hit) })}` : ""}</small></span>
                <span className="num">{fmt(r.score.total)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {!!proposal?.sets.length && (
        <div className="bis-sets">
          {proposal.sets.map(st => (
            <p key={st.id}><b>{t("{set} {have}/{total}", { set: st.name, have: st.have, total: st.total })}</b>
              {st.unlocked.length ? ` · ${st.unlocked.map(b => `(${b.n}) ${b.stats ? b.text : t("{text} (non chiffré)", { text: b.text })}`).join(" · ")}` : ""}</p>
          ))}
        </div>
      )}
      <p className="hint">{t("Les objectifs déjà obtenus restent en place. Un objet à effet n'est proposé que si tu l'as jugé « Utile » ou « Très utile ».")}</p>
      <div className="row end">
        <button type="button" className="btn ghost" onClick={onClose}>{t("Annuler")}</button>
        <button type="button" className="btn primary" disabled={!changes.length} onClick={apply}>
          {changes.length ? tn(changes.length, "Appliquer {n} changement", "Appliquer {n} changements") : t("Rien à changer")}</button>
      </div>
    </Modal>
  );
}

/* ---------- Poids ---------- */

const WEIGHT_LABELS: Record<WeightKey, string> = {
  str: N("Force (1 point)"), agi: N("Agilité (1 point)"), sta: N("Endurance"), int: N("Intelligence"), spi: N("Esprit"),
  ap: N("Puissance d'attaque"), rap: N("Puissance d'attaque à distance"), fap: N("Puissance d'attaque en félin et en ours"),
  sp: N("Dégâts des sorts"), heal: N("Soins"), fire: N("Dégâts de Feu"), frost: N("Dégâts de Givre"), arcane: N("Dégâts des Arcanes"),
  shadow: N("Dégâts d'Ombre"), nature: N("Dégâts de Nature"), holy: N("Dégâts du Sacré"),
  hit: N("Toucher (1 %, jusqu'au cap)"), hit2: N("Toucher au-delà du cap, coups blancs (1 %)"), crit: N("Critique (1 %)"), haste: N("Hâte (1 point)"),
  exp: N("Expertise (1 point)"), arp: N("Pénétration d'armure"), spen: N("Pénétration des sorts"), mp5: N("Mana toutes les 5 s"),
  wdps: N("DPS de l'arme (1 point)"), odps: N("DPS de la main gauche (1 point)"), rdps: N("DPS de l'arme à distance (1 point)"),
  armor: N("Armure"), def: N("Défense"), dodge: N("Esquive"), parry: N("Parade"), block: N("Blocage"), bv: N("Valeur de blocage"), hp5: N("Vie toutes les 5 s"),
};
/** Un poids : deux décimales, trois sous 0,1 (l'armure compte par centaines). */
const fmtWeight = (n: number) => n.toLocaleString(getLang() === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: Math.abs(n) < 0.1 ? 3 : 2 });

/** D'où viennent les poids par défaut de la spé, et s'il n'y a pas de simulation pour elle. */
function WeightsOrigin({ s }: { s: WeightsSource }) {
  const day = new Date(`${s.date}T12:00:00`).toLocaleDateString(getLang() === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const link = <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a>, what = s.what[getLang() === "en" ? "en" : "fr"];
  return (
    <p className={`hint${s.kind === "close" ? " t-warn" : ""}`}>
      {s.kind === "wowsims" ? tx("Poids par défaut : {site}, {what} ({day}).", { site: link, what, day })
        : s.kind === "engine" ? tx("Poids par défaut : mesurés avec le moteur de WowSims par {site}, {what} ({day}).", { site: link, what, day })
          : tx("Poids par défaut approchés : {what} ({site}, {day}).", { site: link, what, day })}</p>
  );
}

export function BisWeightsDialog({ bis, c, onClose }: { bis: BisState; c: Character; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const w = bis.weightsData, defaults = bis.profile!.weights;
  const [tab, setTab] = useState<"me" | "group">("me");
  const base = tab === "me" ? w?.me : w?.group;
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(base ?? {}).map(([k, v]) => [k, String(v).replace(".", ",")])));
  const [pawn, setPawn] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  // Les caractéristiques qui comptent pour la spé, celles déjà réglées ou importées ; les autres à la demande
  const keys = WEIGHT_KEYS.filter(k => all || defaults[k] !== undefined || w?.group?.[k] !== undefined || w?.me?.[k] !== undefined || draft[k] !== undefined);
  const switchTab = (k: "me" | "group") => {
    setTab(k); setMsg(null);
    const src = k === "me" ? w?.me : w?.group;
    setDraft(Object.fromEntries(Object.entries(src ?? {}).map(([kk, v]) => [kk, String(v).replace(".", ",")])));
  };
  const parsed = (): Weights | null => {
    const out: Weights = {};
    for (const [k, v] of Object.entries(draft)) {
      if (!v.trim()) continue;
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n)) return null;
      out[k as WeightKey] = n;
    }
    return out;
  };
  const doImport = () => {
    const r = parseWeightsImport(pawn);
    if (!r.ok) { setMsg({ tone: "bad", text: t(r.error) }); return; }
    setDraft(d => ({ ...d, ...Object.fromEntries(Object.entries(r.weights).map(([k, v]) => [k, String(v).replace(".", ",")])) }));
    setMsg({ tone: "ok", text: tn(Object.keys(r.weights).length, "{n} caractéristique reconnue", "{n} caractéristiques reconnues") });
  };
  const save = async (weights: Weights | null) => {
    setBusy(true); setMsg(null);
    try {
      const key = bis.profile!.key;
      await put(tab === "me" ? `/bis/${key}/weights/me` : `/bis/${key}/weights/group/${c.group!.id}`, { weights: weights && Object.keys(weights).length ? weights : null });
      await qc.invalidateQueries({ queryKey: ["bis-weights", key] });
      bis.setPrefs({ mode: tab === "me" ? (weights ? "me" : null) : bis.prefs.mode });
      setMsg({ tone: "ok", text: weights ? t("Poids enregistrés") : t("Poids remis à zéro") });
    } catch (e) { setMsg({ tone: "bad", text: (e as Error).message }); } finally { setBusy(false); }
  };
  const p = parsed();
  return (
    <Modal label={`${id}-h`} onClose={onClose} className="bis-dlg">
      <DialogHead id={`${id}-h`} title={t("Poids · {spec}", { spec: c.spec1 })} onClose={onClose} />
      <div className="bis-top">
        <span id={`${id}-use`}>{t("J'utilise")}</span>
        <div className="seg eq" role="group" aria-labelledby={`${id}-use`}>
          {(["default", "group", "me"] as Mode[]).map(m => (
            <button key={m} type="button" className={bis.mode === m ? "on" : ""} aria-pressed={bis.mode === m}
              disabled={(m === "group" && !w?.group) || (m === "me" && !w?.me)} onClick={() => bis.setPrefs({ mode: m })}>
              {m === "default" ? t("Défaut") : m === "group" ? t("Guilde") : t("Les miens")}</button>
          ))}
        </div>
        {w?.canEditGroup && <>
          <span className="grow1" />
          <div className="seg eq" role="group" aria-label={t("Poids à modifier")}>
            <button type="button" className={tab === "me" ? "on" : ""} aria-pressed={tab === "me"} onClick={() => switchTab("me")}>{t("Modifier les miens")}</button>
            <button type="button" className={tab === "group" ? "on" : ""} aria-pressed={tab === "group"} onClick={() => switchTab("group")}>{t("Modifier ceux de la guilde")}</button>
          </div>
        </>}
      </div>
      <WeightsOrigin s={bis.profile!.source} />
      <table className="bis-wtable">
        <thead><tr><th>{t("Caractéristique")}</th><th>{t("Défaut")}</th><th>{t("Guilde")}</th><th>{tab === "me" ? t("Les miens") : t("Guilde (modifier)")}</th></tr></thead>
        <tbody>
          {keys.map(k => (
            <tr key={k}>
              <td>{t(WEIGHT_LABELS[k])}</td>
              <td className="num">{defaults[k] !== undefined ? fmtWeight(defaults[k]!) : "—"}</td>
              <td className="num">{w?.group?.[k] !== undefined ? fmtWeight(w.group[k]!) : "—"}</td>
              <td><input aria-label={t(WEIGHT_LABELS[k])} inputMode="decimal" value={draft[k] ?? ""} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {keys.length < WEIGHT_KEYS.length && <p><button type="button" className="link" onClick={() => setAll(true)}>{t("Voir toutes les caractéristiques")}</button></p>}
      <label className="ic-lab" htmlFor={`${id}-pawn`}>{t("Importer depuis un site de simulation")}</label>
      <textarea id={`${id}-pawn`} className="bis-pawn" rows={3} placeholder={'( Pawn: v1: "Feral": Agility=2.1, Strength=2, HitPercent=20 )'} value={pawn} onChange={e => setPawn(e.target.value)} />
      {msg && <p className={msg.tone === "ok" ? "t-ok" : "t-bad"} role="status">{msg.text}</p>}
      {!p && <p className="t-bad" role="status">{t("Un poids n'est pas un nombre.")}</p>}
      <div className="row between">
        <button type="button" className="btn sm" onClick={doImport} disabled={!pawn.trim()}>{t("Importer")}</button>
        <span className="grow1" />
        <button type="button" className="btn ghost sm" disabled={busy} onClick={() => save(null)}>{tab === "me" ? t("Revenir à la guilde") : t("Revenir aux valeurs par défaut")}</button>
        <button type="button" className="btn primary sm" disabled={busy || !p} onClick={() => p && save(p)}>{tab === "me" ? t("Enregistrer mes poids") : t("Enregistrer pour la guilde")}</button>
      </div>
    </Modal>
  );
}

/* ---------- Correction d'un objet (admins du site) ---------- */

export function useSiteAdmin() {
  const me = useMe();
  return !!me.data?.user?.siteAdmin;
}

/** Bascule « non obtenable » d'un objet (admin du site), depuis la fenêtre de choix. */
export async function toggleUnobtainable(profileKey: string, it: BisItem, qc: ReturnType<typeof useQueryClient>) {
  await put(`/bis/items/${it.id}`, { unobtainable: !it.unobtainable });
  await qc.invalidateQueries({ queryKey: ["bis-items", profileKey] });
}
