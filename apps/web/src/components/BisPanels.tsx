import { buildChoices, DEFAULT_BUILD, GEAR_SLOTS, hitCap, isPvp, setBonusPoints, sourceLabel, type BisItem, type GearSlot, type HitTarget, type SetProgress } from "@forever/game-data";
import { useId, useMemo, useState } from "react";
import type { Character } from "../api";
import { slotName } from "../gearSlots";
import { getLang, t, tn } from "../i18n";
import { fmt, sourceKnown, type BisState, type EnchantView } from "./Bis";
import { ItemIcon } from "./ItemTooltip";

/**
 * Autour de la fiche d'équipement (refonte du 24/12) : le bandeau de 48 px, les réglages repliés, l'avancement du set sous
 * les emplacements de gauche, puis en bas « Où aller » et « Enchantements ».
 */

/* ---------- Bandeau ---------- */

export interface StripData { label: string; value: string; /** Morceaux de la barre, en % de sa largeur. */ parts: { pct: number; tone?: "alt" }[]; note: string; tone?: "warn" | "ok" }

export function SheetStrip({ d }: { d: StripData }) {
  return (
    <div className="gs-strip" role="group" aria-label={d.label}>
      <span className="gs-sv">{d.label} <b className="num">{d.value}</b></span>
      <span className="gs-bar" aria-hidden="true">{d.parts.map((p, i) => <i key={i} className={p.tone} style={{ width: `${Math.max(0, Math.min(100, p.pct))}%` }} />)}</span>
      <span className={`gs-sn${d.tone ? ` t-${d.tone}` : ""}`} title={d.note}>{d.note}</span>
    </div>
  );
}

/** Bandeau du toucher : ce que donnent les talents (ou « et si »), puis l'objectif, sur le cap de la cible. */
export function hitStrip(bis: BisState): StripData {
  const total = bis.baseHit + bis.objHit, miss = Math.max(0, bis.cap - total);
  const from = bis.whatIf != null ? t("et si : {p} %", { p: fmt(bis.whatIf) })
    : [bis.talentPart.label, bis.raceHit > 0 && t("Race {p} %", { p: fmt(bis.raceHit) })].filter(Boolean).join(", ");
  return {
    label: bis.target === "raid" ? t("Toucher, boss de raid") : t("Toucher, boss de donjon"),
    value: t("{a} / {b} %", { a: fmt(total), b: bis.cap }),
    parts: [{ pct: (bis.baseHit / bis.cap) * 100 }, { pct: (Math.min(bis.objHit, Math.max(0, bis.cap - bis.baseHit)) / bis.cap) * 100, tone: "alt" }],
    note: [miss > 0 ? t("il manque {p} %", { p: fmt(miss) })
      : bis.weights.hit2 ? t("cap atteint : le toucher en plus ne compte que pour les coups blancs") : t("cap atteint : le toucher en plus ne compte plus"), from].filter(Boolean).join(" · "),
    tone: miss > 0 ? "warn" : "ok",
  };
}

/* ---------- Réglages ---------- */

export function BisSettings({ bis, onWeights }: { bis: BisState; onWeights: () => void }) {
  const id = useId();
  const builds = buildChoices(bis.profile!);
  const modeLabel = bis.mode === "me" ? t("Poids : les miens") : bis.mode === "group" ? t("Poids : la guilde") : t("Poids : défaut");
  return (
    <div className="gs-set" role="group" aria-label={t("Réglages de la BiS")}>
      {bis.cap > 0 && <span className="gs-opt"><span id={`${id}-tg`}>{t("Cible")}</span>
        <span className="seg eq" role="group" aria-labelledby={`${id}-tg`}>
          {(["raid", "dungeon"] as HitTarget[]).map(k => (
            <button key={k} type="button" className={bis.target === k ? "on" : ""} aria-pressed={bis.target === k} disabled={!!bis.profile!.target && bis.target !== k} onClick={() => bis.setPrefs({ target: k })}>
              {k === "raid" ? t("Boss de raid · {p} %", { p: hitCap(bis.profile!, k) }) : t("Donjon · {p} %", { p: hitCap(bis.profile!, k) })}</button>
          ))}
        </span></span>}
      {builds.length > 0 && <span className="gs-opt"><label htmlFor={`${id}-bd`}>{t("Montage")}</label>
        {/* Un montage choisi s'applique tout de suite : on repasse aux poids par défaut, les miens et ceux de la guilde restent enregistrés */}
        <select id={`${id}-bd`} value={builds.some(b => b.key === bis.prefs.build) ? bis.prefs.build! : DEFAULT_BUILD}
          onChange={e => bis.setPrefs({ build: e.target.value === DEFAULT_BUILD ? null : e.target.value, mode: "default" })}>
          {builds.map(b => <option key={b.key} value={b.key}>{b.name[getLang() === "en" ? "en" : "fr"]}</option>)}
        </select></span>}
      <span className="gs-opt"><label htmlFor={`${id}-pvp`}>{t("Objets JcJ")}</label>
        <select id={`${id}-pvp`} value={String(bis.prefs.pvp)} onChange={e => bis.setPrefs({ pvp: e.target.value === "all" || e.target.value === "none" ? e.target.value : Number(e.target.value) })}>
          <option value="all">{t("Tous les rangs")}</option>
          <option value="none">{t("Aucun")}</option>
          {[6, 8, 10, 12, 13, 14].map(r => <option key={r} value={r}>{t("Jusqu'au rang {n}", { n: r })}</option>)}
        </select></span>
      <label className="gs-opt"><input type="checkbox" checked={bis.prefs.boe} onChange={e => bis.setPrefs({ boe: e.target.checked })} /> {t("Objets BoE")}</label>
      {bis.cap > 0 && <span className="gs-opt"><label htmlFor={`${id}-wi`}>{t("Et si… (talents, race, buffs)")}</label>
        <input id={`${id}-wi`} type="range" min={0} max={bis.cap} step={0.5} value={bis.baseHit} onChange={e => bis.setWhatIf(Number(e.target.value))} />
        <span className="num">{fmt(bis.baseHit)} %</span>
        {bis.whatIf != null && <button type="button" className="link" onClick={() => bis.setWhatIf(null)}>{t("Revenir à mes talents")}</button>}</span>}
      <button type="button" className="btn" onClick={onWeights}>{modeLabel}</button>
      {bis.filters.faction && <span className="gs-opt">{t("Objets de la faction : {f}", { f: bis.filters.faction })}</span>}
    </div>
  );
}

/* ---------- Avancement du set ---------- */

/** Place fixe sous les 6 emplacements de gauche : le set le plus avancé et son prochain bonus ; « + 1 autre » passe au suivant. */
export function SheetSets({ sets }: { sets: SetProgress[] }) {
  const [i, setI] = useState(0);
  const list = useMemo(() => [...sets].sort((a, b) => b.have - a.have || a.name.localeCompare(b.name)), [sets]);
  const st = list[i % Math.max(1, list.length)];
  if (!st) return <div className="gs-sets none" aria-hidden="true" />;
  const last = st.unlocked[st.unlocked.length - 1];
  const line = st.next ? t("Prochain bonus ({n}) : {text}", { n: st.next.n, text: st.next.text }) : last ? t("Bonus ({n}) : {text}", { n: last.n, text: last.text }) : "";
  return (
    <div className="gs-sets" role="group" aria-label={t("Set : {name}", { name: st.name })}>
      <div className="gs-setn"><b className="cut">{st.name}</b>
        {list.length > 1 && <button type="button" className="link" aria-label={t("Voir le set suivant")} onClick={() => setI(n => (n + 1) % list.length)}>{tn(list.length - 1, "+ {n} autre", "+ {n} autres")}</button>}
        <b className="num">{st.have}/{st.total}</b></div>
      <div className="gs-pips" aria-hidden="true">{Array.from({ length: st.total }, (_, k) => <i key={k} className={k < st.have ? "on" : ""} />)}</div>
      <p title={line}>{line}</p>
    </div>
  );
}
/** Ce que vaut un bonus de set avec tes poids : points, toucher, ou « effet » (non chiffré). */
export function bonusLabel(b: SetProgress["unlocked"][number], bis: BisState) {
  if (!b.stats) return t("effet");
  if (b.stats.hit) return t("+{p} % toucher", { p: fmt(b.stats.hit) });
  const v = setBonusPoints(b, bis.weights);
  return v > 0 ? `+${fmt(v)}` : "0";
}

/* ---------- Bas de page ---------- */

export function BisTabs({ bis, c, onPick }: { bis: BisState; c: Character; onPick: (slot: GearSlot) => void }) {
  const [tab, setTab] = useState<"go" | "ench">("go");
  const goals = GEAR_SLOTS.filter(s => c.gear[s]?.bis?.trim());
  // Objectif saisi à la main, ou hors du module : listé aussi, sans provenance
  const missing = goals.flatMap((s): Missing[] => {
    const g = bis.goalOf(s), e = c.gear[s]!;
    return g.got ? [] : [{ slot: s, item: g.item, name: g.item?.name ?? e.bis!.trim(), quality: g.item?.quality ?? e.bisQ ?? 1, gain: g.gain, unjudged: g.unjudged }];
  });
  const rows = goals.flatMap(s => { const e = bis.enchants[s]; return e ? [{ slot: s, e }] : []; });
  return (
    <section className="gs-more" aria-label={t("Où aller et enchantements")}>
      <div className="seg vw" role="group" aria-label={t("Afficher")}>
        <button type="button" className={tab === "go" ? "on" : ""} aria-pressed={tab === "go"} onClick={() => setTab("go")}>{t("Où aller")} <small>{missing.length}</small></button>
        <button type="button" className={tab === "ench" ? "on" : ""} aria-pressed={tab === "ench"} onClick={() => setTab("ench")}>{t("Enchantements")} <small>{rows.length}</small></button>
      </div>
      {!goals.length ? <p className="hint">{t("Choisis d'abord un objectif : clique sur un emplacement, ou sur « Proposer la BiS ».")}</p>
        : tab === "go" ? <BisPlaces list={missing} onPick={onPick} /> : <BisEnchants rows={rows} />}
    </section>
  );
}

interface Missing { slot: GearSlot; item?: BisItem; name: string; quality: number; gain: number; unjudged: boolean }

/** Où se trouve un objet : le lieu quand il est connu (donjon, raid, zone), sinon JcJ, Artisanat, Réputation, Vendeurs… */
function placeOf(it: BisItem | undefined): { key: string; sub: string } {
  if (!it || !sourceKnown(it)) return { key: "", sub: "" };
  if (isPvp(it)) return { key: t("JcJ"), sub: it.pvpRank ? t("rang {n}", { n: it.pvpRank }) : "" };
  const s = it.source!;
  /** Le reste de la provenance, sans le lieu déjà en titre ; vide si elle ne dit rien de plus que sa sorte. */
  const rest = (where?: string) => (s.npc || s.faction || s.profession || s.cost || where ? sourceLabel({ ...s, where, token: undefined }, getLang()) : "");
  if (s.kind === "craft") return { key: t("Artisanat"), sub: rest(s.where) };
  if (s.kind === "reputation") return { key: t("Réputation"), sub: rest(s.where) };
  if (s.where) return { key: s.where, sub: s.kind === "quest" && s.npc ? t("quête {name}", { name: s.npc }) : rest() };
  const label = { quest: t("Quêtes"), vendor: t("Vendeurs"), world: t("Butin du monde"), raid: t("Raids"), drop: t("Butin"), pvp: t("JcJ"), other: t("Autres") }[s.kind];
  return { key: label, sub: rest() };
}

function BisPlaces({ list, onPick }: { list: Missing[]; onPick: (slot: GearSlot) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, { items: (Missing & { sub: string })[]; gain: number }>();
    for (const x of list) {
      const { key, sub } = placeOf(x.item);
      const g = m.get(key) ?? { items: [], gain: 0 };
      g.items.push({ ...x, sub }); g.gain += Math.max(0, x.gain);
      m.set(key, g);
    }
    for (const g of m.values()) g.items.sort((a, b) => b.gain - a.gain);
    // Du plus gros gain au plus petit ; ce dont on ne connaît pas la provenance à la fin
    return [...m.entries()].sort(([ka, a], [kb, b]) => Number(!ka) - Number(!kb) || b.gain - a.gain || ka.localeCompare(kb));
  }, [list]);
  if (!list.length) return <p className="hint">{t("Tu as tous tes objectifs : rien à aller chercher.")}</p>;
  return (
    <ul className="gs-cards">
      {groups.map(([key, g]) => (
        <li key={key || "?"}>
          <div className="gs-ch"><b className={key ? "" : "t-warn"}>{key || t("Provenance inconnue")}</b><span className="num t-ok">{g.gain > 0 ? `+${g.gain}` : ""}</span></div>
          {g.items.map(x => (
            <div key={x.slot} className="gs-ci">
              <button type="button" className={`link q${x.quality}`} title={t("Voir le détail : {slot}", { slot: slotName(x.slot) })} onClick={() => onPick(x.slot)}>{x.name}</button>
              <span> · {x.sub || slotName(x.slot)}</span>{g.items.length > 1 && x.gain > 0 && <> · <span className="num">+{x.gain}</span></>}{x.unjudged && <span> · {t("effet")}</span>}
            </div>
          ))}
          {!key && <p className="hint">{t("Elle est recherchée chaque semaine.")}</p>}
        </li>
      ))}
    </ul>
  );
}

function BisEnchants({ rows }: { rows: { slot: GearSlot; e: { best: EnchantView; cheaper: EnchantView | null } }[] }) {
  const en = getLang() === "en";
  const [copied, setCopied] = useState(false);
  const shopping = useMemo(() => {
    const m = new Map<number, { n: number; item: EnchantView["reagents"][number]["item"] }>();
    for (const r of rows) {
      const best = r.e.best;
      if (best.recipe) for (const g of best.reagents) { const cur = m.get(g.item.id); m.set(g.item.id, { n: (cur?.n ?? 0) + g.n, item: g.item }); }
      else if (best.item) { const cur = m.get(best.item.id); m.set(best.item.id, { n: (cur?.n ?? 0) + 1, item: best.item }); }
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.item.name.localeCompare(b.item.name));
  }, [rows]);
  if (!rows.length) return <p className="hint">{t("Aucun enchantement conseillé pour ces emplacements.")}</p>;
  const copy = async () => {
    const text = shopping.map(s => `${s.n} × ${s.item.name}`).join("\n");
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* presse-papiers refusé */ }
  };
  return (
    <>
      <ul className="gs-cards">
        {rows.map(({ slot, e }) => (
          <li key={slot} className="gs-en">
            <ItemIcon item={e.best.item ?? { quality: 1, inventoryType: 0, details: {} }} size={28} />
            <div><b>{slotName(slot)}</b><span className="t-ench">{en ? e.best.en : e.best.fr}</span>
              {e.cheaper && <small>{t("moins cher : {name}", { name: en ? e.cheaper.en : e.cheaper.fr })}</small>}
              {!e.best.recipe && !e.best.item && <small>{t("recette pas encore dans la base")}</small>}</div>
          </li>
        ))}
      </ul>
      <div className="gs-shop" role="group" aria-label={t("Liste de courses")}>
        <b>{t("Liste de courses")}</b>
        {!shopping.length ? <span>{t("Les recettes de ces enchantements ne sont pas encore dans la base.")}</span>
          : shopping.map(s => <span key={s.item.id}><b className="num">{s.n}</b> <span className={`q${s.item.quality}`}>{s.item.name}</span></span>)}
        {!!shopping.length && <button type="button" className="btn" onClick={() => void copy()}>{copied ? t("✓ Copié") : t("Copier la liste")}</button>}
        <p className="hint">{t("Composants tirés des recettes d'Enchantement de la base, pour un enchantement par emplacement.")}</p>
      </div>
    </>
  );
}
