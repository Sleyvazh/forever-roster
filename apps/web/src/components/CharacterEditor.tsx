import {
  CLASSES, CLASS_SPECS, LEGACY_TREES, parseTalentLink, specDef, talentPointsAt, type ClassName, type Role, type SpecDef,
} from "@forever/game-data";
import { useState } from "react";
import type { Character } from "../api";
import { isMany, t, tn, tx } from "../i18n";
import { legacyTreeDesc, talentLinkError } from "../i18n/game";
import { useViewPref } from "../prefs";
import { ExternalLink } from "./ExternalLink";
import { SpecIcon } from "./Icons";
import { NumberField } from "./NumberField";
import { RoleIcon } from "./RoleIcon";
import { ranksFrom, TalentTrees, useTalentData, type Talent, type TreeView } from "./TalentTrees";

type Tab = "profil" | "metiers" | "stuff" | "jcj" | "legacy";
export type EditorTab = Tab;
/** Onglets de la fiche dans l'adresse (/persos/:id/:onglet). */
export const EDITOR_TAB_SLUG: Record<Tab, string> = { profil: "profil", metiers: "metiers", stuff: "equipement", jcj: "jcj", legacy: "notes" };
export const editorTabFromSlug = (slug?: string): Tab => (Object.entries(EDITOR_TAB_SLUG).find(([, s]) => s === slug)?.[0] as Tab | undefined) ?? "profil";
/** Morceaux de fiche partagés (Mes persos, fiche vue depuis la guilde) ; `onChange` ne reçoit que les champs modifiés. */
export type SubProps = { c: Character; onChange: (patch: Partial<Character>) => void; editable?: boolean };

/**
 * Talents : répartition, lien du calculateur et arbres, pour la spé principale et l'off-spec. `folded` (Mes persos de Forever) :
 * sans titre ni choix de la spé (ils sont dans l'en-tête de la fiche).
 */
/**
 * Build qui compte plus de points que le niveau n'en donne : où le joueur corrige le niveau, s'il le peut (12/11).
 * « identity » : la section Identité de cette fiche (ancien onglet Profil) ; « profile » : « Modifier le profil » de Mes
 * persos. Rien : le fait seul, sans conseil (fiche vue par un autre joueur, ou niveau qui suit le jeu).
 */
export type LevelHint = "identity" | "profile";

export function TalentsSection({ c, onChange, editable, folded, readOnly, levelHint }: SubProps & { folded?: boolean; readOnly?: boolean; levelHint?: LevelHint }) {
  const cl = CLASSES[c.cls as ClassName];
  const specs: readonly SpecDef[] = (CLASS_SPECS as Record<string, SpecDef[]>)[c.cls] ?? [];
  const avail = talentPointsAt(c.level);
  const slug = cl?.slug ?? "warrior";
  const [view, setView] = useViewPref<TreeView>("trees", "gauges", ["gauges", "grid"]);
  const tdata = useTalentData(c.cls, !!cl);
  const talents = tdata.data?.talents ?? [];
  return (
    <>
      <div className="sec" style={{ ["--cc" as string]: cl?.color ?? "var(--gold)" }}>
        <div className="row between" style={{ alignItems: "baseline" }}>
          {folded ? <span className="muted small">{tx(isMany(avail) ? "{n} points au niv. {level} · 51 au niv. 60" : "{n} point au niv. {level} · 51 au niv. 60", { n: <span className="num">{avail}</span>, level: c.level })}</span>
            : <h3>{t("Talents")} <small>{tx(isMany(avail) ? "{n} points disponibles au niv. {level} · 51 au niv. 60" : "{n} point disponible au niv. {level} · 51 au niv. 60", { n: <span className="num">{avail}</span>, level: c.level })}</small></h3>}
          {cl && talents.length > 0 && (
            <div className="seg" role="group" aria-label={t("Affichage des arbres")}>
              {([["gauges", t("Jauges")], ["grid", t("Arbres")]] as const).map(([k, l]) => (
                <button key={k} type="button" className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>
              ))}
            </div>
          )}
        </div>
        {!cl && <p className="hint">{t("Choisis une classe pour afficher les spés et les arbres.")}</p>}
        {cl && editable && (
          <BuildImport cls={c.cls} avail={avail}
            onApply={(which, link, split) => onChange(which === "main" ? { talentLink: link, talents: split } : { talentLink2: link, talents2: split })} />
        )}
        {cl && (
          <div className={`builds${view === "gauges" ? " two" : ""}`}>
            <Build id="main" hideSpec={folded} readOnly={readOnly} levelHint={levelHint} title={t("Spé principale")} view={view} tree={talents} nodes={c.talentNodes} cls={c.cls} specs={specs} spec={c.spec1} talents={c.talents} link={c.talentLink} avail={avail} level={c.level}
              onChange={p => onChange({ ...(p.spec !== undefined && { spec1: p.spec }), ...(p.talents !== undefined && { talents: p.talents }), ...(p.link !== undefined && { talentLink: p.link }) })} />
            {/* En lecture, pas de carte vide pour un perso sans off-spec (13/11) */}
            {(!readOnly || !!(c.spec2 || c.talents2 || c.talentLink2)) && <Build id="off" hideSpec={folded} readOnly={readOnly} levelHint={levelHint} title={t("Off-spec")} view={view} tree={talents} cls={c.cls} specs={specs} spec={c.spec2} talents={c.talents2} link={c.talentLink2} avail={avail} level={c.level}
              onChange={p => onChange({ ...(p.spec !== undefined && { spec2: p.spec }), ...(p.talents !== undefined && { talents2: p.talents }), ...(p.link !== undefined && { talentLink2: p.link }) })} />}
          </div>
        )}
        <div className="row">
          <ExternalLink className="btn sm ghost" href={`https://foreverchanges.pro/talents/${slug}`}>{t("Calculateur de talents")}</ExternalLink>
          <ExternalLink className="btn sm ghost" href={`https://foreverchanges.pro/class/${slug}`}>{t("Changements de classe")}</ExternalLink>
        </div>
      </div>
    </>
  );
}

const ROLES: Role[] = ["Tank", "Heal", "DPS"];

/** Un build : intitulé de spé (avec son rôle), répartition des points, lien vers le calculateur et arbres. */
function Build({ id, title, view, tree: treeTalents, nodes, cls, specs, spec, talents, link, avail, level, onChange, hideSpec, readOnly, levelHint }: {
  id: string; title: string; view: TreeView; tree: Talent[]; nodes?: Character["talentNodes"]; hideSpec?: boolean; levelHint?: LevelHint;
  /** Lecture (Mes persos, données de l'addon) : la répartition en texte, sans champs. */
  readOnly?: boolean;
  cls: string; specs: readonly SpecDef[]; spec: string; talents: string; link: string; avail: number; level: number;
  onChange: (p: { spec?: string; talents?: string; link?: string }) => void;
}) {
  const cl = CLASSES[cls as ClassName];
  const def = specDef(cls, spec);
  const split = (talents || "0/0/0").split("/").map(n => parseInt(n, 10) || 0);
  const total = split.reduce((a, b) => a + b, 0);
  const parsed = link ? parseTalentLink(link) : null;
  // Rangs talent par talent : le lien du calculateur s'il est de cette classe, sinon le dernier export de l'addon
  const linkOk = parsed?.ok && parsed.cls === cls;
  const ranks = view === "grid" && treeTalents.length
    ? ranksFrom(treeTalents, linkOk ? { blocks: parsed.blocks } : { nodes: nodes?.map(n => ({ id: n.id, rank: n.rank })) })
    : null;
  /** Lien collé : la répartition suit automatiquement s'il vient du calculateur pour cette classe. */
  const setLink = (value: string) => {
    const r = parseTalentLink(value);
    onChange(r.ok && r.cls === cls ? { link: value, talents: r.split } : { link: value });
  };
  return (
    <div className="build">
      <div className="build-head">
        <h4 className="with-icon">{def && <SpecIcon cls={cls} spec={spec} size={26} />}<span>{title}</span></h4>
        {def && <RoleIcon role={def.role} />}
      </div>
      {readOnly ? <p className="build-ro">{spec || t("Pas de spé")} · <b className="num">{talents || "—"}</b></p> : <div className="grid">
        {!hideSpec && <div className="fld"><label htmlFor={`f-spec-${id}`}>{t("Intitulé de la spé")}</label>
          <select id={`f-spec-${id}`} value={spec} onChange={e => onChange({ spec: e.target.value })}>
            <option value="">—</option>
            {ROLES.map(r => {
              const list = specs.filter(d => d.role === r);
              return list.length ? <optgroup key={r} label={r}>{list.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}</optgroup> : null;
            })}
          </select>
        </div>}
        <div className="fld"><label htmlFor={`f-tal-${id}`}>{t("Répartition")}</label>
          <input id={`f-tal-${id}`} className="num" type="text" placeholder={t("ex. 9/37/5")} pattern="\d{1,2}/\d{1,2}/\d{1,2}" value={talents} onChange={e => onChange({ talents: e.target.value })} />
        </div>
        <div className="fld" style={{ gridColumn: "1 / -1" }}><label htmlFor={`f-link-${id}`}>{t("Lien du build")}</label>
          <input id={`f-link-${id}`} type="url" placeholder={`https://foreverchanges.pro/talents/${cl?.slug ?? ""}…`} value={link} onChange={e => setLink(e.target.value)} />
        </div>
      </div>}
      {parsed?.ok && parsed.cls && parsed.cls !== cls && <div className="warnmsg">{tx("Ce lien est un build {cls} : la répartition n'a pas été reprise.", { cls: parsed.cls })}</div>}
      {cl && <TalentTrees cls={cls} points={split} mainTree={def?.tree} view={view} ranks={ranks} talents={treeTalents} />}
      {view === "grid" && treeTalents.length > 0 && !ranks && (
        <div className="hint">{linkOk ? t("Ce lien ne correspond pas aux arbres actuels de Forever (build d'une ancienne version ?).") : t("Colle le lien du calculateur, ou importe tes talents depuis l'addon, pour voir l'arbre talent par talent.")}</div>
      )}
      <div className="row small">
        <span className="muted">{tx("Total {n}/51", { n: <span className="num">{total}</span> })}</span>
        {/^https:\/\//.test(link) && <ExternalLink className="btn sm" href={link}>{t("Ouvrir le build")}</ExternalLink>}
      </div>
      {total > avail && (avail < 51 && total <= 51
        ? <div className="hint">{levelHint === "identity"
          ? tn(avail, "Ce build compte {total} points, mais le perso est niveau {level} ({n} point) : pense à mettre à jour son niveau dans « Identité ».", "Ce build compte {total} points, mais le perso est niveau {level} ({n} points) : pense à mettre à jour son niveau dans « Identité ».", { total, level })
          : levelHint === "profile"
          ? tn(avail, "Ce build compte {total} points, mais le perso est niveau {level} ({n} point) : pense à mettre à jour son niveau dans « Modifier le profil ».", "Ce build compte {total} points, mais le perso est niveau {level} ({n} points) : pense à mettre à jour son niveau dans « Modifier le profil ».", { total, level })
          : tn(avail, "Ce build compte {total} points, mais le perso est niveau {level} ({n} point).", "Ce build compte {total} points, mais le perso est niveau {level} ({n} points).", { total, level })}</div>
        : <div className="warnmsg">{tx("{total} points au total : le maximum est de 51 au niveau 60.", { total: total })}</div>)}
    </div>
  );
}

/** Coller un lien du calculateur : répartition détectée, erreurs signalées, puis application à l'une des deux spés. */
function BuildImport({ cls, avail, onApply }: { cls: string; avail: number; onApply: (which: "main" | "off", link: string, split: string) => void }) {
  const [value, setValue] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const r = value.trim() ? parseTalentLink(value) : null;
  const trees = CLASSES[cls as ClassName]?.trees ?? [];
  let problem: string | null = null, info: string | null = null;
  if (r?.ok) {
    const total = r.points.reduce((a, b) => a + b, 0);
    if (r.cls !== cls) problem = t("Ce build est pour la classe {build}, ce perso est {cls}.", { build: r.cls ?? t("inconnue"), cls });
    else if (total > avail) problem = t("{total} points : c'est plus que les {avail} disponibles à ce niveau.", { total: total, avail: avail });
    else info = total < avail ? tn(avail - total, "{n} point non dépensé ({total}/{avail}).", "{n} points non dépensés ({total}/{avail}).", { total, avail }) : t("Build complet : {total}/{avail} points.", { total, avail });
  }
  const top = r?.ok ? r.points.indexOf(Math.max(...r.points)) : -1;
  const apply = (which: "main" | "off") => {
    if (!r?.ok || problem) return;
    onApply(which, value.trim(), r.split);
    setDone(which === "main" ? t("Build appliqué à la spé principale.") : t("Build appliqué à l'off-spec.")); setValue("");
  };
  return (
    <div className="bimport">
      <label htmlFor="f-import">{t("Importer un build ForeverChanges")}</label>
      <input id="f-import" type="url" placeholder={t("Colle ici le lien copié depuis le calculateur de talents…")} value={value}
        onChange={e => { setValue(e.target.value); setDone(null); }} />
      {done && !value && <div className="okmsg" role="status">{done}</div>}
      {r && (
        <div className={`bi-result ${r.ok && !problem ? "ok" : "bad"}`} aria-live="polite">
          {!r.ok ? <span className="bi-msg bad">{talentLinkError(r.error)}</span> : (
            <>
              <div className="bi-head">
                <span className="num bi-split">{r.points.map((p, i) => <b key={i} className={i === top && p ? "top" : ""}>{i ? "/" : ""}{p}</b>)}</span>
                {r.cls && trees[top] && r.cls === cls && <span>{tx("arbre principal {tree}", { tree: <strong>{trees[top]}</strong> })}</span>}
              </div>
              {problem && <span className="bi-msg bad">{problem}</span>}
              {info && <span className="bi-msg ok">{info}</span>}
              <div className="row">
                <button type="button" className="btn sm primary" disabled={!!problem} onClick={() => apply("main")}>{t("Appliquer à la spé principale")}</button>
                <button type="button" className="btn sm" disabled={!!problem} onClick={() => apply("off")}>{t("Appliquer à l'off-spec")}</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function LegacyTab({ c, onChange }: SubProps) {
  const setTree = (k: string, list: { name: string; rank: number; max: number }[]) => onChange({ legacy: { ...c.legacy, [k]: list } });
  return (
    <>
      <div className="sec">
        <h3>{t("Legacy")} <small>{t("21 perks connus, 6 encore cachés")}</small></h3>
        <div className="alert info">{t("Section en aperçu : le système Legacy sera précisé à la prochaine phase de la bêta, et cette page sera complétée à ce moment-là. Tes notes sont bien enregistrées en attendant.")}</div>
        <div className="trees">
          {LEGACY_TREES.map(tt => {
            const list = c.legacy[tt.key] ?? [];
            return (
              <div className="tree" key={tt.key}>
                <h4>{tt.name}</h4><p className="hint" style={{ margin: 0 }}>{legacyTreeDesc(tt.desc)}</p>
                {list.map((p, i) => (
                  <div className="perk" key={i}>
                    <input type="text" aria-label={t("Nom du perk")} placeholder={t("Nom du perk")} maxLength={60} value={p.name} onChange={e => setTree(tt.key, list.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                    <NumberField label={t("Rang")} stepper={false} min={0} max={10} value={p.rank} onChange={rank => setTree(tt.key, list.map((x, j) => j === i ? { ...x, rank } : x))} />
                    <NumberField label={t("Rang max")} stepper={false} min={1} max={10} value={p.max} onChange={max => setTree(tt.key, list.map((x, j) => j === i ? { ...x, max } : x))} />
                    <button type="button" className="x" aria-label={t("Retirer ce perk")} onClick={() => setTree(tt.key, list.filter((_, j) => j !== i))}>×</button>
                  </div>
                ))}
                <button type="button" className="btn sm ghost" onClick={() => setTree(tt.key, [...list, { name: "", rank: 0, max: 5 }])}>{t("+ Perk")}</button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="sec">
        <h3>{t("Notes")}</h3>
        <textarea aria-label={t("Notes")} maxLength={5000} placeholder={t("Objectifs, route de leveling, rôle en raid…")} value={c.notes} onChange={e => onChange({ notes: e.target.value })} />
      </div>
    </>
  );
}
