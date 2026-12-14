/**
 * Taverne (death rolls et jetons de guilde) : formats partagés entre le site et l'addon.
 * Calendrier des versements, contrôle d'un duel, ligne FRC `DL` (duel confirmé par le perdant) et lignes FRG `TB` / `TC`
 * (soldes et accusé). Voir docs/addon-format.md.
 */
import { gameName } from "./addon";
import { zonedParts, zonedTime, GAME_TIMEZONE } from "./time";

/** Solde de départ d'un joueur, en jetons. */
export const TAVERN_START = 1000;
/** Versement hebdomadaire (mercredi 5 h, heure de Paris) ; pas de plafond. */
export const TAVERN_WEEKLY = 1000;
/** Durée de l'accusé d'un duel (jours) : au-delà, l'addon cesse de renvoyer sa confirmation. */
export const TAVERN_ACK_DAYS = 14;
/** Plus haut départ d'un duel. */
export const TAVERN_MAX_START = 1_000_000;
/**
 * Place que prennent TB et TC dans le bloc (octets), au plus : elles passent après toutes les autres lignes (plan des soins
 * compris) et n'ont que la place qui reste sous MAX_SHARED_BYTES ; TB coupe les derniers joueurs plutôt que de dépasser.
 */
export const MAX_TAVERN_BYTES = 6_000;
/** Longueur au-delà de laquelle une ligne DL n'écrit plus les jets mais leur nombre (`~n`). */
const MAX_DL_BYTES = 255;

const WEDNESDAY = 3;
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Les mercredis 5 h (heure de Paris, changements d'heure compris) dans `]from, to]`, dans l'ordre. */
export function tavernGrantTimes(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  if (!(to > from)) return out;
  const start = zonedParts(from, GAME_TIMEZONE);
  const days = Math.ceil((to.getTime() - from.getTime()) / 86400e3) + 1;
  for (let i = 0; i <= days; i++) {
    const day = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
    if (day.getUTCDay() !== WEDNESDAY) continue;
    const at = zonedTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 5, 0, GAME_TIMEZONE);
    if (at && at > from && at <= to) out.push(at);
  }
  return out;
}

/** Le premier versement strictement après `after`. */
export function nextTavernGrant(after: Date): Date {
  for (let weeks = 2; ; weeks += 2) {
    const g = tavernGrantTimes(after, new Date(after.getTime() + weeks * 7 * 86400e3))[0];
    if (g) return g;
  }
}

/** Duel confirmé par son perdant (secondes Unix). `rolls` null : liste trop longue, seul `rollCount` est connu. */
export interface DuelReport {
  groupId: string; duelId: string; loser: string; loserGuid: string | null; winner: string; winnerGuid: string | null;
  challenger: "l" | "w"; stake: number; start: number; rolls: number[] | null; rollCount: number; endedAt: number;
}

/**
 * Les jets forment-ils un duel fini, perdu par celui qu'on dit ? Chaque jet est entre 1 et le précédent (le premier ≤ départ),
 * le dernier vaut 1 (et aucun autre : un 1 met fin au duel), et c'est le perdant qui l'a fait : le lanceur du défi jette en
 * premier, puis chacun son tour.
 */
export function checkDuelRolls(start: number, rolls: number[], challenger: "l" | "w"): boolean {
  if (!rolls.length) return false;
  let prev = start;
  for (let i = 0; i < rolls.length; i++) {
    const n = rolls[i]!;
    if (!Number.isInteger(n) || n < 1 || n > prev) return false;
    if (n === 1 && i < rolls.length - 1) return false;
    prev = n;
  }
  if (rolls.at(-1) !== 1) return false;
  // le lanceur jette aux rangs pairs (0, 2…) ; le perdant fait le dernier jet
  const lastByChallenger = (rolls.length - 1) % 2 === 0;
  return lastByChallenger === (challenger === "l");
}

/** Nom d'un joueur dans une ligne : prénom en jeu, sans les séparateurs des lignes (`;` `|`) ni ceux des listes (`,` `:` `+` `?`). */
const tavernName = (n: string) => gameName(n.replace(/[,:+?]/g, " "));

/**
 * `DL;<groupe>;<duel>;<perdant>;<guid perdant>;<gagnant>;<guid gagnant>;<l|w>;<mise>;<départ>;<jets>;<fin>` : jets en
 * base 36 séparés par `,`, ou `~<nombre>` quand la ligne dépasserait 255 octets (ou que la liste n'est pas connue).
 */
export function duelLine(r: DuelReport): string {
  const line = (rolls: string) => ["DL", r.groupId, r.duelId, tavernName(r.loser), r.loserGuid ?? "", tavernName(r.winner), r.winnerGuid ?? "",
    r.challenger, r.stake, r.start, rolls, r.endedAt].join(";");
  if (r.rolls) {
    const full = line(r.rolls.map(n => n.toString(36)).join(","));
    if (bytes(full) <= MAX_DL_BYTES) return full;
  }
  return line(`~${r.rolls ? r.rolls.length : r.rollCount}`);
}

/**
 * Soldes pour l'addon. `players` : un joueur par entrée, avec ses prénoms (persos de la guilde) ; `dup` : un prénom que
 * porte aussi un autre joueur de la guilde (marqué `?`, pas de duel en jetons avec lui). `counted` / `refused` : duels
 * (identifiants) que le site a comptés ou refusés, pour l'accusé ; `ackSince` : instant (secondes Unix) depuis lequel
 * l'accusé est complet (tout duel enregistré par le site depuis lors y figure).
 */
export interface TavernExport {
  season: number; seasonStart: number; nextGrant: number;
  players: { names: string[]; balance: number; duels: number; dup?: boolean }[];
  counted: string[]; refused: string[]; ackSince: number;
}

const ackId = (id: string) => id.replace(/[;|,\s]/g, "");

/**
 * `TB;<saison>;<début>;<prochain versement>;<prénom>+<prénom>[?]:<solde>:<duels>,…` puis `TC;<comptés>;<refusés>;<depuis>`.
 * TB est écrite (sa présence veut dire « Taverne allumée ») même sans joueur ; TC aussi, vide au besoin. TC n'est jamais
 * coupée (l'appelant la garde sous son plafond et règle `ackSince` en conséquence) ; `budget` octets au plus pour
 * l'ensemble (TB, saut de ligne, TC), et TB, qui vient après TC, perd ses derniers joueurs plutôt que de dépasser. TB sans
 * joueur et TC entière ne tiennent pas dans `budget` : aucune des deux (l'addon fait comme si la Taverne était coupée,
 * plutôt que de montrer un solde faux).
 */
export function tavernLines(t: TavernExport, budget = MAX_TAVERN_BYTES): string[] {
  const ids = (xs: string[]) => xs.map(ackId).filter(Boolean).join(",");
  const tc = `TC;${ids(t.counted)};${ids(t.refused)};${Math.round(t.ackSince)}`;
  const head = `TB;${Math.round(t.season)};${Math.round(t.seasonStart)};${Math.round(t.nextGrant)};`;
  let room = budget - bytes(tc) - 1 - bytes(head);
  if (room < 0) return [];
  const entries: string[] = [];
  for (const p of t.players) {
    const names = [...new Set(p.names.map(tavernName).filter(Boolean))];
    if (!names.length) continue;
    const e = `${names.join("+")}${p.dup ? "?" : ""}:${Math.round(p.balance)}:${Math.max(0, Math.round(p.duels))}`;
    const cost = bytes(e) + (entries.length ? 1 : 0);
    if (cost > room) break;
    room -= cost;
    entries.push(e);
  }
  return [head + entries.join(","), tc];
}
