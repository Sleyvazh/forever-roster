import { activeSetBonuses, CLASSES, GEAR_SLOTS, INVTYPE_2H, withoutCurrent, type ClassName, type GearSlot } from "@forever/game-data";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { get, type Character, type GameItem, type GearEntry } from "../api";
import { GLYPH, LEFT, RIGHT, slotName, WEAPONS } from "../gearSlots";
import { getLang, t, tx } from "../i18n";
import { openSync } from "../syncPanel";
import { BisProposalDialog, BisWeightsDialog, fmt, shortSource, sourceKnown, useBis } from "./Bis";
import { BisSettings, BisTabs, hitStrip, SheetSets, SheetStrip, type StripData } from "./BisPanels";
import { DialogHead, Modal } from "./Dialog";
import { useGameVersion } from "./GameData";
import { GearDetail, type Shown } from "./GearDetail";
import { ClassIcon, SpecIcon } from "./Icons";
import { Portrait } from "./ImageUpload";
import { ItemChooser } from "./ItemChooser";
import { FloatingTip, iconUsable, ItemIcon, ItemTooltipBody, useIconFailures } from "./ItemTooltip";
import { UiIcon } from "./UiIcon";

type View = "cur" | "bis";

/** En dessous de cette largeur de fiche, le centre passe au-dessus et le détail s'ouvre en fenêtre (même seuil que styles.css). */
const NARROW = 820;

function shownFor(g: GearEntry, view: View, itemOf: (id: number) => GameItem | undefined): Shown | null {
  const name = (view === "bis" ? g.bis?.trim() || g.cur : g.cur)?.trim();
  if (!name) return null;
  const goal = view === "bis" && !!g.bis?.trim();
  const id = (goal ? g.bisId : g.curId) ?? null;
  const item = id ? itemOf(id) : undefined;
  return { name, id, quality: item?.quality ?? (goal ? g.bisQ : g.q) ?? null, item };
}

/**
 * Onglet Équipement, présenté comme la fiche de personnage du jeu (refonte du 24/12). Un seul cadre pour les deux vues, à la
 * même place au pixel près : bandeau de 48 px, emplacements de 56 px, centre de 320 × 490 px. Un clic sur un emplacement
 * ouvre son détail au centre (GearDetail), ou en fenêtre sur un petit écran ; Échap ou ✕ le ferme.
 *
 * Mes persos (`editable`) : ce que l'addon relève est en lecture, « Modifier à la main » en secours (un clic ouvre alors la
 * liste des objets de l'emplacement) ; l'objectif BiS se change toujours. Une spé qui a un profil BiS (useBis) a en plus le
 * toucher, les gains, les réglages, « Proposer la BiS », « Où aller » et les enchantements. En lecture (Guilde) : même cadre.
 */
export function Paperdoll({ c, onChange, editable }: { c: Character; onChange: (p: Partial<Character>) => void; editable: boolean }) {
  const id = useId();
  const [view, setView] = useState<View>("cur");
  const [sel, setSel] = useState<GearSlot | null>(null);
  const [pick, setPick] = useState<GearSlot | null>(null);
  const [manual, setManual] = useState(false);
  const [settings, setSettings] = useState(false);
  const [dlg, setDlg] = useState<"propose" | "weights" | null>(null);
  const [tip, setTip] = useState<{ slot: GearSlot; rect: DOMRect } | null>(null);
  const cls = CLASSES[c.cls as ClassName];
  const empty = !GEAR_SLOTS.some(s => c.gear[s]?.cur || c.gear[s]?.bis);

  const ids = [...new Set(GEAR_SLOTS.flatMap(s => [c.gear[s]?.curId, c.gear[s]?.bisId]).filter((v): v is number => !!v))].sort((a, b) => a - b);
  const v = useGameVersion();
  useIconFailures(); // réaffiche le pictogramme d'emplacement si une icône est introuvable
  const itemsQ = useQuery({
    queryKey: ["items-batch", ids.join(","), v],
    queryFn: () => get<{ items: Record<number, GameItem> }>(`/gamedata/items/batch?ids=${ids.join(",")}&v=${v}`),
    enabled: ids.length > 0,
    staleTime: 10 * 60_000,
    placeholderData: prev => prev,
  });
  const items = itemsQ.data?.items ?? {};
  // Module BiS : sa propre fiche, pour une spé qui a un profil ; chargé dès la vue Équipé (scores, bascule sans attente)
  const state = useBis(c, editable, items);
  const bis = editable && state.profile ? state : null;
  const goals = view === "bis" && !!bis;
  const itemOf = (n: number): GameItem | undefined => { const b = bis?.byId.get(n); return items[n] ?? (b && { ...b, kind: b.kind ?? "" }); };
  const shownOf = (s: GearSlot, vw = view) => shownFor(c.gear[s] ?? {}, vw, itemOf);

  /** `item` : l'objet choisi dans la liste, déjà connu (pas besoin de redemander s'il se tient à deux mains). */
  const setSlot = (slot: GearSlot, patch: Partial<GearEntry>, item?: GameItem) => {
    const gear = { ...c.gear, [slot]: { ...c.gear[slot], ...patch } };
    // Arme à deux mains équipée : la main gauche se vide, comme en jeu
    const twoHand = slot === "Main Hand" && !!patch.curId && !!c.gear["Off Hand"]?.cur;
    if (twoHand && item) {
      onChange({ gear: item.inventoryType === INVTYPE_2H ? { ...gear, "Off Hand": withoutCurrent(gear["Off Hand"])! } : gear });
      return;
    }
    onChange({ gear });
    if (twoHand) {
      void get<{ items: Record<number, GameItem> }>(`/gamedata/items/batch?ids=${patch.curId}`).then(r => {
        if (r.items[patch.curId!]?.inventoryType === INVTYPE_2H) onChange({ gear: { ...gear, "Off Hand": withoutCurrent(gear["Off Hand"])! } });
      }).catch(() => {});
    }
  };

  // Largeur de la fiche : elle dépend de la page (Mes persos, Guilde), pas seulement de l'écran
  const sheet = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth < NARROW);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Détail ou liste fermés : le focus revient sur l'emplacement, sans rouvrir son infobulle
  const quiet = useRef(false);
  const focusSlot = (slot: GearSlot | null) => requestAnimationFrame(() => {
    quiet.current = true;
    if (slot) sheet.current?.querySelector<HTMLElement>(`.gslot[data-slot="${slot}"]`)?.focus({ preventScroll: true });
    quiet.current = false;
  });
  const closeDetail = () => { focusSlot(sel); setSel(null); };
  // Échap ferme le détail au centre ; une fenêtre ouverte (liste, poids, proposition) garde le sien
  useEffect(() => {
    if (!sel || narrow || pick || dlg) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]")) closeDetail(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const openSlot = (slot: GearSlot) => {
    setTip(null);
    // Saisie à la main : la liste tout de suite ; sinon le détail, qu'un second clic referme
    if (manual && view === "cur") { setPick(slot); return; }
    setSel(s => (s === slot ? null : slot));
  };
  const swap = (to: View) => { setView(to); setPick(null); setTip(null); setSettings(false); if (to === "bis") setManual(false); };

  const got = GEAR_SLOTS.filter(s => c.gear[s]?.got).length;
  const levels = GEAR_SLOTS.map(s => shownOf(s)?.item?.itemLevel).filter((n): n is number => !!n);
  const avg = levels.length ? fmt(levels.reduce((a, b) => a + b, 0) / levels.length) : "—";
  const setKey = GEAR_SLOTS.map(s => { const it = shownOf(s); return view === "bis" && !c.gear[s]?.bis?.trim() ? "" : it?.item?.details?.set ? it.id : ""; }).join(",");
  const sets = useMemo(() => activeSetBonuses(setKey.split(",").map(n => { const it = n ? itemOf(Number(n)) : null; return it ? { id: it.id, details: it.details ?? {} } : null; })).progress, [setKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Main gauche vide sous une arme à deux mains (portée, ou visée dans la vue Objectif BiS) : dit pourquoi, comme en jeu. */
  const takenOf = (slot: GearSlot) => {
    if (slot !== "Off Hand") return false;
    const g = c.gear[slot], mh = c.gear["Main Hand"];
    if (view === "cur" ? g?.cur?.trim() : g?.bis?.trim()) return false;
    const n = view === "bis" && mh?.bis?.trim() ? mh.bisId : mh?.curId;
    return !!n && itemOf(n)?.inventoryType === INVTYPE_2H;
  };

  /** Deuxième ligne et bord d'un emplacement. */
  const lineOf = (slot: GearSlot, shown: Shown | null, taken: boolean): { text: string; tone?: "warn" | "bad"; end?: string } => {
    const g = c.gear[slot] ?? {};
    const name = slotName(slot), level = shown?.item?.itemLevel;
    if (taken) return { text: t("Prise par l'arme à deux mains") };
    if (view === "cur") return { text: level ? t("{slot} · niv. {n}", { slot: name, n: level }) : name };
    if (!g.bis?.trim()) return { text: editable ? t("Pas d'objectif : à choisir") : t("Pas d'objectif"), tone: "warn" };
    const goal = goals ? bis!.goalOf(slot) : null;
    if (goal?.got || g.got) return { text: t("{slot} · obtenu", { slot: name }) };
    const end = goal?.unjudged ? t("effet") : goal && goal.gain > 0 ? `+${goal.gain}` : undefined;
    if (!goal?.item) return { text: level ? t("{slot} · niv. {n}", { slot: name, n: level }) : name };
    if (goal.item.unobtainable) return { text: t("marqué non obtenable"), tone: "bad", end };
    if (!sourceKnown(goal.item)) return { text: t("Provenance inconnue"), tone: "warn", end };
    return { text: shortSource(goal.item)!, end };
  };

  const slotEl = (slot: GearSlot) => {
    const g = c.gear[slot] ?? {};
    const taken = takenOf(slot);
    const noGoal = view === "bis" && !g.bis?.trim();
    // Main gauche visée par une arme à deux mains : l'objet porté n'a rien à y faire
    const shown = taken ? null : shownOf(slot);
    const iconOk = iconUsable(shown?.item?.details?.icon);
    const line = lineOf(slot, shown, taken);
    const isGot = view === "bis" && goals ? bis!.goalOf(slot).got : !!g.got;
    const direct = manual && view === "cur";
    return (
      <button key={slot} type="button" className={`gslot${noGoal && !taken ? " nogoal" : ""}`} data-slot={slot}
        aria-expanded={direct || narrow ? undefined : sel === slot} aria-haspopup={direct || narrow ? "dialog" : undefined}
        aria-label={[t("{slot} : {item}", { slot: slotName(slot), item: shown ? shown.name : t("vide") }), isGot && t("BiS obtenu"), view === "bis" && line.text, line.end].filter(Boolean).join(", ")}
        onClick={() => openSlot(slot)}
        onMouseEnter={e => shown && setTip({ slot, rect: e.currentTarget.getBoundingClientRect() })} onMouseLeave={() => setTip(null)}
        onFocus={e => { if (shown && !quiet.current && e.currentTarget.matches(":focus-visible")) setTip({ slot, rect: e.currentTarget.getBoundingClientRect() }); }} onBlur={() => setTip(null)}>
        <span className={`gicon${shown ? "" : " none"}${iconOk ? " has-img" : ""}`} style={shown?.quality != null ? { ["--qc" as string]: `var(--q${shown.quality})` } : undefined}>
          {iconOk ? <ItemIcon item={shown!.item} size={42} /> : <svg aria-hidden="true"><use href={`#g-${GLYPH[slot]}`} /></svg>}
          {isGot && <span className="got" aria-hidden="true">✓</span>}
        </span>
        <span className="gtxt">
          <span className={`gname${shown?.quality != null && !noGoal ? ` q${shown.quality}` : ""}`}>{shown ? shown.name : view === "bis" ? slotName(slot) : t("Vide")}</span>
          <span className={`gmeta${line.tone ? ` t-${line.tone}` : ""}`}>{line.text}</span>
        </span>
        {line.end && <span className="gend num">{line.end}</span>}
      </button>
    );
  };

  const n = (x: number) => (bis?.ready ? Math.round(x).toLocaleString(getLang() === "en" ? "en-US" : "fr-FR") : "…");
  const gotRow: [string, string] = [t("BiS obtenus"), `${got} / ${GEAR_SLOTS.length}`];
  const totals: [string, string, boolean?][] = !bis ? [[t("Niveau d'objet moyen"), avg], gotRow]
    : view === "bis" ? [[t("Score de la BiS"), n(bis.objScore)], [t("Ton équipement"), n(bis.curScore)],
      [t("À gagner"), bis.ready && bis.objScore > bis.curScore ? `+${n(bis.objScore - bis.curScore)}` : n(0), true], gotRow]
    : [[t("Ton équipement"), n(bis.curScore)], [t("Score de la BiS"), n(bis.objScore)], [t("Niveau d'objet moyen"), avg], gotRow];
  // Soigneur : le toucher ne compte pas, le bandeau garde l'avancement
  const strip: StripData = goals && bis!.cap > 0 ? hitStrip(bis!)
    : { label: t("BiS obtenus"), value: `${got} / ${GEAR_SLOTS.length}`, parts: [{ pct: (got / GEAR_SLOTS.length) * 100 }], note: t("Niveau d'objet moyen {n}", { n: avg }) };

  const detail = (slot: GearSlot) => {
    const g = c.gear[slot] ?? {}, taken = takenOf(slot);
    return <GearDetail key={slot} slot={slot} view={view} g={g} shown={taken ? null : shownOf(slot)} taken={taken} bis={bis?.ready ? bis : undefined}
      edit={editable ? {
        onChoose: () => setPick(slot),
        onAdopt: () => setSlot(slot, { bis: g.cur ?? "", bisId: g.curId ?? null, bisQ: g.q ?? null, got: true }),
        onGot: x => setSlot(slot, { got: x }),
        onSeeGoal: () => swap("bis"),
      } : undefined} />;
  };
  /** « Où aller » : le détail de l'objet, et la fiche ramenée à l'écran. */
  const goTo = (slot: GearSlot) => { setSel(slot); if (!narrow) sheet.current?.querySelector(".doll")?.scrollIntoView({ block: "nearest" }); };

  return (
    <div className="sec">
      <div className="eqs" ref={sheet}>
      <h3 className="sr-only">{t("Équipement")}</h3>
      <div className="gs-top">
        <div className="seg vw" role="group" aria-label={t("Vue")}>
          <button type="button" className={view === "cur" ? "on" : ""} aria-pressed={view === "cur"} onClick={() => swap("cur")}><UiIcon name="worn" />{t("Équipé")}</button>
          <button type="button" className={view === "bis" ? "on" : ""} aria-pressed={view === "bis"} onClick={() => swap("bis")}><UiIcon name="star" />{t("Objectif BiS")}</button>
        </div>
        {editable && <div className="gs-acts">
          {view === "cur" ? <button type="button" className="btn" aria-pressed={manual} onClick={() => { setManual(m => !m); setSel(null); }}><UiIcon name={manual ? "check" : "edit"} />{manual ? t("Terminer la saisie") : t("Modifier à la main")}</button>
            : bis ? <>
              <button type="button" className="btn" aria-expanded={settings} aria-controls={`${id}-set`} onClick={() => setSettings(o => !o)}><UiIcon name="settings" />{t("Réglages")}</button>
              <button type="button" className="btn primary" onClick={() => setDlg("propose")} disabled={!bis.ready}><UiIcon name="star" />{t("Proposer la BiS")}</button>
            </> : <span className="btn gs-ph" aria-hidden="true" />}
        </div>}
      </div>
      {editable && empty && !c.addonSyncedAt && !manual && (
        <p className="gm-note gear-none"><i aria-hidden="true">i</i>
          <span><b>{t("Pas encore relevé")}</b> {tx("· {el}, ou", { el: <button type="button" className="link" onClick={openSync}>{t("fais ta synchro")}</button> })} <button type="button" className="link" onClick={() => { setManual(true); setView("cur"); setSel(null); }}>{t("remplis à la main ›")}</button></span></p>
      )}
      <SheetStrip d={strip} />
      {goals && settings && <div id={`${id}-set`}><BisSettings bis={bis!} onWeights={() => setDlg("weights")} /></div>}
      <div className="doll">
        <div className="dcol left">{LEFT.map(slotEl)}<SheetSets key={view} sets={sets} /></div>
        <aside className="gmid" aria-label={sel && !narrow ? t("Détail : {slot}", { slot: slotName(sel) }) : t("Résumé de l'équipement")} style={cls ? { ["--cc" as string]: cls.color } : undefined}>
          {sel && !narrow ? <>
            <div className="gd-top"><b>{slotName(sel)}</b><button type="button" className="pi-close" aria-label={t("Fermer le détail")} onClick={closeDetail}><UiIcon name="close" /></button></div>
            {detail(sel)}
          </> : <>
            <div className={`crest${c.portraitId ? " has-portrait" : ""}`} aria-hidden="true">
              <Portrait id={c.portraitId} size={104} className="round"
                fallback={c.cls ? (c.spec1 ? <SpecIcon cls={c.cls} spec={c.spec1} size={64} /> : <ClassIcon cls={c.cls} size={64} />) : "?"} />
              {c.portraitId && c.cls && <span className="crest-badge">{c.spec1 ? <SpecIcon cls={c.cls} spec={c.spec1} size={30} /> : <ClassIcon cls={c.cls} size={30} />}</span>}
            </div>
            <div className="gm-spec">{c.spec1 || c.cls || t("Spé ?")}</div>
            <dl className="gm-tot">{totals.map(([k, val, up]) => <div key={k}><dt>{k}</dt><dd className={`num${up ? " t-ok" : ""}`}>{val}</dd></div>)}</dl>
            <p>{manual && view === "cur" ? t("Clique sur un emplacement pour choisir l'objet.") : narrow ? t("Touche un emplacement pour voir son détail.") : t("Clique sur un emplacement : son détail s'affiche ici.")}</p>
          </>}
        </aside>
        <div className="dcol right">{RIGHT.map(slotEl)}</div>
        <div className="dweapons">{WEAPONS.map(slotEl)}</div>
      </div>
      {goals && bis!.ready && <BisTabs bis={bis!} c={c} onPick={goTo} />}
      </div>

      {sel && narrow && !pick && <Modal label={`${id}-d`} onClose={closeDetail} className="gdlg">
        <DialogHead id={`${id}-d`} title={slotName(sel)} sub={view === "bis" ? t("Objectif BiS") : t("Équipé")} onClose={closeDetail} />
        {detail(sel)}
      </Modal>}
      {bis && dlg === "propose" && <BisProposalDialog bis={bis} c={c} onApply={gear => onChange({ gear })} onClose={() => setDlg(null)} />}
      {bis && dlg === "weights" && <BisWeightsDialog bis={bis} c={c} onClose={() => setDlg(null)} />}
      {pick && <ItemChooser c={c} slot={pick} slotLabel={slotName(pick)} view={view} g={c.gear[pick] ?? {}} bis={goals ? bis! : undefined}
        current={c.gear[pick]?.curId ? itemOf(c.gear[pick]!.curId!) : null} onSet={(p, it) => setSlot(pick, p, it)} onClose={() => { focusSlot(pick); setPick(null); }} />}
      {tip && <ItemTip slot={tip.slot} rect={tip.rect} g={c.gear[tip.slot] ?? {}} view={view} itemOf={itemOf}
        owned={new Set(GEAR_SLOTS.map(s => shownOf(s)?.name).filter((x): x is string => !!x))} />}
    </div>
  );
}

function ItemTip({ slot, rect, g, view, itemOf, owned }: { slot: GearSlot; rect: DOMRect; g: GearEntry; view: View; itemOf: (id: number) => GameItem | undefined; owned: Set<string> }) {
  const shown = shownFor(g, view, itemOf);
  if (!shown) return null;
  const other = view === "cur" ? g.bis?.trim() : null;
  const status = g.got ? <div className="t-ok">{t("✓ BiS obtenu")}</div> : other && other !== shown.name ? <div className="t-warn">{t("Objectif : {item}", { item: other })}</div> : null;
  // Objet de la base : infobulle complète, comparée à l'objectif (vue Équipé) ou à l'objet équipé (vue BiS)
  if (shown.item) {
    const cur = g.curId ? itemOf(g.curId) : undefined, bis = g.bisId ? itemOf(g.bisId) : undefined;
    const compare = view === "cur" ? (bis && bis.id !== shown.item.id ? bis : null) : (cur && cur.id !== shown.item.id ? cur : null);
    return (
      <FloatingTip rect={rect}>
        <ItemTooltipBody item={shown.item} owned={owned} compare={compare}
          compareLabel={view === "cur" ? t("Par rapport à l'objectif BiS") : t("Gain par rapport à l'équipé")} note={status} />
      </FloatingTip>
    );
  }
  return (
    <FloatingTip rect={rect}>
      <div className={`t-name${shown.quality != null ? ` tq${shown.quality}` : ""}`}>{shown.name}</div>
      <div className="t-row">{slotName(slot)}</div>
      <div className="t-src">{t("Saisie libre (pas encore choisi dans la base)")}</div>
      {status}
    </FloatingTip>
  );
}
