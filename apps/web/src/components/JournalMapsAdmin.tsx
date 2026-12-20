import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ApiError, get, put } from "../api";
import { clamp, clampView, frameFromCorners, frameFromFields, moveFrame, resizeFrame, SIDE, zoomAt, type Frame, type View } from "../journalMap";
import { t, tn, tx } from "../i18n";

/**
 * « Cartes des raids » (page des admins du site, maquette 6) : l'admin choisit un raid et une feuille, pose chaque boss sur la
 * carte (point numéroté) et trace le cadre de sa salle ; l'addon s'en sert pour sa carte et comme fond des plans de salle.
 * Points et cadres sont en millièmes de la feuille. Les changements restent en brouillon jusqu'à « Enregistrer » (un PUT par
 * boss changé) ; « Retirer » demande confirmation puis part tout de suite. Classes CSS « jm- ».
 */

interface Tile { file: number; x: number; y: number; w: number; h: number; rot?: 0 | 90 }
interface Sheet { name: string; w: number; h: number; tiles: Tile[]; present: number }
interface Place { boss: string; sheet: number; x: number; y: number; frame: Frame | null }
interface MapRaid { key: string; name: string; sheets: Sheet[]; bosses: { key: string; name: string; place: Place | null }[] }
interface MapsData { raids: MapRaid[] }
type Mode = "place" | "frame";

/** Pas d'une flèche au clavier (Maj : plus grand), en millièmes. */
const STEP = 5, BIG_STEP = 50;
/** Distance (px) à partir de laquelle un appui devient un glissé. */
const DRAG_START = 4;
const FETCH_COMMAND = "bash scripts/fetch-journal-tiles.sh";

export function JournalMapsAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["journal-maps"], queryFn: () => get<MapsData>("/journal/maps") });
  const [raidKey, setRaidKey] = useState<string | null>(null);
  const [sheetNo, setSheetNo] = useState(1);
  const [mode, setMode] = useState<Mode>("place");
  const [sel, setSel] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Place>>({});
  const [view, setView] = useState<View>({ z: 1, tx: 0, ty: 0 });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [panMode, setPanMode] = useState(false);
  /** Boss dont le point doit recevoir le focus dès qu'il est affiché (après « Poser au centre » : le bouton disparaît). */
  const [focusDot, setFocusDot] = useState<string | null>(null);
  const [savedNow, setSavedNow] = useState(false);
  const [missing, setMissing] = useState<Set<number>>(new Set());
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const dirty = Object.keys(drafts).length > 0;
  // « Déplacer la vue » n'a de sens que zoomé : il se coupe tout seul au retour à 1×
  useEffect(() => { if (view.z <= 1) setPanMode(false); }, [view.z]);
  useEffect(() => {
    if (!focusDot) return;
    const dot = document.querySelector<HTMLElement>(`.jm-dot[data-boss="${CSS.escape(focusDot)}"]`);
    if (dot) { dot.focus(); setFocusDot(null); }
  }, [focusDot, drafts]);
  // Quitter avec des changements non enregistrés : le navigateur demande confirmation (comme l'éditeur de plan)
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const raids = q.data?.raids ?? [];
  const raid = raids.find(r => r.key === raidKey) ?? raids[0];
  const sheet = raid?.sheets[sheetNo - 1] ?? raid?.sheets[0];
  const mapped = !!raid && !!sheet && raid.sheets.some(s => s.present > 0);
  const view1 = { z: 1, tx: 0, ty: 0 };
  const resetView = () => { setView(view1); setPanMode(false); };

  // Wheel : un écouteur non passif, pour que la page ne défile pas pendant le zoom
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView(v => zoomAt(v, Math.exp(-e.deltaY * 0.002), e.clientX - r.left, e.clientY - r.top, r.width, r.height));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [mapped, raidKey, sheetNo]);

  if (q.isLoading) return <section className="panel pad jm" aria-labelledby="jm-title"><h2 id="jm-title">{t("Cartes des raids")}</h2><p className="muted">{t("Chargement…")}</p></section>;
  if (!raid) return <section className="panel pad jm" aria-labelledby="jm-title"><h2 id="jm-title">{t("Cartes des raids")}</h2><div className="alert error">{t("Impossible de charger les cartes.")}</div></section>;

  const bosses = raid.bosses.map((b, i) => ({ ...b, n: i + 1, place: drafts[b.key] ?? b.place }));
  const placedCount = bosses.filter(b => b.place).length;
  const selKey = bosses.some(b => b.key === sel) ? sel! : (bosses.find(b => !b.place) ?? bosses[0])?.key;
  const cur = bosses.find(b => b.key === selKey);
  const onSheet = bosses.filter(b => b.place && b.place.sheet === sheetNo);

  /**
   * Change le brouillon d'un boss à partir de sa place actuelle (brouillon ou enregistrée) ; le boss devient le boss choisi.
   * Toute action vaut pour la feuille AFFICHÉE : un boss posé sur une autre feuille vient ici, sans son cadre (ses
   * coordonnées ne valent que sur sa feuille).
   */
  const edit = (key: string, fn: (p: Place | null) => Place) => {
    const base = bosses.find(b => b.key === key)?.place ?? null;
    setDrafts(d => ({ ...d, [key]: fn(d[key] ?? base) }));
    setSel(key);
    setSavedNow(false);
  };
  const setPoint = (key: string, x: number, y: number) => edit(key, p => ({
    boss: key, sheet: sheetNo, x: clamp(x), y: clamp(y), frame: p && p.sheet === sheetNo ? p.frame : null,
  }));
  const setFrame = (key: string, frame: Frame | null) => edit(key, p => ({ ...p!, sheet: sheetNo, frame }));

  const choose = (key: string) => {
    setSel(key);
    const p = bosses.find(b => b.key === key)?.place;
    if (p && p.sheet !== sheetNo) { setSheetNo(p.sheet); resetView(); }
  };
  const pickRaid = (key: string) => { setRaidKey(key); setSheetNo(1); setSel(null); resetView(); setMissing(new Set()); };

  /** Point de l'écran → millièmes de la feuille (la boîte du contenu suit déjà zoom et décalage). */
  const toSheet = (cx: number, cy: number) => {
    const r = inner.current!.getBoundingClientRect();
    return { x: clamp(((cx - r.left) / r.width) * SIDE), y: clamp(((cy - r.top) / r.height) * SIDE) };
  };
  /** Suit un glissé : `move` à chaque mouvement (après DRAG_START), `end(moved)` au lâcher. */
  const track = (e: ReactPointerEvent, move: (ev: PointerEvent) => void, end?: (moved: boolean) => void) => {
    const x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START) return;
      moved = true;
      move(ev);
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      end?.(moved);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  /** Déplace la vue en glissant ; sans mouvement, `onClick` (poser le boss même zoomé). */
  const pan = (e: ReactPointerEvent, onClick?: () => void) => {
    const r = outer.current!.getBoundingClientRect(), v0 = viewRef.current;
    const x0 = e.clientX, y0 = e.clientY;
    track(e, ev => setView(clampView({ ...v0, tx: v0.tx + ev.clientX - x0, ty: v0.ty + ev.clientY - y0 }, r.width, r.height)), moved => { if (!moved) onClick?.(); });
  };

  /** Appui sur le fond de la carte : poser le boss (clic) ou déplacer la vue (glissé zoomé), ou tracer le cadre (glissé). Maj : déplacer la vue. */
  const onMapDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || !cur) return;
    if (e.shiftKey || panMode) return pan(e);
    const at = toSheet(e.clientX, e.clientY);
    if (mode === "place") {
      if (viewRef.current.z > 1) return pan(e, () => setPoint(cur.key, at.x, at.y));
      return setPoint(cur.key, at.x, at.y);
    }
    // Le cadre se trace sur la feuille de son boss : posé ici d'abord
    if (!cur.place || cur.place.sheet !== sheetNo) return;
    track(e, ev => { const f = frameFromCorners(at, toSheet(ev.clientX, ev.clientY)); if (f) setFrame(cur.key, f); });
  };
  /** Glisser un point. */
  const onDotDown = (key: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    choose(key);
    track(e, ev => { const at = toSheet(ev.clientX, ev.clientY); setPoint(key, at.x, at.y); });
  };
  const onDotKey = (key: string, p: Place) => (e: ReactKeyboardEvent) => {
    // Entrée ou Espace sur le point : le clic du bouton choisit ce boss (onClick)
    const step = e.shiftKey ? BIG_STEP : STEP;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    setPoint(key, p.x + d[0], p.y + d[1]);
  };
  /** Glisser le cadre (déplacement) ou sa poignée (redimensionnement). */
  const onFrameDown = (resize: boolean) => (e: ReactPointerEvent) => {
    if (e.button !== 0 || !cur?.place?.frame) return;
    e.stopPropagation();
    const f0 = cur.place.frame, a = toSheet(e.clientX, e.clientY), key = cur.key;
    track(e, ev => {
      const b = toSheet(ev.clientX, ev.clientY);
      setFrame(key, resize ? resizeFrame(f0, b.x, b.y) : moveFrame(f0, b.x - a.x, b.y - a.y));
    });
  };
  const onHandleKey = (e: ReactKeyboardEvent) => {
    const f = cur?.place?.frame;
    if (!f || !cur) return;
    const step = e.shiftKey ? BIG_STEP : STEP;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    setFrame(cur.key, resizeFrame(f, f.x + f.w + d[0], f.y + f.h + d[1]));
  };

  const remove = async (key: string, name: string) => {
    if (saving || !window.confirm(t("Retirer {name} de la carte ? Il n'apparaîtra plus sur la carte en jeu.", { name }))) return;
    setSaving(true); setError(null);
    try {
      if (raid.bosses.find(b => b.key === key)?.place) await put(`/admin/journal/places/${encodeURIComponent(key)}`, null);
      await qc.invalidateQueries({ queryKey: ["journal-maps"] });
      setDrafts(d => Object.fromEntries(Object.entries(d).filter(([k]) => k !== key)));
    } catch (e) { setError(e instanceof ApiError ? e.message : t("Enregistrement impossible.")); }
    setSaving(false);
  };
  /**
   * Un PUT par boss changé ; ce qui échoue reste en brouillon, avec le message du serveur. La carte reste modifiable pendant
   * l'envoi : un brouillon n'est effacé que s'il vaut encore ce qui a été envoyé.
   */
  const save = async () => {
    if (saving) return;
    setSaving(true); setError(null);
    const sent = new Map<string, string>();
    let failure: string | null = null;
    for (const [key, p] of Object.entries(drafts)) {
      const body = { sheet: p.sheet, x: p.x, y: p.y, frame: p.frame };
      try { await put(`/admin/journal/places/${encodeURIComponent(key)}`, body); sent.set(key, JSON.stringify(body)); }
      catch (e) { failure = e instanceof ApiError ? e.message : t("Enregistrement impossible."); }
    }
    if (sent.size) await qc.invalidateQueries({ queryKey: ["journal-maps"] });
    setDrafts(d => Object.fromEntries(Object.entries(d).filter(([k, p]) => sent.get(k) !== JSON.stringify({ sheet: p.sheet, x: p.x, y: p.y, frame: p.frame }))));
    setError(failure);
    setSavedNow(sent.size > 0 && !failure);
    setSaving(false);
  };
  const discard = () => { setDrafts({}); setError(null); };

  const onThis = !!cur?.place && cur.place.sheet === sheetNo;
  const frame = onThis ? cur!.place!.frame : null;
  const mapLabel = t("Carte de {raid}, feuille {n}", { raid: raid.name, n: sheetNo });
  const anyPlace = raids.some(r => r.bosses.some(b => b.place));

  return (
    <section className="panel pad jm" aria-labelledby="jm-title">
      <div>
        <h2 id="jm-title">{t("Cartes des raids")}</h2>
        <p className="hint" style={{ margin: "4px 0 0" }}>{t("Pose chaque boss sur la carte de son raid et trace le cadre de sa salle. Le Journal de raid de l'addon s'en sert pour la carte et pour le fond des plans.")}</p>
      </div>
      <div className="jm-grid">
        <div className="jm-card jm-left">
          <div className="jm-segs">
            <div className="seg" role="group" aria-label={t("Raid")}>
              {raids.map(r => <button key={r.key} type="button" className={r.key === raid.key ? "on" : ""} aria-pressed={r.key === raid.key} onClick={() => pickRaid(r.key)}>{r.name}</button>)}
            </div>
            {mapped && (
              <div className="seg" role="group" aria-label={t("Feuilles de la carte")}>
                {raid.sheets.map((_, i) => <button key={i} type="button" className={i + 1 === sheetNo ? "on" : ""} aria-pressed={i + 1 === sheetNo} onClick={() => { setSheetNo(i + 1); resetView(); }}>{t("Feuille {n}", { n: i + 1 })}</button>)}
              </div>
            )}
          </div>
          {!mapped || !sheet ? (
            <div className="jm-empty">
              <p>{t("Pas de carte pour ce raid.")}</p>
              <p>{tx("Sur le serveur : {cmd} télécharge les tuiles, puis recharge cette page.", { cmd: <code>{FETCH_COMMAND}</code> })}</p>
            </div>
          ) : (
            <>
              <div ref={outer} className={`jm-map${mode === "frame" ? " draw" : ""}${view.z > 1 ? " zoomed" : ""}${panMode ? " panning" : ""}`} style={{ aspectRatio: `${sheet.w} / ${sheet.h}` }}
                role="group" aria-label={mapLabel} onPointerDown={onMapDown}>
                <div ref={inner} className="jm-inner" style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`, ["--z" as string]: view.z }}>
                  {sheet.tiles.map(tile => <TileLayer key={tile.file} tile={tile} sheet={sheet} missing={missing.has(tile.file)}
                    onMissing={() => setMissing(m => new Set(m).add(tile.file))} />)}
                  {frame && cur && (
                    <div className="jm-frame" style={{ left: `${frame.x / 10}%`, top: `${frame.y / 10}%`, width: `${frame.w / 10}%`, height: `${frame.h / 10}%` }}
                      onPointerDown={mode === "frame" ? onFrameDown(false) : undefined}>
                      <b>{t("Salle : {name}", { name: cur.name })}</b>
                      <button type="button" className="jm-handle" aria-label={t("Redimensionner le cadre de {name}", { name: cur.name })}
                        onPointerDown={onFrameDown(true)} onKeyDown={onHandleKey} tabIndex={mode === "frame" ? 0 : -1} />
                    </div>
                  )}
                  {onSheet.map(b => (
                    <button key={b.key} data-boss={b.key} type="button" className={`jm-dot${b.key === cur?.key ? " on" : ""}`} style={{ left: `${b.place!.x / 10}%`, top: `${b.place!.y / 10}%` }}
                      aria-label={t("{name} (boss {n})", { name: b.name, n: b.n })} aria-pressed={b.key === cur?.key}
                      onPointerDown={onDotDown(b.key)} onKeyDown={onDotKey(b.key, b.place!)} onClick={e => { e.stopPropagation(); choose(b.key); }}>{b.n}</button>
                  ))}
                </div>
                {view.z > 1 && (
                  <div className="jm-reset" onPointerDown={e => e.stopPropagation()}>
                    <button type="button" className={`btn sm${panMode ? " primary" : ""}`} aria-pressed={panMode} onClick={() => setPanMode(m => !m)}>{t("Déplacer la vue")}</button>
                    <button type="button" className="btn sm" onClick={resetView}>{t("Réinitialiser le zoom")}</button>
                  </div>
                )}
              </div>
              <div className="jm-modes">
                <div className="seg" role="group" aria-label={t("Que faire sur la carte")}>
                  <button type="button" className={mode === "place" ? "on" : ""} aria-pressed={mode === "place"} onClick={() => setMode("place")}>{t("Poser le boss")}</button>
                  <button type="button" className={mode === "frame" ? "on" : ""} aria-pressed={mode === "frame"} onClick={() => setMode("frame")}>{t("Tracer le cadre")}</button>
                </div>
              </div>
              {cur && (
                <fieldset className="jm-fields">
                  <legend className="sr-only">{t("Position du boss et cadre de la salle, en millièmes de la carte")}</legend>
                  {(["x", "y"] as const).map(k => (
                    <label key={k}><span>{k === "x" ? t("Boss x") : t("Boss y")}</span>
                      <input type="number" min={0} max={SIDE} step={1} value={onThis ? cur.place![k] : ""}
                        onChange={e => { const v = e.target.valueAsNumber; if (!Number.isFinite(v)) return; setPoint(cur.key, k === "x" ? v : onThis ? cur.place!.x : SIDE / 2, k === "y" ? v : onThis ? cur.place!.y : SIDE / 2); }} />
                    </label>
                  ))}
                  {!onThis && <button type="button" className="btn sm" onClick={() => { setPoint(cur.key, SIDE / 2, SIDE / 2); setFocusDot(cur.key); }}>{t("Poser au centre")}</button>}
                  {mode === "frame" && cur.place && (
                    <>
                      {(["x", "y", "w", "h"] as const).map(k => (
                        <label key={k}><span>{{ x: "x", y: "y", w: t("Largeur"), h: t("Hauteur") }[k]}</span>
                          <input type="number" min={0} max={SIDE} step={1} disabled={!frame} value={frame?.[k] ?? ""}
                            onChange={e => frame && setFrame(cur.key, frameFromFields(frame, k, e.target.valueAsNumber))} />
                        </label>
                      ))}
                      {frame
                        ? <button type="button" className="btn sm" onClick={() => setFrame(cur.key, null)}>{t("Retirer le cadre")}</button>
                        : <button type="button" className="btn sm" disabled={!onThis} onClick={() => setFrame(cur.key, { x: 250, y: 250, w: 500, h: 500 })}>{t("Ajouter un cadre")}</button>}
                    </>
                  )}
                </fieldset>
              )}
              <p className="jm-meta" role="status">
                {!cur ? "" : mode === "place" ? t("Clique sur la carte pour poser {boss}. Molette : zoom.", { boss: cur.name })
                  : onThis ? t("Glisse sur la carte pour tracer le cadre de la salle de {boss}. Molette : zoom.", { boss: cur.name })
                    : cur.place ? t("Pose d'abord {boss} sur cette feuille pour tracer son cadre.", { boss: cur.name })
                    : t("Pose d'abord {boss} sur la carte pour tracer son cadre.", { boss: cur.name })}
              </p>
              <p className="jm-meta">{t("Tuiles de la feuille : {present} sur {total} présentes sur le serveur.", { present: sheet.present, total: sheet.tiles.length })}</p>
            </>
          )}
        </div>

        <div className="jm-card jm-right">
          <h3 className="jm-title">{tn(placedCount, "Boss · {n} posé sur {total}", "Boss · {n} posés sur {total}", { total: bosses.length })}</h3>
          <div className="jm-list">
            {bosses.map(b => {
              const p = b.place;
              return (
                <div key={b.key} className={`jm-row${b.key === cur?.key ? " sel" : ""}`}>
                  <button type="button" className="jm-pick" disabled={!mapped} aria-pressed={b.key === cur?.key} onClick={() => choose(b.key)}>
                    <span className="jm-num">{b.n}</span>
                    <span className="jm-who"><b>{b.name}</b>
                      <small>{p ? (p.frame ? t("Feuille {n} · cadre tracé", { n: p.sheet }) : t("Feuille {n} · sans cadre", { n: p.sheet })) : b.key === cur?.key && mapped ? t("Clique sur la carte pour le poser") : ""}</small>
                    </span>
                  </button>
                  <span className={`jm-st ${p ? "ok" : "todo"}`}>{p ? t("Posé") : t("À poser")}</span>
                  {p && mapped ? <button type="button" className="btn sm ghost" disabled={saving} onClick={() => void remove(b.key, b.name)}>{t("Retirer")}</button> : <span />}
                </div>
              );
            })}
          </div>
          <p className="jm-note">{t("Un boss « à poser » n'apparaît pas sur la carte en jeu, et son plan garde un fond uni. Sans cadre, le plan montre toute la feuille.")}</p>
          {error && <div className="alert error" role="alert">{error}</div>}
          <footer className="jm-foot">
            <span className="jm-meta" role="status">
              {dirty ? t("Changements non enregistrés") : savedNow || anyPlace ? t("Enregistré · part dans la synchro de chaque guilde") : t("Aucune place enregistrée pour l'instant.")}
            </span>
            <span className="jm-act">
              {dirty && <button type="button" className="btn sm" disabled={saving} onClick={discard}>{t("Annuler les changements")}</button>}
              <button type="button" className="btn primary" disabled={!dirty || saving} onClick={() => void save()}>{t("Enregistrer")}</button>
            </span>
          </footer>
        </div>
      </div>
    </section>
  );
}

/**
 * Une tuile à sa place sur la feuille, en pourcentages de la feuille (donc exacts à tout zoom). `x, y, w, h` : le rectangle
 * qu'occupe l'image une fois tournée ; `rot: 90` : l'image (h de large, w de haut) est tournée d'un quart de tour dans le
 * sens horaire autour de son coin haut-gauche, posé au coin haut-DROIT du rectangle (left = x + w). Image absente : un fond
 * neutre qui occupe le rectangle (jamais la boîte tournée).
 */
function TileLayer({ tile, sheet, missing, onMissing }: { tile: Tile; sheet: Sheet; missing: boolean; onMissing: () => void }) {
  const px = (v: number) => `${(v / sheet.w) * 100}%`, py = (v: number) => `${(v / sheet.h) * 100}%`;
  if (missing) return <span className="jm-tile missing" style={{ left: px(tile.x), top: py(tile.y), width: px(tile.w), height: py(tile.h) }} aria-hidden />;
  const turned = tile.rot === 90;
  const style = turned
    ? { left: px(tile.x + tile.w), top: py(tile.y), width: px(tile.h), height: py(tile.w), transformOrigin: "0 0", transform: "rotate(90deg)" }
    : { left: px(tile.x), top: py(tile.y), width: px(tile.w), height: py(tile.h) };
  return <img className="jm-tile" style={style} src={`/api/journal/tiles/${tile.file}.png`} alt="" draggable={false} loading="lazy" onError={onMissing} />;
}
