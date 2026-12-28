import { CLASS_NAMES, CLASSES, compGroups, groupInComp, GROUP_SIZE, HOLD_NOTE_MAX, raidGroupsOf, roleGaps, roleOf, targetOf, type ClassName, type EffectCoverage, type RaidFormat, type Role, type RoleTargets, type SeatHold } from "@forever/game-data";
import { useEffect, useRef, useState, type FormEvent, type HTMLAttributes } from "react";
import { ApiError, put } from "../api";
import { useGameText } from "../gameText";
import { t, tn } from "../i18n";
import { DialogHead, Modal } from "./Dialog";
import { ClassIcon } from "./Icons";
import { RoleIcon, RoleTag } from "./RoleIcon";

/**
 * Onglet Compo d'un raid (refonte du 28/12/2026, maquette-deux-compos-v3) : chaque compo a son titre, ses places par rôle (un
 * trait par joueur visé, vide s'il manque), ce qui manque et sa couverture ; les groupes deux par deux (quatre à 40), des
 * cases à la taille des noms, teintées à la couleur de la classe. Raid « 2 × 10 » : les deux compos côte à côte, comptées
 * chacune de son côté. Une place libre peut être réservée (classe, spé, note). Classes CSS « cb- ».
 */

const ROLES: Role[] = ["Tank", "Heal", "DPS"];
/** Au-delà, le nombre remplace les traits (40 joueurs : 26 DPS). */
const MAX_PIPS = 8;

/** Ce qu'une case montre : un perso, ou un inscrit sans compte. */
export interface Seated { key: string; name: string; cls: string; spec: string; guest: boolean }

/** Texte d'une réservation : « Prêtre Sacré », la classe seule, ou la note. */
export function useHoldText() {
  const gt = useGameText();
  return (h: SeatHold) => (h.cls ? gt.specOrClass(h.cls, h.spec ?? "") : h.note ?? "");
}

/** « Compo 2, groupe 1, place 3 » ; à une seule compo : « Groupe 1, place 3 ». */
export function seatName(group: number, pos: number, comp: number, f: RaidFormat) {
  return f.comps > 1 ? t("Compo {comp}, groupe {g}, place {p}", { comp, g: groupInComp(group, f), p: pos }) : t("Groupe {g}, place {p}", { g: group, p: pos });
}

/** Ce qui manque ou dépasse, en une phrase courte. */
function needText(gaps: Record<Role, number>) {
  const word = (r: Role, n: number) => (r === "Tank" ? tn(n, "{n} tank", "{n} tanks") : r === "Heal" ? tn(n, "{n} heal", "{n} heals") : `${n} DPS`);
  const low = ROLES.filter(r => gaps[r] > 0).map(r => word(r, gaps[r])), over = ROLES.filter(r => gaps[r] < 0).map(r => word(r, -gaps[r]));
  return { low: low.length ? t("Il manque {list}", { list: low.join(", ") }) : null, over: over.length ? t("{list} de trop", { list: over.join(", ") }) : null };
}

function Pips({ role, have, want }: { role: Role; have: number; want: number }) {
  const label = `${have}/${want} ${role}`;
  if (want > MAX_PIPS || have > want) return <span className="cb-pips" title={label}><RoleTag role={role} text={label}>{have}/{want}</RoleTag></span>;
  return (
    <span className="cb-pips" title={label}>
      <RoleIcon role={role} size={19} pill={{ padding: "2px 4px", fontSize: 9 }} /><span className="sr-only">{label}</span>
      {Array.from({ length: want }, (_, i) => <i key={i} className={`${role}${i >= have ? " off" : ""}`} aria-hidden="true" />)}
    </span>
  );
}

export interface SeatView {
  /** Le bouton de la case : clic, dépôt, glisser. */
  props: HTMLAttributes<HTMLButtonElement> & { draggable?: boolean };
  cls: string; dropName: string | null; disabled: boolean;
}

export function CompoBoard({ format, comp, targets, seats, coverage, holds, canEdit, seat, onRemove, assist, cover }: {
  format: RaidFormat; comp: number; targets: RoleTargets;
  /** Places occupées de cette compo, par « groupe:place ». */
  seats: ReadonlyMap<string, Seated>; coverage: EffectCoverage[]; holds: readonly SeatHold[]; canEdit: boolean;
  seat: (group: number, pos: number, at: Seated | undefined) => SeatView;
  onRemove: (group: number, pos: number) => void;
  /** « Voir qui peut venir » (officiers) et « Couverture » : panneaux ouverts sous les compos. */
  assist?: { open: boolean; toggle: () => void }; cover: { open: boolean; toggle: () => void };
}) {
  const gt = useGameText();
  const holdText = useHoldText();
  // Groupes de la compo, plus ceux encore occupés au-delà du format (raid à une compo dont le format a changé)
  const groups = format.comps > 1 ? compGroups(comp, format)
    : Array.from({ length: Math.max(raidGroupsOf(format), ...[...seats.keys()].map(k => Number(k.split(":")[0]))) }, (_, i) => i + 1);
  const counts: Partial<Record<Role, number>> = {};
  for (const e of seats.values()) { const r = roleOf(e.spec); if (r) counts[r] = (counts[r] ?? 0) + 1; }
  const need = needText(roleGaps(targets, counts));
  const covered = coverage.filter(c => c.covered).length;
  const title = format.comps > 1 ? t("Compo {n}", { n: comp }) : t("Compo");
  return (
    <section className={`cb${format.size > 20 ? " wide" : ""}`} aria-label={title}>
      <header className="cb-head"><h3>{title}</h3>
        <div className="cb-roles">{ROLES.map(r => <Pips key={r} role={r} have={counts[r] ?? 0} want={targetOf(targets, r)} />)}</div></header>
      <div className="cb-sub">
        <span className={need.low || need.over ? "cb-need" : "cb-full"}>{[need.low, need.over].filter(Boolean).join(" · ") || t("Rôles au complet")}</span>
        {assist && <button type="button" className="link" aria-expanded={assist.open} onClick={assist.toggle}>{t("Voir qui peut venir")}</button>}
        <button type="button" className="link cb-cov" aria-expanded={cover.open} onClick={cover.toggle}>{t("Couverture {n} / {total}", { n: covered, total: coverage.length })}</button>
      </div>
      <div className="cb-groups">
        {groups.map(g => {
          const n = groupInComp(g, format);
          const missing = coverage.filter(c => c.effect.scope === "party" && c.effect.kind === "aura" && c.missingGroups.includes(n) && c.sources > 0).map(c => gt.effect(c.effect));
          const filled = Array.from({ length: GROUP_SIZE }, (_, i) => seats.has(`${g}:${i + 1}`)).filter(Boolean).length;
          return (
            <div className="rgroup" key={g}>
              <h4><span>{t("Groupe {n}", { n })}</span>
                {missing.length > 0 && <small title={t("Manque : {list}", { list: missing.join(", ") })}>{tn(missing.length, "manque {n} aura", "manque {n} auras")}</small>}
                <span className="num rg-n">{filled}/{GROUP_SIZE}</span></h4>
              {Array.from({ length: GROUP_SIZE }, (_, i) => i + 1).map(p => {
                const c = seats.get(`${g}:${p}`), h = c ? undefined : holds.find(x => x.group === g && x.pos === p), v = seat(g, p, c);
                const where = seatName(g, p, comp, format), role = c ? roleOf(c.spec) : h?.spec ? roleOf(h.spec) : null;
                const held = h ? [h.cls ? holdText(h) : "", h.note ?? ""].filter(Boolean).join(" · ") : "";
                return (
                  <div key={p} className="rslot">
                    <button type="button" className={`slot${c ? " filled" : h ? " held" : ""}${v.cls}`} disabled={v.disabled} title={h?.note && h.cls ? h.note : undefined}
                      style={{ ["--cc" as string]: c || h?.cls ? gt.color((c ?? h)!.cls!) : "var(--line-2)" }}
                      aria-label={c ? t("{where} : {name}", { where, name: c.name }) : held ? t("{where} : libre, réservée : {what}", { where, what: held }) : t("{where} : libre", { where })} {...v.props}>
                      {v.dropName ? <span className="who drop">{t("Déposer {name} ici", { name: v.dropName })}</span>
                        : c ? <><ClassIcon cls={c.cls} size={20} /><span className="who">{c.name}{c.guest && <span className="su-guest" title={t("Inscrit depuis Discord, sans compte sur le site")}> ✱</span>}</span></>
                        : h ? <>{h.cls && <ClassIcon cls={h.cls} size={20} />}<span className={`who${h.cls ? "" : " note"}`}>{holdText(h)}{h.cls && h.note && <small>{h.note}</small>}</span></>
                        : <span className="who free">{t("Libre")}</span>}
                      {role && !v.dropName && <RoleIcon role={role} size={18} pill={{ padding: "3px 4px", fontSize: 9 }} />}
                    </button>
                    {c && canEdit && <button type="button" className="x" aria-label={t("Retirer {name}", { name: c.name })} onClick={() => onRemove(g, p)}>×</button>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Panneau ouvert sous les compos : amené à l'écran (téléphone : il serait plus bas, sans que rien ne semble se passer). */
export function useReveal() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); }, []);
  return ref;
}

/** Réserver une place libre : la classe et la spé qu'on y cherche, et/ou une note. Tout vide : la réservation est effacée. */
export function HoldDialog({ groupId, raidId, group, pos, where, hold, onSaved, onClose }: {
  groupId: string; raidId: string; group: number; pos: number; where: string; hold: SeatHold | undefined; onSaved: (holds: SeatHold[]) => void; onClose: () => void;
}) {
  const gt = useGameText();
  const [cls, setCls] = useState(hold?.cls ?? ""), [spec, setSpec] = useState(hold?.spec ?? ""), [note, setNote] = useState(hold?.note ?? "");
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const send = async (b: { cls: string; spec: string; note: string }) => {
    setBusy(true); setErr(null);
    try { onSaved((await put<{ holds: SeatHold[] }>(`/groups/${groupId}/raids/${raidId}/holds`, { group, pos, ...b })).holds); onClose(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : t("Enregistrement impossible.")); setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send({ cls, spec, note: note.trim() }); };
  return (
    <Modal label="hd-t" onClose={onClose}>
      <form className="stack" style={{ gap: 14 }} onSubmit={submit}>
        <DialogHead id="hd-t" title={t("Réserver la place")} sub={where} onClose={onClose} />
        <div className="stack" style={{ gap: 6 }}><span className="lbl">{t("Classe")}</span>
          <div className="cb-classes" role="group" aria-label={t("Classe")}>{CLASS_NAMES.map(c => (
            <button key={c} type="button" className={cls === c ? "on" : ""} aria-pressed={cls === c} style={{ ["--cc" as string]: gt.color(c) }}
              onClick={() => { setCls(cls === c ? "" : c); setSpec(""); }}><ClassIcon cls={c} size={22} />{gt.cls(c)}</button>))}</div></div>
        {cls && <div className="stack" style={{ gap: 6 }}><span className="lbl">{t("Spé")}</span>
          <div className="cb-classes" role="group" aria-label={t("Spé")}>{CLASSES[cls as ClassName].specs.map(s => (
            <button key={s} type="button" className={spec === s ? "on" : ""} aria-pressed={spec === s} style={{ ["--cc" as string]: gt.color(cls) }}
              onClick={() => setSpec(spec === s ? "" : s)}><RoleIcon role={roleOf(s)} size={18} pill={{ padding: "2px 4px", fontSize: 9 }} />{gt.spec(cls, s)}</button>))}</div></div>}
        <div className="fld"><label htmlFor="hd-n">{t("Note")}</label>
          <input id="hd-n" type="text" maxLength={HOLD_NOTE_MAX} placeholder={t("Ex. si Vex ne vient pas")} value={note} onChange={e => setNote(e.target.value)} /></div>
        <p className="hint" style={{ margin: 0 }}>{t("Visible sur le site par la guilde, pas sur Discord. Ne compte pas comme un joueur : cachée dès que quelqu'un prend la place, elle revient s'il part.")}</p>
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          {hold && <button type="button" className="btn ghost" style={{ marginRight: "auto" }} disabled={busy} onClick={() => void send({ cls: "", spec: "", note: "" })}>{t("Retirer la réservation")}</button>}
          <button type="button" className="btn ghost" onClick={onClose}>{t("Annuler")}</button>
          <button type="submit" className="btn primary" disabled={busy || (!cls && !note.trim())}>{t("Réserver")}</button>
        </div>
      </form>
    </Modal>
  );
}
