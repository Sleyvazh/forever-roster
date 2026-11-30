/**
 * Résumé d'un rapport Warcraft Logs (chantier « podium », 30/11/2026). Calcul pur sur une forme normalisée : le serveur
 * lit l'API v2 (GraphQL) et la ramène à `WclNormalized` (apps/api/src/lib/wcl.ts).
 *
 * Choix de Flo : podium des 3 meilleurs DPS moyens sur les combats de boss, joueurs au rôle DPS seulement ; prix Ange
 * gardien, Rempart, Silence !, Antidote, Purge !, Toujours debout ; morts comptées pour tout le raid, jamais nommées.
 */

const CODE = /^[A-Za-z0-9]{16}$/;

/** Code d'un rapport : lien `https://<sous-domaine>.warcraftlogs.com/reports/<code>` ou code seul ; null sinon. */
export function parseReportCode(input: string): string | null {
  const s = input.trim();
  if (CODE.test(s)) return s;
  let url: URL;
  try { url = new URL(s); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "warcraftlogs.com" && !host.endsWith(".warcraftlogs.com")) return null;
  const m = /^\/reports\/([A-Za-z0-9]{16})\/?$/.exec(url.pathname);
  return m?.[1] ?? null;
}

export type WclRole = "tank" | "healer" | "dps";

export interface WclFight { id: number; name: string; kill: boolean; startTime: number; endTime: number; players: number[] }

/** Rapport ramené à l'essentiel : combats de boss seulement, chiffres par identifiant d'acteur. */
export interface WclNormalized {
  title: string;
  startTime: number;
  endTime: number;
  zone: string | null;
  fights: WclFight[];
  actors: { id: number; name: string; cls: string }[];
  roles: Record<number, WclRole>;
  damageDone: Record<number, number>;
  /** Soins effectifs (sans le surplus). */
  healing: Record<number, number>;
  damageTaken: Record<number, number>;
  interrupts: Record<number, number>;
  /** Dissipations sur des alliés (poisons, maladies, malédictions, magie retirés). */
  dispelsFriendly: Record<number, number>;
  /** Dissipations sur des ennemis (buffs retirés, Tir tranquillisant compris). */
  dispelsEnemy: Record<number, number>;
  deaths: { id: number; fight: number }[];
}

export type PrizeKey = "guardian" | "bulwark" | "silence" | "antidote" | "purge" | "standing";
export const PRIZE_KEYS: PrizeKey[] = ["guardian", "bulwark", "silence", "antidote", "purge", "standing"];

export interface SummaryName { name: string; cls: string }

export interface RaidLogSummary {
  title: string;
  zone: string | null;
  startTime: number;
  endTime: number;
  /** Du début du premier combat de boss à la fin du dernier. */
  durationMs: number;
  bosses: { name: string; kill: boolean; tries: number }[];
  kills: number;
  wipes: number;
  /** Morts sur les combats de boss, tout le raid. */
  deaths: number;
  podium: (SummaryName & { dps: number; damage: number })[];
  prizes: { key: PrizeKey; names: SummaryName[]; value: number }[];
  /** Chiffres de chaque joueur (gardés pour les hauts faits ; pas affichés tels quels). */
  players: (SummaryName & { role: WclRole; damage: number; dps: number; healing: number; taken: number; interrupts: number; dispels: number; deaths: number; fights: number })[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export function summarizeReport(n: WclNormalized): RaidLogSummary {
  const fights = [...n.fights].sort((a, b) => a.startTime - b.startTime);
  if (!fights.length) throw new Error("no-boss");

  // Boss dans l'ordre du premier essai ; un boss tué compte les essais jusqu'au premier kill inclus, sinon tous
  const bosses: RaidLogSummary["bosses"] = [];
  for (const f of fights) {
    let b = bosses.find(x => x.name === f.name);
    if (!b) { b = { name: f.name, kill: false, tries: 0 }; bosses.push(b); }
    if (b.kill) continue;
    b.tries++;
    if (f.kill) b.kill = true;
  }
  const kills = fights.filter(f => f.kill).length;
  const wipes = fights.filter(f => !f.kill).length;

  const actor = new Map(n.actors.map(a => [a.id, a]));
  const present = new Map<number, { ms: number; fights: Set<number> }>();
  for (const f of fights) for (const id of f.players) {
    const p = present.get(id) ?? { ms: 0, fights: new Set<number>() };
    p.ms += Math.max(0, f.endTime - f.startTime);
    p.fights.add(f.id);
    present.set(id, p);
  }
  const deathsOf = new Map<number, number>();
  const fightIds = new Set(fights.map(f => f.id));
  const deaths = n.deaths.filter(d => fightIds.has(d.fight));
  for (const d of deaths) deathsOf.set(d.id, (deathsOf.get(d.id) ?? 0) + 1);

  const num = (r: Record<number, number>, id: number) => Math.max(0, r[id] ?? 0);
  const rows: (RaidLogSummary["players"][number] & { id: number })[] = [];
  for (const [id, p] of present) {
    const a = actor.get(id);
    if (!a) continue;
    const damage = num(n.damageDone, id);
    rows.push({
      id, name: a.name, cls: a.cls, role: n.roles[id] ?? "dps", damage, dps: p.ms > 0 ? damage / (p.ms / 1000) : 0,
      healing: num(n.healing, id), taken: num(n.damageTaken, id), interrupts: num(n.interrupts, id),
      dispels: num(n.dispelsFriendly, id) + num(n.dispelsEnemy, id), deaths: deathsOf.get(id) ?? 0, fights: p.fights.size,
    });
  }
  rows.sort(byName);
  const players: RaidLogSummary["players"] = rows.map(({ id: _id, ...p }) => p);

  const podium = players.filter(p => p.role === "dps" && p.damage > 0)
    .sort((a, b) => b.dps - a.dps || b.damage - a.damage || byName(a, b)).slice(0, 3)
    .map(p => ({ name: p.name, cls: p.cls, dps: p.dps, damage: p.damage }));

  const prizes: RaidLogSummary["prizes"] = [];
  const best = (key: PrizeKey, values: Record<number, number>, onlyRole?: WclRole) => {
    let top: { id: number; v: number } | null = null;
    for (const id of present.keys()) {
      if (!actor.has(id) || (onlyRole && n.roles[id] !== onlyRole)) continue;
      const v = num(values, id);
      if (v > 0 && (!top || v > top.v || (v === top.v && actor.get(id)!.name.localeCompare(actor.get(top.id)!.name) < 0))) top = { id, v };
    }
    if (top) { const a = actor.get(top.id)!; prizes.push({ key, names: [{ name: a.name, cls: a.cls }], value: top.v }); }
  };
  best("guardian", n.healing);
  best("bulwark", n.damageTaken, "tank");
  best("silence", n.interrupts);
  best("antidote", n.dispelsFriendly);
  best("purge", n.dispelsEnemy);
  const first = fights[0]!, last = fights[fights.length - 1]!;
  const standing = rows.filter(p => first.players.includes(p.id) && last.players.includes(p.id) && p.deaths === 0)
    .map(p => ({ name: p.name, cls: p.cls }));
  if (standing.length) prizes.push({ key: "standing", names: standing, value: standing.length });

  return {
    title: n.title, zone: n.zone, startTime: n.startTime, endTime: n.endTime,
    durationMs: last.endTime - first.startTime, bosses, kills, wipes, deaths: deaths.length, podium, prizes, players,
  };
}
