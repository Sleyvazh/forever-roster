import { compOfGroup, groupInComp,
  canDispel, coverage, DISPELS, DISPELS_BY_CLASS, fillFromCompo, lineKey, planFor,
  type Dispel, type HealLine, type HealPerson, type RaidHeals,
} from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ApiError, del, get, post, put } from "../api";
import { useGameText } from "../gameText";
import { N, t, tn, tx } from "../i18n";
import { UiIcon } from "./UiIcon";

/**
 * Onglet « Soins » de la page du raid (plan des soins, addon 1.8.0, maquette site v4) : plan de base et plans propres aux
 * boss ; grille joueurs × (tanks, groupes, dissipations) + consigne ; « Autres joueurs · dissipations seulement » ; absents
 * repérés ; « Remplir d'après la compo », modèles, « Copier vers… ». Le brouillon reste d'un onglet à l'autre jusqu'à
 * « Enregistrer le plan ». Classes CSS « hs- ».
 */

export interface HealsData {
  heals: RaidHeals; canEdit: boolean; officer: boolean;
  people: HealPerson[]; others: HealPerson[]; tanks: string[]; groups: number;
  /** Raid « 2 × 10 » : plan commun aux deux compos (groupes 1-2, puis 3-4). */
  size: number; comps: number;
  instance: string | null; bosses: string[]; templates: { id: string; name: string; updatedAt: string }[];
}
type Col = { kind: "tank"; key: string } | { kind: "group"; n: number } | { kind: "dispel"; d: Dispel };

const DISPEL_NAME: Record<Dispel, string> = { magic: N("Magie"), curse: N("Malédiction"), poison: N("Poison"), disease: N("Maladie") };
const DISPEL_COLOR: Record<Dispel, string> = { magic: "#3c8cff", curse: "#a64dff", poison: "#2fb344", disease: "#b8862e" };
const dispelName = (d: Dispel) => t(DISPEL_NAME[d]);

/** Brouillons par raid : gardés en changeant d'onglet, jusqu'à l'enregistrement. */
const drafts = new Map<string, { heals: RaidHeals; base: string | null }>();
// Quitter la page avec un brouillon (même depuis un autre onglet du raid) : le navigateur demande confirmation
let warnOn = false;
const warnUnsaved = () => {
  if (warnOn || typeof window === "undefined") return;
  warnOn = true;
  window.addEventListener("beforeunload", e => { if (drafts.size > 0) e.preventDefault(); });
};

const emptyLine = (p: HealPerson, dispelOnly = false): HealLine =>
  ({ characterId: p.characterId, guest: p.guest, cls: p.cls, tanks: [], groups: [], dispels: [], note: "", dispelOnly });
const isEmptyLine = (l: HealLine) => !l.dispelOnly && !l.tanks.length && !l.groups.length && !l.dispels.length && !l.note.trim();
const has = (l: HealLine | undefined, c: Col) => !!l && (c.kind === "tank" ? l.tanks.includes(c.key) : c.kind === "group" ? l.groups.includes(c.n) : l.dispels.includes(c.d));
const tankLabel = (i: number) => (i === 0 ? t("tank principal") : t("{n}e tank", { n: i + 1 }));

export function RaidHealsPanel({ groupId, raidId }: { groupId: string; raidId: string }) {
  const qc = useQueryClient();
  const gt = useGameText();
  const q = useQuery({ queryKey: ["heals", raidId], queryFn: () => get<HealsData>(`/groups/${groupId}/raids/${raidId}/heals`) });
  const [draft, setDraftState] = useState(() => drafts.get(raidId) ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<{ msg: string; conflict: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNow, setSavedNow] = useState(false);

  const d = q.data;
  const heals = draft?.heals ?? d?.heals;
  const present = useMemo(() => new Set((d?.people ?? []).map(p => p.key)), [d]);
  if (!d || !heals) return null;

  const byKey = new Map([...d.others, ...d.people].map(p => [p.key, p]));
  const nameOf = (key: string) => byKey.get(key)?.name ?? (key.startsWith("guest:") ? key.slice(6) : "?");
  const { plan, own } = selected ? planFor(heals, selected) : { plan: heals.base, own: true };
  const edit = d.canEdit;

  const setDraft = (next: RaidHeals) => {
    const v = { heals: next, base: draft?.base ?? d.heals.updatedAt };
    drafts.set(raidId, v);
    warnUnsaved();
    setDraftState(v);
    setSavedNow(false);
  };
  /** Change les lignes du plan affiché ; sur un boss « de base », le premier changement crée son plan propre. */
  const change = (fn: (lines: HealLine[]) => HealLine[]) => {
    const lines = fn(structuredClone(plan.lines)).filter(l => !isEmptyLine(l));
    if (!selected) return setDraft({ ...heals, base: { ...heals.base, lines } });
    const others = heals.bosses.filter(b => b.name !== selected && b.name.toLowerCase() !== selected.toLowerCase());
    const idx = heals.bosses.findIndex(b => b.name === selected || b.name.toLowerCase() === selected.toLowerCase());
    const next = { name: selected, plan: { version: own ? plan.version : 0, lines } };
    const bosses = idx >= 0 ? heals.bosses.map((b, i) => (i === idx ? next : b)) : [...others, next];
    setDraft({ ...heals, bosses });
  };
  const lineOf = (lines: HealLine[], key: string) => lines.find(l => lineKey(l) === key);
  const toggle = (key: string, c: Col) => change(lines => {
    let l = lineOf(lines, key);
    if (!l) { const p = byKey.get(key); if (!p) return lines; l = emptyLine(p); lines.push(l); }
    const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
    if (c.kind === "tank") l.tanks = flip(l.tanks, c.key);
    else if (c.kind === "group") l.groups = flip(l.groups, c.n).sort((a, b) => a - b);
    else l.dispels = DISPELS.filter(x => (x === c.d ? !l!.dispels.includes(x) : l!.dispels.includes(x)));
    return lines;
  });
  const setNote = (key: string, note: string) => change(lines => {
    let l = lineOf(lines, key);
    if (!l) { const p = byKey.get(key); if (!p) return lines; l = emptyLine(p); lines.push(l); }
    l.note = note.slice(0, 120);
    return lines;
  });

  // Colonnes : tanks de la compo, puis tanks du plan qui ne sont pas là ce soir
  const tankKeys = [...d.tanks, ...[...new Set(plan.lines.flatMap(l => l.tanks))].filter(k => !d.tanks.includes(k))];
  const cols: Col[] = [...tankKeys.map(key => ({ kind: "tank" as const, key })), ...Array.from({ length: d.groups }, (_, i) => ({ kind: "group" as const, n: i + 1 })),
    ...DISPELS.map(dd => ({ kind: "dispel" as const, d: dd }))];
  const colLabel = (c: Col) => (c.kind === "tank" ? nameOf(c.key) : c.kind === "group" ? (d.comps > 1 ? t("Compo {comp} · groupe {n}", { comp: compOfGroup(c.n, d), n: groupInComp(c.n, d) }) : t("Groupe {n}", { n: c.n })) : dispelName(c.d));
  const cover = coverage(plan, present, tankKeys, d.groups);
  const coverOf = (c: Col) => (c.kind === "tank" ? cover.tanks[c.key] : c.kind === "group" ? cover.groups[c.n] : cover.dispels[c.d]) ?? { n: 0, absent: false };

  // Lignes : soigneurs de la compo, puis joueurs du plan hors compo ; « dissipations seulement » à part
  const healerKeys = [...d.people.filter(p => p.role === "Heal").map(p => p.key), ...plan.lines.filter(l => !l.dispelOnly).map(lineKey)];
  const rows = [...new Set(healerKeys)].filter(k => !lineOf(plan.lines, k)?.dispelOnly);
  const dispelRows = plan.lines.filter(l => l.dispelOnly).map(lineKey);
  const canAddDispel = d.people.filter(p => p.role !== "Heal" && (DISPELS_BY_CLASS[p.cls] ?? []).length && !lineOf(plan.lines, p.key));
  const absentTanks = tankKeys.filter(k => !present.has(k));
  const absentRows = plan.lines.filter(l => !present.has(lineKey(l)) && cols.some(c => has(l, c)));
  const allCovered = cols.every(c => { const v = coverOf(c); return v.n > 0 && !v.absent; });

  const fill = () => {
    if (!window.confirm(t("Remplacer la grille de ce plan par une proposition ?"))) return;
    change(lines => {
      const notes = new Map(lines.map(l => [lineKey(l), l.note]));
      const proposed = fillFromCompo(d.people, d.tanks, d.groups).map(l => ({ ...l, note: notes.get(lineKey(l)) ?? "" }));
      return [...proposed, ...lines.filter(l => l.dispelOnly)];
    });
  };
  /** Les cases d'un absent passent à un présent ; sa ligne est retirée. */
  const reassign = (from: string, to: string) => change(lines => {
    const a = lineOf(lines, from), p = byKey.get(to);
    if (!a || !p) return lines;
    let b = lineOf(lines, to);
    if (!b) { b = emptyLine(p, a.dispelOnly); lines.push(b); }
    b.tanks = [...new Set([...b.tanks, ...a.tanks])];
    b.groups = [...new Set([...b.groups, ...a.groups])].sort((x, y) => x - y);
    b.dispels = DISPELS.filter(x => (b!.dispels.includes(x) || a.dispels.includes(x)) && canDispel(b!.cls, x));
    if (!b.note && a.note) b.note = a.note;
    return lines.filter(l => l !== a);
  });
  const reassignTank = (from: string, to: string) => change(lines => lines.map(l => ({ ...l, tanks: [...new Set(l.tanks.map(k => (k === from ? to : k)))] })));
  const backToBase = () => {
    if (!selected || !window.confirm(t("Supprimer le plan propre de {boss} ? Il suivra le plan de base.", { boss: selected }))) return;
    setDraft({ ...heals, bosses: heals.bosses.filter(b => b.name !== selected) });
  };
  const copyTo = (targets: (string | null)[]) => {
    let next = heals;
    for (const target of targets) {
      const lines = structuredClone(plan.lines);
      if (target === null) next = { ...next, base: { ...next.base, lines } };
      else next = { ...next, bosses: [...next.bosses.filter(b => b.name !== target), { name: target, plan: { version: 0, lines } }] };
    }
    setDraft(next);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true); setError(null);
    try {
      const r = await put<{ heals: RaidHeals }>(`/groups/${groupId}/raids/${raidId}/heals`, { heals: draft.heals, base: draft.base });
      drafts.delete(raidId);
      setDraftState(null);
      qc.setQueryData<HealsData>(["heals", raidId], x => (x ? { ...x, heals: r.heals } : x));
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
    await qc.invalidateQueries({ queryKey: ["heals", raidId] });
  };

  const person = (key: string) => byKey.get(key);
  const renderRow = (key: string, dispelOnly: boolean) => {
    const p = person(key);
    const l = lineOf(plan.lines, key);
    const absent = !present.has(key);
    const name = nameOf(key);
    const cls = l?.cls ?? p?.cls ?? "";
    return (
      <tr key={key} className={`hs-row${absent ? " absent" : ""}`}>
        <th scope="row" className="hs-who">
          <span className="hs-dot" style={{ background: gt.color(cls) }} aria-hidden />
          <b style={{ color: gt.color(cls) }}>{name}</b> <small>{p ? gt.specOrClass(cls, p.spec) : gt.cls(cls)}</small>
          {absent && <span className="hs-badge">{t("ne vient pas ce soir")}</span>}
          {edit && dispelOnly && <button type="button" className="hs-x" aria-label={t("Retirer {name}", { name })} onClick={() => change(lines => lines.filter(x => lineKey(x) !== key))}>✕</button>}
        </th>
        {cols.map((c, i) => {
          const gap = i > 0 && cols[i - 1]!.kind !== c.kind ? " gap" : "";
          if (dispelOnly && c.kind !== "dispel") return <td key={i} className={`hs-c na-dot${gap}`} aria-hidden>·</td>;
          if (c.kind === "dispel" && !canDispel(cls, c.d)) return <td key={i} className={`hs-c${gap}`}><span className="hs-cell hatch" title={t("sa classe ne peut pas")} /></td>;
          const on = has(l, c);
          const label = `${name} · ${colLabel(c)}`;
          return (
            <td key={i} className={`hs-c${gap}`}>
              {edit
                ? <button type="button" className={`hs-cell${on ? " on" : ""}${on && absent ? " warn" : ""}`} aria-label={label} aria-pressed={on} onClick={() => toggle(key, c)}>{on ? (absent ? "!" : "✓") : ""}</button>
                : <span className={`hs-cell${on ? " on" : ""}${on && absent ? " warn" : ""}`} role="img" aria-label={`${label} : ${on ? t("oui") : t("non")}`}>{on ? (absent ? "!" : "✓") : ""}</span>}
            </td>
          );
        })}
        <td className="hs-note gap">
          {edit
            ? <input type="text" maxLength={120} value={l?.note ?? ""} placeholder={t("Ajouter une consigne…")} aria-label={t("Consigne de {name}", { name })} onChange={e => setNote(key, e.target.value)} />
            : <span>{l?.note || "—"}</span>}
        </td>
      </tr>
    );
  };

  const groupsOfCols = [
    { label: `🛡 ${t("Tanks")}`, n: tankKeys.length }, { label: t("Groupes"), n: d.groups }, { label: t("Dissipations"), n: DISPELS.length },
  ].filter(x => x.n > 0);
  const presentChoices = (exclude: string) => d.people.filter(p => p.key !== exclude);
  const ownBoss = (name: string) => heals.bosses.some(b => b.name.toLowerCase() === name.toLowerCase());

  return (
    <div className="hs">
      <nav className="hs-rail" aria-label={t("Plans")}>
        <h3 className="hs-cap">{t("Plans")}</h3>
        <button type="button" className="hs-b" aria-pressed={selected === null} onClick={() => setSelected(null)}>
          <b>{t("Plan de base")}</b><small>{t("tous les boss")}</small>
        </button>
        <h3 className="hs-cap">{d.instance ? t("Boss de {instance}", { instance: d.instance }) : t("Boss")}</h3>
        {d.bosses.map(b => (
          <button key={b} type="button" className="hs-b" aria-pressed={selected === b} onClick={() => setSelected(b)}>
            <span>{b}</span><small className={ownBoss(b) ? "own" : ""}>{ownBoss(b) ? `● ${t("plan propre")}` : t("de base")}</small>
          </button>
        ))}
      </nav>

      <section className="hs-main" aria-label={t("Plan des soins")}>
        <header className="hs-head">
          <div>
            <h2>{selected ?? t("Plan de base")}</h2>
            <p className="hint">
              {!selected ? t("Sert à tous les boss qui n'ont pas de plan propre.")
                : own ? <>{t("Plan propre à ce boss · les autres boss suivent le plan de base")}{edit && <> · <button type="button" className="link" onClick={backToBase}>{t("Revenir au plan de base")}</button></>}</>
                  : t("Ce boss suit le plan de base : le premier changement lui crée son plan propre.")}
            </p>
          </div>
          {edit && (
            <div className="hs-tools">
              <button type="button" className="btn sm" onClick={fill} disabled={!d.people.length}>{t("✦ Remplir d'après la compo")}</button>
              <Templates d={d} groupId={groupId} raidId={raidId} dirty={!!draft} apply={h => setDraft({ ...h, updatedAt: heals.updatedAt })} onError={msg => setError({ msg, conflict: false })} />
              <CopyTo bosses={d.bosses} current={selected} onCopy={copyTo} />
            </div>
          )}
        </header>

        {error && (
          <div className="alert error" role="alert">
            {error.msg}{error.conflict && <> <button type="button" className="btn sm" onClick={() => void discard()}>{t("Recharger")}</button></>}
          </div>
        )}
        {!rows.length && !dispelRows.length && <p className="hint">{t("Aucun soigneur dans la compo : place des soigneurs dans l'onglet Compo.")}</p>}

        <div className="hs-scroll">
          <table className="hs-grid">
            <thead>
              <tr className="hs-groups">
                <th />
                {groupsOfCols.map((g, i) => <th key={i} colSpan={g.n} className="gap">{g.label}</th>)}
                <th className="gap">{t("Consigne du boss")}</th>
              </tr>
              <tr>
                <th scope="col" className="hs-who">{t("Soigneur")}</th>
                {cols.map((c, i) => {
                  const gap = i > 0 && cols[i - 1]!.kind !== c.kind ? " gap" : "";
                  if (c.kind === "tank") {
                    const ti = tankKeys.indexOf(c.key);
                    return <th key={i} scope="col" className={`hs-h${gap}`}>{nameOf(c.key)}<small>{present.has(c.key) ? tankLabel(ti) : t("ne vient pas ce soir")}</small></th>;
                  }
                  if (c.kind === "group") return <th key={i} scope="col" className={`hs-h${gap}`}>{colLabel(c)}</th>;
                  return <th key={i} scope="col" className={`hs-h${gap}`}><span className="hs-dd" style={{ background: DISPEL_COLOR[c.d] }} aria-hidden />{dispelName(c.d)}</th>;
                })}
                <th className="gap" />
              </tr>
            </thead>
            <tbody>
              {rows.map(k => renderRow(k, false))}
              {(dispelRows.length > 0 || (edit && canAddDispel.length > 0)) && (
                <tr className="hs-sub"><th colSpan={cols.length + 2}>{t("Autres joueurs · dissipations seulement")}</th></tr>
              )}
              {dispelRows.map(k => renderRow(k, true))}
              {edit && canAddDispel.length > 0 && (
                <tr className="hs-add"><td colSpan={cols.length + 2}>
                  <select aria-label={t("+ Ajouter un joueur pour les dissipations")} value="" onChange={e => {
                    const p = byKey.get(e.target.value);
                    if (p) change(lines => [...lines, emptyLine(p, true)]);
                  }}>
                    <option value="">{t("+ Ajouter un joueur pour les dissipations")}</option>
                    {canAddDispel.map(p => <option key={p.key} value={p.key}>{p.name} · {gt.specOrClass(p.cls, p.spec)}</option>)}
                  </select>
                  <span className="hint">{t("tout joueur de la compo : mage, chaman, paladin, prêtre ou druide qui n'est pas soigneur")}</span>
                </td></tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="hs-who hs-cap">{t("Assignés")}</th>
                {cols.map((c, i) => {
                  const v = coverOf(c);
                  const gap = i > 0 && cols[i - 1]!.kind !== c.kind ? " gap" : "";
                  return <td key={i} className={`hs-c${gap}`}><span className={`hs-pill${v.n === 0 || v.absent ? " warn" : ""}`} aria-label={`${colLabel(c)} : ${v.n}`}>{v.n}{(v.n === 0 || v.absent) && " ⚠"}</span></td>;
                })}
                <td className="gap" />
              </tr>
            </tfoot>
          </table>
        </div>

        <p className="hs-legend hint">
          <span><span className="hs-cell on sm">✓</span> {t("assigné")}</span>
          <span><span className="hs-cell sm" /> {t("clic pour assigner")}</span>
          <span><span className="hs-cell hatch sm" /> {t("sa classe ne peut pas")}</span>
          <span><span className="hs-cell on warn sm">!</span> {t("case d'un absent, à réassigner")}</span>
        </p>

        <div className="hs-cards">
          {absentRows.map(l => {
            const key = lineKey(l);
            const had = cols.filter(c => has(l, c));
            const covered = had.filter(c => coverOf(c).n > 0);
            return (
              <div key={key} className="hs-card warn">
                <b>{`⚠ ${t("{name} ne vient pas ce soir", { name: nameOf(key) })}`}</b>
                <p>{tx("Ses cases : {list}.", { list: <b>{had.map(colLabel).join(", ")}</b> })}{covered.length > 0 && <> {t("Déjà couvert par d'autres : {list}.", { list: covered.map(colLabel).join(", ") })}</>}</p>
                {edit && (
                  <label className="hs-re">{t("Réassigner ses cases")}
                    <select aria-label={t("Réassigner ses cases")} value="" onChange={e => e.target.value && reassign(key, e.target.value)}>
                      <option value="">{t("à…")}</option>
                      {presentChoices(key).map(p => <option key={p.key} value={p.key}>{p.name}</option>)}
                    </select>
                  </label>
                )}
              </div>
            );
          })}
          {absentTanks.map(k => (
            <div key={k} className="hs-card warn">
              <b>{`⚠ ${t("{name} ne vient pas ce soir", { name: nameOf(k) })}`}</b>
              <p>{t("Ses soigneurs sont à donner à un autre tank.")}</p>
              {edit && d.tanks.length > 0 && (
                <label className="hs-re">{t("Réassigner ses soigneurs")}
                  <select aria-label={t("Réassigner ses soigneurs")} value="" onChange={e => e.target.value && reassignTank(k, e.target.value)}>
                    <option value="">{t("à…")}</option>
                    {d.tanks.map(tk => <option key={tk} value={tk}>{nameOf(tk)}</option>)}
                  </select>
                </label>
              )}
            </div>
          ))}
          {allCovered && plan.lines.length > 0 && <div className="hs-card ok"><b>✓ {t("Chaque tank, chaque groupe et chaque type de dissipation a quelqu'un.")}</b></div>}
        </div>

        <footer className="hs-foot">
          <span className="hint" role="status">
            {draft ? t("Changements non enregistrés.")
              : heals.updatedAt || savedNow ? <>{t("Enregistré · chargé dans l'addon à l'entrée en raid")} · <span className="hs-ok">{t("retouchable en jeu")}</span> {t("par le chef du raid et ses assistants")}</>
                : t("Pas encore de plan pour ce raid.")}
          </span>
          {edit && (
            <span className="hs-act">
              {draft && <button type="button" className="btn sm" onClick={() => void discard()}>{t("Annuler les changements")}</button>}
              <button type="button" className="btn gold" disabled={!draft || saving} onClick={() => void save()}>{t("Enregistrer le plan")}</button>
            </span>
          )}
        </footer>
      </section>
    </div>
  );
}

/** « Modèles ▾ » : appliquer (qui peut modifier), enregistrer et supprimer (officiers). */
function Templates({ d, groupId, raidId, dirty, apply, onError }: {
  d: HealsData; groupId: string; raidId: string; dirty: boolean; apply: (h: RaidHeals) => void; onError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); await qc.invalidateQueries({ queryKey: ["heals", raidId] }); } catch (e) { onError(e instanceof ApiError ? e.message : t("Action impossible.")); }
  };
  const use = (id: string, n: string) => void run(async () => {
    if (!window.confirm(t("Remplacer tout le plan par le modèle « {name} » ?", { name: n }))) return;
    const r = await get<{ template: { heals: RaidHeals } }>(`/groups/${groupId}/heal-templates/${id}`);
    apply(r.template.heals);
  });
  const saveAs = () => void run(async () => {
    const n = name.trim();
    if (!n) return;
    if (d.templates.some(x => x.name === n) && !window.confirm(t("Remplacer le modèle « {name} » ?", { name: n }))) return;
    await post(`/groups/${groupId}/heal-templates`, { name: n, raidId });
    setName("");
  });
  const remove = (id: string, n: string) => void run(async () => {
    if (!window.confirm(t("Supprimer le modèle « {name} » ?", { name: n }))) return;
    await del(`/groups/${groupId}/heal-templates/${id}`);
  });
  return (
    <details className="hs-menu">
      <summary className="btn sm">{t("Modèles")} <UiIcon name="down" size={14} /></summary>
      <div className="hs-pop">
        <h4>{t("Appliquer un modèle")}</h4>
        {d.templates.length === 0 && <p className="hint">{t("Aucun modèle pour l'instant.")}</p>}
        <ul>
          {d.templates.map(x => (
            <li key={x.id}>
              <button type="button" className="link" onClick={() => use(x.id, x.name)}>{x.name}</button>
              {d.officer && <button type="button" className="hs-x" aria-label={t("Supprimer le modèle « {name} »", { name: x.name })} onClick={() => remove(x.id, x.name)}>✕</button>}
            </li>
          ))}
        </ul>
        {d.officer && (
          <>
            <h4>{t("Enregistrer comme modèle…")}</h4>
            {dirty ? <p className="hint">{t("Enregistre d'abord le plan.")}</p> : (
              <div className="hs-inline">
                <input type="text" maxLength={60} value={name} placeholder={t("Hyjal, 6 soigneurs")} aria-label={t("Nom du modèle")} onChange={e => setName(e.target.value)} />
                <button type="button" className="btn sm" disabled={!name.trim()} onClick={saveAs}>{t("Enregistrer")}</button>
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
}

/** « Copier vers… ▾ » : le plan affiché recopié sur d'autres boss, ou sur le plan de base. */
function CopyTo({ bosses, current, onCopy }: { bosses: string[]; current: string | null; onCopy: (targets: (string | null)[]) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const choices = [...(current !== null ? [{ key: "", label: t("Plan de base") }] : []), ...bosses.filter(b => b !== current).map(b => ({ key: b, label: b }))];
  return (
    <details className="hs-menu">
      <summary className="btn sm">{t("Copier vers…")} <UiIcon name="down" size={14} /></summary>
      <div className="hs-pop">
        {choices.map(c => (
          <label key={c.key} className="hs-check">
            <input type="checkbox" checked={picked.has(c.key)} onChange={e => {
              const next = new Set(picked);
              if (e.target.checked) next.add(c.key); else next.delete(c.key);
              setPicked(next);
            }} /> {c.label}
          </label>
        ))}
        <button type="button" className="btn sm" disabled={!picked.size} onClick={() => {
          onCopy([...picked].map(k => (k === "" ? null : k)));
          setPicked(new Set());
        }}>{tn(picked.size, "Copier vers 1 plan", "Copier vers {n} plans", { n: picked.size })}</button>
      </div>
    </details>
  );
}

