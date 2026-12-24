import { hasEffect, itemEffects, itemRowStats, setBonuses, TRIGGER_LABEL, TRIGGER_LABEL_EN, type BisItem, type EffectRating, type GearSlot } from "@forever/game-data";
import type { ReactNode } from "react";
import type { GameItem, GearEntry } from "../api";
import { getLang, N, t, tn } from "../i18n";
import { fmt, shortSource, sourceKnown, sourceOf, webNote, type BisState } from "./Bis";
import { bonusLabel } from "./BisPanels";
import { UiIcon } from "./UiIcon";

/** Ce que montre un emplacement dans une vue : l'objet porté ou visé. */
export interface Shown { name: string; id: number | null; quality: number | null; item?: GameItem }

/* ---------- Avis sur un effet ---------- */

const RATES: [EffectRating, string][] = [[0, N("Ignorer")], [1, N("Utile")], [2, N("Très utile")]];

/** Avis de la guilde : des nombres, jamais de noms ; vide sans guilde. */
export function guildLine(bis: BisState, itemId: number): string {
  if (!bis.inGuild) return "";
  const g = bis.guildRatings[itemId];
  if (!g?.total) return t("Guilde : pas encore d'avis");
  const v = { spec: bis.profile!.spec, total: g.total };
  return g.useful ? tn(g.useful, "Guilde : {n} {spec} sur {total} le trouve utile", "Guilde : {n} {spec} sur {total} le trouvent utile", v) : t("Guilde : aucun {spec} sur {total} ne le trouve utile", v);
}

/** « Cet effet, pour toi » : Ignorer, Utile, Très utile. Un clic sur l'avis déjà donné le retire. */
export function EffectRater({ bis, item }: { bis: BisState; item: Pick<BisItem, "id" | "name"> }) {
  const mine = bis.ratings[item.id];
  return (
    <div className="seg eq fx-rate" role="group" aria-label={t("L'effet de {name}, pour toi", { name: item.name })}>
      {RATES.map(([v, l]) => (
        <button key={v} type="button" className={mine === v ? "on" : ""} aria-pressed={mine === v} title={mine === v ? t("Retirer mon avis") : undefined}
          onClick={() => void bis.rate(item.id, mine === v ? null : v)}>{t(l)}</button>
      ))}
    </div>
  );
}

/* ---------- Détail d'un emplacement ---------- */

const Row = ({ k, tone, children }: { k: string; tone?: "ok" | "warn" | "bad" | "ench"; children: ReactNode }) => (
  <div className="gd-row"><dt>{k}</dt><dd className={tone ? `t-${tone}` : undefined}>{children}</dd></div>
);

/**
 * Détail d'un emplacement (refonte du 24/12) : au centre de la fiche, ou en fenêtre sur un petit écran. Vue Objectif BiS :
 * provenance entière, objet remplacé et scores, enchantement, toucher, set, effet à juger ; vue Équipé : l'objet porté et son
 * objectif. `bis` : seulement pour une spé qui a un profil, dans sa propre fiche. `edit` : absent en lecture.
 */
export function GearDetail({ slot, view, g, shown, bis, taken, edit }: {
  slot: GearSlot; view: "cur" | "bis"; g: GearEntry; shown: Shown | null; bis?: BisState; taken: boolean;
  edit?: { onChoose: () => void; onAdopt: () => void; onGot: (got: boolean) => void; onSeeGoal: () => void };
}) {
  const lang = getLang(), en = lang === "en";
  const inGoal = view === "bis", hasGoal = !!g.bis?.trim();
  const goal = bis && inGoal && hasGoal ? bis.goalOf(slot) : null;
  const it = goal?.item;
  const details = shown?.item?.details ?? it?.details;
  const level = shown?.item?.itemLevel ?? it?.itemLevel;
  const stats = details ? itemRowStats(details, lang, 8).join(", ").replace(/ %/g, "\u00a0%") : "";
  // Objet de la base du module : son effet non chiffré se juge ; sinon le texte de ses effets, tel quel
  const known = bis && shown?.id ? bis.byId.get(shown.id) : undefined;
  const effects = known ? itemEffects(known.details).rest : details?.effects ?? [];
  const rated = known && hasEffect(known) ? known : undefined;
  const ench = bis && inGoal && hasGoal ? bis.enchants[slot] : undefined;
  const got = goal ? goal.got : !!g.got;
  const label = en ? TRIGGER_LABEL_EN : TRIGGER_LABEL;
  const sc = rated ? (goal?.item?.id === rated.id ? goal.score : bis!.slotScore(slot, rated)) : null;
  const note = webNote(it);
  return (
    <>
      <div className="gd-body">
        <div>
          <div className={`gd-n${shown?.quality != null ? ` q${shown.quality}` : ""}`}>{shown ? shown.name : t("Vide")}</div>
          {shown ? <div className="gd-st">{[level != null && t("Niv. {n}", { n: level }), stats, !shown.id && t("saisi à la main")].filter(Boolean).join(" · ")}</div>
            : <div className="gd-st">{taken ? t("Prise par l'arme à deux mains.") : inGoal ? t("Pas encore d'objectif ici.") : t("Rien de porté ici.")}</div>}
        </div>
        <dl>
          {it && (sourceKnown(it) ? <Row k={t("Où le trouver")}>{sourceOf(it)!.text}</Row>
            : <Row k={t("Où le trouver")} tone="warn">{t("Pas encore connu : sa provenance est recherchée chaque semaine.")}</Row>)}
          {note && <Row k={t("À confirmer")} tone="warn">{note}</Row>}
          {it?.unobtainable && <Row k={t("Attention")} tone="bad">{t("marqué non obtenable")}</Row>}
          {inGoal && hasGoal && (got
            ? <Row k={t("Statut")} tone="ok">{g.curId && g.curId === g.bisId ? t("✓ Obtenu, tu le portes") : t("✓ Obtenu")}{goal?.score ? ` · ${t("score {n}", { n: fmt(goal.score.total) })}` : ""}</Row>
            : <Row k={t("À la place de")}>{g.cur?.trim() || t("Emplacement vide")}
              {goal?.score && !goal.blind && !goal.unjudged && <> · {t("score {a} → {b}", { a: fmt(goal.from), b: fmt(goal.score.total) })}{goal.gain > 0 && <b className="t-ok"> (+{goal.gain})</b>}</>}</Row>)}
          {inGoal && !hasGoal && !taken && shown && <Row k={t("Objectif")} tone="warn">{t("Aucun pour l'instant : tu portes cet objet.")}</Row>}
          {!inGoal && !(taken && !hasGoal) && <Row k={t("Ton objectif")} tone={g.got ? "ok" : undefined}>{g.got ? t("✓ Obtenu") : hasGoal ? [g.bis!.trim(), bis && g.bisId ? shortSource(bis.byId.get(g.bisId)) : null].filter(Boolean).join(" · ") : t("Pas d'objectif")}</Row>}
          {goal?.score && goal.score.hit > 0 && <Row k={t("Toucher")} tone="ok">{t("+{p} % toucher", { p: fmt(goal.score.hit) })}</Row>}
          {ench && <Row k={t("Enchantement")} tone="ench">{en ? ench.best.en : ench.best.fr}{ench.cheaper && <small>{t("moins cher : {name}", { name: en ? ench.cheaper.en : ench.cheaper.fr })}</small>}</Row>}
          {goal?.score?.set && it && <Row k={t("{set} {have}/{total}", { set: goal.score.set.name, have: goal.score.set.have, total: goal.score.set.total })}>
            <ul className="gd-set">{setBonuses(it.details.set).map((b, i) => {
              const left = b.n - goal.score!.set!.have;
              return <li key={i} className={left <= 0 ? "on" : undefined}>({b.n}) {b.text} <span className="num">{bonusLabel(b, bis!)}</span>{left > 0 && <small>{tn(left, "encore {n} pièce", "encore {n} pièces")}</small>}</li>;
            })}</ul></Row>}
          {effects.length > 0 && <Row k={t("Effet")}>{effects.map((e, i) => <span key={i} className="gd-fx"><b>{label[e.trigger]}{en ? ": " : " : "}</b>{e.text}</span>)}</Row>}
        </dl>
        {rated && bis && edit && (
          <div className="gd-rate">
            <EffectRater bis={bis} item={rated} />
            <p>{bis.ratings[rated.id] === undefined ? t("Ton avis compte dans ton score, pas dans celui des autres.")
              : sc ? t("Ton score : {a} + {b} = {c}", { a: fmt(sc.total - sc.fx), b: sc.fx, c: fmt(sc.total) }) : ""}</p>
            {guildLine(bis, rated.id) && <p>{guildLine(bis, rated.id)}</p>}
            {bis.rateError && <p className="t-bad" role="alert">{t("Avis non enregistré : {why}", { why: bis.rateError })}</p>}
          </div>
        )}
      </div>
      {edit && (
        <div className="gd-acts">
          {!inGoal ? <button type="button" className="btn" onClick={edit.onSeeGoal}><UiIcon name="star" />{t("Voir l'objectif BiS")}</button> : <>
            {!hasGoal && g.cur?.trim() && <button type="button" className="btn" onClick={edit.onAdopt}><UiIcon name="star" />{t("En faire l'objectif")}</button>}
            <button type="button" className="btn" onClick={edit.onChoose}><UiIcon name="swap" />{hasGoal ? t("Changer d'objectif") : t("Choisir un objectif")}</button>
            {hasGoal && !(g.curId && g.curId === g.bisId) && <button type="button" className="btn" onClick={() => edit.onGot(!g.got)}><UiIcon name={g.got ? "close" : "check"} />{g.got ? t("Pas encore obtenu") : t("Marquer comme obtenu")}</button>}
          </>}
        </div>
      )}
    </>
  );
}
