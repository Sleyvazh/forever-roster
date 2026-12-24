import {
  classColor, copyPlan, fillPlanFromCompo, PLAN_LIMITS, PLAN_ROLES, PLAN_SIZE,
  type BossPlan as Plan, type PlanPerson, type PlanPosition, type PlanRole, type RaidPlans,
} from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ApiError, del, get, post, put } from "../api";
import { N, t, tn } from "../i18n";
import { MARKERS, MarkerIcon, markerName, PlanBackground } from "./PlanMarker";
import { UiIcon } from "./UiIcon";

/**
 * Onglet « Plan » de la fiche d'un boss des trois raids du Journal (maquette 5) : à gauche le plan de la salle et les
 * marqueurs de raid, à droite la liste des positions (nom, rôle, persos). Un marqueur se glisse sur le plan, ou se clique
 * puis se pose d'un clic (au clavier : Entrée sur le plan, flèches pour le déplacer, Suppr pour le retirer). Brouillon
 * gardé d'un onglet à l'autre jusqu'à « Enregistrer le plan », comme le plan des soins. Classes CSS « bp- ».
 */

export interface PlansData {
  plans: RaidPlans; canEdit: boolean; officer: boolean;
  raid: string | null; bosses: { key: string; name: string }[];
  people: (PlanPerson & { name: string; cls: string })[];
  characters: { id: string; name: string; cls: string }[];
}
interface PlanTemplate { id: string; name: string; positions: PlanPosition[]; updatedAt: string }

const ROLE_LABEL: Record<PlanRole, string> = { tank: N("Tanks"), melee: N("Mêlée"), ranged: N("Distance"), heal: N("Soins"), all: N("Tous") };
/** Pas d'une flèche au clavier (Maj : pas plus grand), en unités du plan (0 à 1000). */
const STEP = 20, BIG_STEP = 100;
const DRAG_START = 4;
/** Distance au boss d'un marqueur posé au clavier. */
const KEY_RADIUS = 250;

/** Brouillons par raid : gardés en changeant d'onglet ou de boss, jusqu'à l'enregistrement. */
const drafts = new Map<string, { plans: RaidPlans; base: string | null }>();
let warnOn = false;
const warnUnsaved = () => {
  if (warnOn || typeof window === "undefined") return;
  warnOn = true;
  window.addEventListener("beforeunload", e => { if (drafts.size > 0) e.preventDefault(); });
};

const clamp = (n: number) => Math.min(PLAN_SIZE, Math.max(0, Math.round(n)));
type Armed = { kind: "new" | "move"; marker: number } | null;
type Ghost = { marker: number; x: number; y: number } | null;

export const usePlans = (groupId: string, raidId: string) =>
  useQuery({ queryKey: ["plans", raidId], queryFn: () => get<PlansData>(`/groups/${groupId}/raids/${raidId}/plans`) });

export function BossPlan({ groupId, raidId, bossKey, bossName }: { groupId: string; raidId: string; bossKey: string; bossName: string }) {
  const qc = useQueryClient();
  const q = usePlans(groupId, raidId);
  const [draft, setDraftState] = useState(() => drafts.get(raidId) ?? null);
  const [armed, setArmed] = useState<Armed>(null);
  const [ghost, setGhost] = useState<Ghost>(null);
  const [error, setError] = useState<{ msg: string; conflict: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNow, setSavedNow] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);

  useEffect(() => {
    if (!armed) return;
    const off = (e: KeyboardEvent) => { if (e.key === "Escape") setArmed(null); };
    window.addEventListener("keydown", off);
    return () => window.removeEventListener("keydown", off);
  }, [armed]);

  const d = q.data;
  if (!d) return null;
  const plans = draft?.plans ?? d.plans;
  const plan: Plan = plans.bosses.find(b => b.boss === bossKey) ?? { boss: bossKey, positions: [], version: 0 };
  const edit = d.canEdit;
  const used = new Set(plan.positions.map(p => p.marker));
  const charOf = new Map(d.characters.map(c => [c.id, c]));
  const inCompo = new Set(d.people.map(p => p.characterId));

  const setDraft = (next: RaidPlans) => {
    const v = { plans: next, base: draft?.base ?? d.plans.updatedAt };
    drafts.set(raidId, v);
    warnUnsaved();
    setDraftState(v);
    setSavedNow(false);
  };
  const setPlan = (positions: PlanPosition[], boss = bossKey) => {
    const others = plans.bosses.filter(b => b.boss !== boss);
    const old = plans.bosses.find(b => b.boss === boss);
    // Les plans restent dans l'ordre du catalogue du raid
    const order = (k: string) => { const i = d.bosses.findIndex(b => b.key === k); return i < 0 ? 999 : i; };
    setDraft({ ...plans, bosses: [...others, { boss, positions, version: old?.version ?? 0 }].sort((a, b) => order(a.boss) - order(b.boss)) });
  };
  const change = (marker: number, fn: (p: PlanPosition) => PlanPosition) => setPlan(plan.positions.map(p => (p.marker === marker ? fn(p) : p)));
  /** Pose un nouveau marqueur, ou déplace un marqueur déjà posé. */
  const place = (kind: "new" | "move", marker: number, x: number, y: number) => {
    setArmed(null);
    if (kind === "move") return change(marker, p => ({ ...p, x: clamp(x), y: clamp(y) }));
    if (used.has(marker) || plan.positions.length >= PLAN_LIMITS.positions) return;
    setPlan([...plan.positions, { marker, name: markerName(marker), role: "all", x: clamp(x), y: clamp(y), characterIds: [] }]);
  };
  const remove = (marker: number) => { setArmed(null); setPlan(plan.positions.filter(p => p.marker !== marker)); };
  /** Point de l'écran → coordonnées du plan (null hors du cadre). */
  const toPlan = (clientX: number, clientY: number) => {
    const r = board.current?.getBoundingClientRect();
    if (!r || clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    return { x: ((clientX - r.left) / r.width) * PLAN_SIZE, y: ((clientY - r.top) / r.height) * PLAN_SIZE };
  };

  /** Glisser un marqueur (de la palette ou du plan) : au lâcher sur le plan, il y est posé. Sans mouvement : un clic. */
  const startDrag = (kind: "new" | "move", marker: number) => (e: ReactPointerEvent) => {
    if (!edit || e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let moving = false;
    dragged.current = false;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START) return;
      moving = true;
      ev.preventDefault();
      setGhost({ marker, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setGhost(null);
      if (!moving) return;
      // Le clic qui suit le lâcher n'arme pas le marqueur
      dragged.current = true;
      window.setTimeout(() => { dragged.current = false; }, 0);
      const at = ev.type === "pointerup" ? toPlan(ev.clientX, ev.clientY) : null;
      if (at) place(kind, marker, at.x, at.y);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const arm = (kind: "new" | "move", marker: number) => {
    if (dragged.current) { dragged.current = false; return; }
    setArmed(a => (a && a.kind === kind && a.marker === marker ? null : { kind, marker }));
  };
  const onBoardClick = (e: ReactMouseEvent) => {
    if (!armed) return;
    const at = toPlan(e.clientX, e.clientY);
    if (at) place(armed.kind, armed.marker, at.x, at.y);
  };
  const onBoardKey = (e: ReactKeyboardEvent) => {
    if (!armed || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    // Au clavier, un nouveau marqueur va autour du boss (chaque marqueur à sa place, sans cacher le boss) ; les flèches le
    // déplacent ensuite
    const cur = plan.positions.find(p => p.marker === armed.marker);
    const angle = ((armed.marker - 1) * Math.PI) / 4;
    place(armed.kind, armed.marker, cur?.x ?? PLAN_SIZE / 2 + KEY_RADIUS * Math.sin(angle), cur?.y ?? PLAN_SIZE / 2 - KEY_RADIUS * Math.cos(angle));
  };
  const onMarkerKey = (p: PlanPosition) => (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (by[e.key]) { e.preventDefault(); change(p.marker, x => ({ ...x, x: clamp(x.x + by[e.key]![0]), y: clamp(x.y + by[e.key]![1]) })); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(p.marker); }
  };

  const fill = () => {
    if (plan.positions.some(p => p.characterIds.length) && !window.confirm(t("Remplacer les joueurs des positions par ceux de la compo ?"))) return;
    setPlan(fillPlanFromCompo(plan, d.people).positions);
  };
  const copyTo = (targets: string[]) => setDraft(copyPlan(plans, bossKey, targets));
  const save = async () => {
    if (!draft) return;
    setSaving(true); setError(null);
    try {
      const r = await put<{ plans: RaidPlans }>(`/groups/${groupId}/raids/${raidId}/plans`, { plans: draft.plans, base: draft.base });
      drafts.delete(raidId);
      setDraftState(null);
      qc.setQueryData<PlansData>(["plans", raidId], x => (x ? { ...x, plans: r.plans } : x));
      setSavedNow(true);
    } catch (e) {
      setError({ msg: e instanceof ApiError ? e.message : t("Enregistrement impossible."), conflict: e instanceof ApiError && e.status === 409 });
    }
    setSaving(false);
  };
  const discard = async () => {
    drafts.delete(raidId);
    setDraftState(null);
    setError(null);
    await qc.invalidateQueries({ queryKey: ["plans", raidId] });
  };

  const options = [...d.characters].sort((a, b) => Number(inCompo.has(b.id)) - Number(inCompo.has(a.id)) || a.name.localeCompare(b.name));
  const armedHint = armed ? t("Clique sur le plan pour poser {marker} (Échap pour annuler).", { marker: markerName(armed.marker) }) : null;

  if (!edit && !plan.positions.length) return <p className="hint bp-none">{t("Pas de plan pour ce boss.")}</p>;
  return (
    <div className="bp">
      <section className="bp-card bp-left" aria-label={t("Plan de la salle")}>
        <div ref={board} className={`bp-board${armed ? " armed" : ""}`} onClick={onBoardClick} onKeyDown={onBoardKey}
          {...(edit ? { tabIndex: 0, role: "group", "aria-label": armed ? armedHint! : t("Plan de la salle") } : {})}>
          <PlanBackground bossKey={bossKey} bossName={bossName}>
            {plan.positions.map(p => {
              const style = { left: `${p.x / 10}%`, top: `${p.y / 10}%` };
              const label = t("{marker} : {name}", { marker: markerName(p.marker), name: p.name || "—" });
              return edit ? (
                <button key={p.marker} type="button" className={`bp-pin${armed?.kind === "move" && armed.marker === p.marker ? " on" : ""}`} style={style}
                  aria-label={label} aria-pressed={armed?.kind === "move" && armed.marker === p.marker}
                  onPointerDown={startDrag("move", p.marker)} onKeyDown={onMarkerKey(p)}
                  onClick={e => { e.stopPropagation(); arm("move", p.marker); }}>
                  <MarkerIcon marker={p.marker} size={28} />
                </button>
              ) : <span key={p.marker} className="bp-pin" style={style} role="img" aria-label={label}><MarkerIcon marker={p.marker} size={28} /></span>;
            })}
          </PlanBackground>
        </div>
        {edit && (
          <>
            <div className="bp-pal" role="group" aria-label={t("Marqueurs")}>
              <span>{t("Marqueurs :")}</span>
              {MARKERS.map(m => (
                <button key={m} type="button" className={`bp-pm${armed?.kind === "new" && armed.marker === m ? " on" : ""}`} disabled={used.has(m)}
                  aria-label={t("Marqueur {marker}", { marker: markerName(m) })} aria-pressed={armed?.kind === "new" && armed.marker === m}
                  title={used.has(m) ? t("Déjà sur le plan") : markerName(m)}
                  onPointerDown={startDrag("new", m)} onClick={() => arm("new", m)}>
                  <MarkerIcon marker={m} size={20} />
                </button>
              ))}
            </div>
            <p className="hint bp-help" role="status">{armedHint ?? t("Glisse un marqueur sur le plan pour créer une position, ou clique-le puis clique sur le plan. 8 positions au plus.")}</p>
          </>
        )}
      </section>

      <section className="bp-card bp-right" aria-label={t("Positions")}>
        <header className="bp-head">
          <b className="bp-title">{t("Positions · {n}", { n: plan.positions.length })}</b>
          {edit && (
            <div className="bp-tools">
              <button type="button" className="btn sm" onClick={fill} disabled={!plan.positions.length || !d.people.length}
                title={!d.people.length ? t("Personne dans la compo pour l'instant.") : undefined}>{t("Remplir d'après la compo")}</button>
              <Templates groupId={groupId} officer={d.officer} positions={plan.positions} onError={msg => setError({ msg, conflict: false })}
                apply={pos => setPlan(structuredClone(pos))} />
              <CopyTo bosses={d.bosses.filter(b => b.key !== bossKey)} onCopy={copyTo} />
            </div>
          )}
        </header>
        {error && (
          <div className="alert error" role="alert">
            {error.msg}{error.conflict && <> <button type="button" className="btn sm" onClick={() => void discard()}>{t("Recharger")}</button></>}
          </div>
        )}
        {plan.positions.length === 0 && <p className="hint">{t("Aucune position : pose un marqueur sur le plan.")}</p>}
        {plan.positions.map(p => (
          <div key={p.marker} className="bp-row">
            <MarkerIcon marker={p.marker} size={20} />
            {edit ? (
              <>
                <input type="text" className="bp-in" maxLength={PLAN_LIMITS.name} value={p.name} aria-label={t("Nom de la position {marker}", { marker: markerName(p.marker) })}
                  onChange={e => change(p.marker, x => ({ ...x, name: e.target.value }))} />
                <select className="bp-in" value={p.role} aria-label={t("Rôle de la position {marker}", { marker: markerName(p.marker) })}
                  onChange={e => change(p.marker, x => ({ ...x, role: e.target.value as PlanRole }))}>
                  {PLAN_ROLES.map(r => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
                </select>
              </>
            ) : <><b className="bp-name">{p.name || "—"}</b><span className="bp-role">{t(ROLE_LABEL[p.role])}</span></>}
            <div className="bp-who">
              {p.characterIds.map(id => {
                const c = charOf.get(id);
                const away = d.people.length > 0 && !inCompo.has(id);
                return (
                  <span key={id} className="bp-chip" style={{ color: classColor(c?.cls ?? "") }} title={away ? t("Pas dans la compo") : undefined}>
                    {c?.name ?? "?"}{away && <span className="warnmsg"> ⚠</span>}
                    {edit && <button type="button" aria-label={t("Retirer {name}", { name: c?.name ?? "" })} onClick={() => change(p.marker, x => ({ ...x, characterIds: x.characterIds.filter(y => y !== id) }))}>✕</button>}
                  </span>
                );
              })}
              {edit && p.characterIds.length < PLAN_LIMITS.characters && (
                <select className="bp-plus" value="" aria-label={t("Ajouter un joueur : {name}", { name: p.name || markerName(p.marker) })}
                  onChange={e => { const id = e.target.value; if (id) change(p.marker, x => ({ ...x, characterIds: [...x.characterIds, id] })); }}>
                  <option value="">+</option>
                  {options.filter(c => !p.characterIds.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}{d.people.length > 0 && !inCompo.has(c.id) ? t(" (pas dans la compo)") : ""}</option>)}
                </select>
              )}
            </div>
            {edit && <button type="button" className="bp-x" aria-label={t("Retirer la position {marker}", { marker: markerName(p.marker) })} onClick={() => remove(p.marker)}>✕</button>}
          </div>
        ))}
        <p className="bp-note">{t("Le plan part dans la synchro avec la fiche. En raid, le chef et les assistants le retouchent dans l'addon et l'envoient à tous, comme le plan des soins.")}</p>
        {edit && (
          <footer className="bp-foot">
            <span className="hint" role="status">
              {draft ? t("Changements non enregistrés.") : plans.updatedAt || savedNow ? t("Enregistré · envoyé à l'addon avec la synchro de la soirée") : t("Pas encore de plan pour ce raid.")}
            </span>
            <span className="bp-act">
              {draft && <button type="button" className="btn sm" onClick={() => void discard()}>{t("Annuler les changements")}</button>}
              <button type="button" className="btn gold" disabled={!draft || saving} onClick={() => void save()}>{t("Enregistrer le plan")}</button>
            </span>
          </footer>
        )}
      </section>
      {ghost && <span className="bp-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden><MarkerIcon marker={ghost.marker} size={28} /></span>}
    </div>
  );
}

/** Referme le menu déroulant (« Modèles ▾ », « Copier vers… ▾ ») après son action : il cacherait le bouton Enregistrer. */
const closeMenu = (e: ReactMouseEvent) => { const menu = e.currentTarget.closest("details"); if (menu) menu.open = false; };

/** « Modèles ▾ » : appliquer (qui peut modifier), enregistrer les positions affichées et supprimer (officiers). */
function Templates({ groupId, officer, positions, apply, onError }: {
  groupId: string; officer: boolean; positions: PlanPosition[]; apply: (p: PlanPosition[]) => void; onError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["plan-templates", groupId], queryFn: () => get<{ templates: PlanTemplate[] }>(`/groups/${groupId}/plan-templates`) });
  const [name, setName] = useState("");
  const list = q.data?.templates ?? [];
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); await qc.invalidateQueries({ queryKey: ["plan-templates", groupId] }); } catch (e) { onError(e instanceof ApiError ? e.message : t("Action impossible.")); }
  };
  const use = (x: PlanTemplate, e: ReactMouseEvent) => {
    if (positions.length && !window.confirm(t("Remplacer les positions de ce boss par le modèle « {name} » ?", { name: x.name }))) return;
    apply(x.positions);
    closeMenu(e);
  };
  const saveAs = () => void run(async () => {
    const n = name.trim();
    if (!n) return;
    if (list.some(x => x.name === n) && !window.confirm(t("Remplacer le modèle « {name} » ?", { name: n }))) return;
    await post(`/groups/${groupId}/plan-templates`, { name: n, positions });
    setName("");
  });
  const remove = (x: PlanTemplate) => void run(async () => {
    if (!window.confirm(t("Supprimer le modèle « {name} » ?", { name: x.name }))) return;
    await del(`/groups/${groupId}/plan-templates/${x.id}`);
  });
  return (
    <details className="hs-menu">
      <summary className="btn sm">{t("Modèles")} <UiIcon name="down" size={14} /></summary>
      <div className="hs-pop">
        <h4>{t("Appliquer un modèle")}</h4>
        {list.length === 0 && <p className="hint">{t("Aucun modèle pour l'instant.")}</p>}
        <ul>
          {list.map(x => (
            <li key={x.id}>
              <button type="button" className="link" onClick={e => use(x, e)}>{x.name}</button>
              {officer && <button type="button" className="hs-x" aria-label={t("Supprimer le modèle « {name} »", { name: x.name })} onClick={() => remove(x)}>✕</button>}
            </li>
          ))}
        </ul>
        {officer && (
          <>
            <h4>{t("Enregistrer comme modèle…")}</h4>
            <p className="hint">{t("Les positions seulement, sans les joueurs.")}</p>
            <div className="hs-inline">
              <input type="text" maxLength={60} value={name} placeholder={t("Onyxia, deux flancs")} aria-label={t("Nom du modèle")} onChange={e => setName(e.target.value)} />
              <button type="button" className="btn sm" disabled={!name.trim() || !positions.length} onClick={saveAs}>{t("Enregistrer")}</button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}

/** « Copier vers… ▾ » : le plan affiché, joueurs compris, recopié sur d'autres boss du raid. */
function CopyTo({ bosses, onCopy }: { bosses: { key: string; name: string }[]; onCopy: (targets: string[]) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  if (!bosses.length) return null;
  return (
    <details className="hs-menu">
      <summary className="btn sm">{t("Copier vers…")} <UiIcon name="down" size={14} /></summary>
      <div className="hs-pop">
        {bosses.map(b => (
          <label key={b.key} className="hs-check">
            <input type="checkbox" checked={picked.has(b.key)} onChange={e => {
              const next = new Set(picked);
              if (e.target.checked) next.add(b.key); else next.delete(b.key);
              setPicked(next);
            }} /> {b.name}
          </label>
        ))}
        <button type="button" className="btn sm" disabled={!picked.size} onClick={e => { onCopy([...picked]); setPicked(new Set()); closeMenu(e); }}>
          {tn(picked.size, "Copier vers 1 plan", "Copier vers {n} plans", { n: picked.size })}
        </button>
      </div>
    </details>
  );
}
