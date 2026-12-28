import { classColor, benchSuggestion, CLASSES, roleGaps, roleOf, targetOf, type ClassName, type Role, type RoleTargets, type SignupStatus } from "@forever/game-data";
import { useState } from "react";
import { useReveal } from "./CompoBoard";
import { useGameText } from "../gameText";
import type { Character, RaidSignup } from "../api";
import { AskChip, type Reach } from "./RaidReach";
import { RoleIcon, RoleTag } from "./RoleIcon";
import { t, tn } from "../i18n";
import { signupLabel } from "../i18n/game";

/**
 * Compo assistée (lot D1) : rôles visés selon le format du raid, ce qui manque, qui peut combler (inscrits non placés,
 * off-spec, alts des inscrits, membres sans réponse), et qui mettre sur le banc quand il y a trop d'inscrits. Panneau ouvert
 * par « Voir qui peut venir » (CompoBoard) ; raid « 2 × 10 » : pour une compo, le banc comptant les places des deux.
 * Classes CSS « ra- ».
 */

export interface AssistEntry { key: string; name: string; cls: string; spec: string; owner: string; signup?: RaidSignup; characterId: string | null; placed: boolean; /** Placé dans l'autre compo (raid « 2 × 10 ») : jamais proposé. */ elsewhere?: boolean }
export interface BenchHistory { raids: number; stats: Record<string, { bench: number; signed: number; lastBenched: boolean }> }

const ROLES: Role[] = ["Tank", "Heal", "DPS"];
const COMING: SignupStatus[] = ["present", "late"];
const color = (cls: string) => classColor(cls);

/** Qui mettre sur le banc : plus d'inscrits « présent / en retard » que de places, toutes compos réunies. */
export function benchList({ seats, comps, targets, entries, groupChars, history }: {
  seats: number; comps: number; targets: RoleTargets; entries: AssistEntry[]; groupChars: Character[]; history: BenchHistory | undefined;
}) {
  const coming = entries.filter(e => e.signup && COMING.includes(e.signup.status));
  const all: RoleTargets = { tank: targets.tank * comps, heal: targets.heal * comps, dps: targets.dps * comps };
  const counts: Partial<Record<Role, number>> = {};
  for (const e of entries.filter(x => x.placed || x.elsewhere)) { const r = roleOf(e.spec); if (r) counts[r] = (counts[r] ?? 0) + 1; }
  const gaps = roleGaps(all, counts), charOf = new Map(groupChars.map(c => [c.id, c]));
  const canFill = (e: AssistEntry) => {
    const c = e.characterId ? charOf.get(e.characterId) : undefined;
    return [c?.spec1, c?.spec2].some(sp => { const r = sp && sp !== e.spec ? roleOf(sp) : null; return !!r && gaps[r] > 0; });
  };
  const cands = coming.map(e => ({
    key: e.key, role: roleOf(e.spec), signedAt: e.signup!.createdAt, flex: canFill(e),
    benched: e.characterId ? history?.stats[e.characterId]?.bench ?? 0 : 0, lastBenched: e.characterId ? history?.stats[e.characterId]?.lastBenched ?? false : false,
  }));
  return { coming: coming.length, keys: benchSuggestion(cands, all, seats) };
}

export function RaidAssist({ title, seats, targets, entries, groupChars, signups, history, reach, bench, onPlace, onSpec, onBench, onAsk, onClose }: {
  title: string; seats: number; targets: RoleTargets; bench: ReturnType<typeof benchList>; onClose: () => void; entries: AssistEntry[]; groupChars: Character[]; signups: RaidSignup[]; history: BenchHistory | undefined;
  /** Relances et demandes (lot D2) : sans elles, pas de bouton « Demander ». */
  reach?: Reach;
  onPlace: (key: string) => void; onSpec: (signupId: string, spec: string) => void; onBench: (signupIds: string[]) => void;
  onAsk?: (characterId: string, spec: string) => void;
}) {
  const gt = useGameText();
  const placed = entries.filter(e => e.placed);
  const counts: Partial<Record<Role, number>> = {};
  for (const e of placed) { const r = roleOf(e.spec); if (r) counts[r] = (counts[r] ?? 0) + 1; }
  const gaps = roleGaps(targets, counts);
  const charOf = new Map(groupChars.map(c => [c.id, c]));
  const signedUsers = new Map(signups.filter(s => s.userId && s.status !== "absent").map(s => [s.userId!, s]));
  const answered = new Set(signups.filter(s => s.userId).map(s => s.userId!));
  const signedChars = new Set(signups.map(s => s.characterId).filter(Boolean) as string[]);

  type Sugg = { key: string; role: Role; name: string; cls: string; what: string; why: string; action?: { label: string; run: () => void }; ask?: { characterId: string; spec: string; userId: string } };
  const sugg: Sugg[] = [];
  for (const r of ROLES) {
    if (gaps[r] <= 0) continue;
    // 1. Inscrits pas encore placés, dans ce rôle
    for (const e of entries.filter(x => !x.placed && !x.elsewhere && x.signup && x.signup.status !== "absent" && x.signup.status !== "bench" && roleOf(x.spec) === r)) {
      sugg.push({ key: `p-${e.key}`, role: r, name: e.name, cls: e.cls, what: `${gt.specOrClass(e.cls, e.spec)} · ${e.owner}`, why: t("inscrit « {status} », pas placé", { status: signupLabel(e.signup!.status) }), action: { label: t("Placer"), run: () => onPlace(e.key) } });
    }
    // 2. Inscrits qui ont ce rôle en off-spec (non placés, ou placés dans un rôle en trop)
    for (const e of entries.filter(x => x.signup && x.characterId && !x.elsewhere && x.signup.status !== "absent" && roleOf(x.spec) !== r)) {
      const c = charOf.get(e.characterId!);
      const off = [c?.spec1, c?.spec2].find(sp => sp && sp !== e.spec && roleOf(sp) === r);
      const cur = roleOf(e.spec);
      if (!off || (e.placed && cur && gaps[cur] >= 0)) continue;
      sugg.push({ key: `o-${e.key}`, role: r, name: e.name, cls: e.cls, what: `${gt.spec(e.cls, off)} (off-spec) · ${e.owner}`, why: e.placed ? t("inscrit en {spec}, déjà placé", { spec: gt.specOrClass(e.cls, e.spec) }) : t("inscrit en {spec}", { spec: gt.specOrClass(e.cls, e.spec) }), action: { label: t("Passer en {spec}", { spec: gt.spec(e.cls, off) }), run: () => onSpec(e.signup!.id, off) } });
    }
    // 3. Alts des joueurs inscrits : le bot peut leur demander (lot D2)
    for (const c of groupChars.filter(x => !signedChars.has(x.id) && signedUsers.has(x.userId) && (roleOf(x.spec1) === r || roleOf(x.spec2) === r))) {
      const sp = roleOf(c.spec1) === r ? c.spec1 : c.spec2;
      const s = signedUsers.get(c.userId)!;
      sugg.push({ key: `a-${c.id}`, role: r, name: c.name, cls: c.cls, what: `${gt.spec(c.cls, sp)} · ${c.isMain ? t("main de {name}", { name: c.owner ?? "" }) : t("alt de {name}", { name: c.owner ?? "" })}`, why: t("{name} vient avec {char} : à lui demander", { name: c.owner ?? "", char: s.characterName ?? t("un autre perso") }), ask: { characterId: c.id, spec: sp, userId: c.userId } });
    }
    // 4. Mains des membres qui n'ont pas répondu
    for (const c of groupChars.filter(x => x.isMain && !answered.has(x.userId) && roleOf(x.spec1) === r)) {
      sugg.push({ key: `n-${c.id}`, role: r, name: c.name, cls: c.cls, what: `${gt.specOrClass(c.cls, c.spec1)} · ${t("main de {name}", { name: c.owner ?? "" })}`, why: t("pas encore répondu"), ask: { characterId: c.id, spec: c.spec1, userId: c.userId } });
    }
  }

  const toBench = bench.keys;
  const byKey = new Map(entries.map(e => [e.key, e]));

  const [more, setMore] = useState<Role | null>(null);
  // « Demander à X » : le bot écrit au joueur (Discord lié, MP du bot gardés, salon lié, raid à venir)
  const askOf = new Map((reach?.asks ?? []).map(a => [a.characterId, a]));
  const dmOk = new Set(reach?.dmUsers ?? []);
  const askable = !!reach && reach.discordLinked && reach.upcoming && !!onAsk;
  const askCell = (s: Sugg) => {
    if (!s.ask || !reach) return null;
    const done = askOf.get(s.ask.characterId);
    if (done) return <span className="ra-ask"><AskChip state={done.state} /></span>;
    if (!askable) return null;
    if (!dmOk.has(s.ask.userId)) return <span className="ra-ask small muted" title={t("Discord non lié ou messages du bot désactivés")}>{t("pas de MP")}</span>;
    const a = s.ask;
    return <button type="button" className="btn sm ghost" title={t("Le bot lui écrit en MP ; « Oui » l'inscrit avec ce perso")} onClick={() => onAsk!(a.characterId, a.spec)}>{t("Demander")}</button>;
  };
  const item = (s: Sugg) => (
    <li key={s.key}>
      <span className="ra-txt"><b style={{ color: color(s.cls) }}>{s.name}</b><small>{s.what}</small><small><i>{s.why}</i></small></span>
      {s.action && <button type="button" className="btn sm" onClick={s.action.run}>{s.action.label}</button>}
      {askCell(s)}
    </li>
  );
  return (
    <section ref={useReveal()} className="panel pad stack ra" aria-labelledby="ra-title">
      <div className="ra-head">
        <h3 id="ra-title">{title}</h3>
        {bench.coming > 0 && <span className="hint">{tn(bench.coming, "{n} inscrit « présent / en retard » pour {size} places", "{n} inscrits « présent / en retard » pour {size} places", { size: seats })}</span>}
        <button type="button" className="btn ghost sm" style={{ marginLeft: "auto" }} onClick={onClose}>{t("Fermer")}</button>
      </div>
      <div className="ra-cols">
        {ROLES.map(r => {
          const list = sugg.filter(s => s.role === r);
          const shown = more === r ? list : list.slice(0, 4);
          return (
            <div key={r} className={`ra-col ${gaps[r] > 0 ? "low" : gaps[r] < 0 ? "over" : "ok"}`}>
              <div className="ra-gap"><RoleIcon role={r} /><b className="num">{counts[r] ?? 0}/{targetOf(targets, r)}</b>
                <small>{gaps[r] > 0 ? t("il en manque {n}", { n: gaps[r] }) : gaps[r] < 0 ? t("{n} de trop", { n: -gaps[r] }) : t("complet")}</small></div>
              {gaps[r] > 0 && (list.length ? <ul className="ra-list">{shown.map(item)}</ul> : <p className="hint" style={{ margin: 0 }}>{t("Personne d'autre pour ce rôle.")}</p>)}
              {list.length > 4 && <button type="button" className="btn ghost sm" onClick={() => setMore(m => (m === r ? null : r))}>{more === r ? t("Moins") : tn(list.length - 4, "{n} autre", "{n} autres")}</button>}
            </div>
          );
        })}
      </div>

      {toBench.length > 0 && (
        <div className="ra-bench stack">
          <div><b>{t("Banc : {n} inscrits pour {size} places", { n: bench.coming, size: seats })}</b>
            <span className="hint"> · {history?.raids ? t("ceux qui y sont allés le moins souvent (sur les {n} derniers raids), jamais deux fois de suite", { n: history.raids }) : t("ceux qui y sont allés le moins souvent, jamais deux fois de suite")}</span></div>
          <ul className="ra-list ra-inline">
            {toBench.map(k => {
              const e = byKey.get(k)!;
              const st = e.characterId ? history?.stats[e.characterId] : undefined;
              return (
                <li key={k}>
                  <RoleIcon role={roleOf(e.spec)} />
                  <span className="ra-txt"><b style={{ color: color(e.cls) }}>{e.name}</b><small>{e.owner} · {t("banc {n} fois", { n: st?.bench ?? 0 })}{st?.lastBenched ? t(" · au dernier banc") : ""}</small></span>
                </li>
              );
            })}
            <li className="ra-go"><button type="button" className="btn sm primary" onClick={() => onBench(toBench.map(k => byKey.get(k)!.signup!.id))}>
              {toBench.length > 1 ? t("Mettre ces {n} persos sur le banc", { n: toBench.length }) : t("Mettre ce perso sur le banc")}
            </button></li>
          </ul>
        </div>
      )}
    </section>
  );
}
