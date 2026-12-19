import { gameName, type GroupExportShare } from "./addon";
import { sanitizeTacticBlock, type TacticBlock } from "./journal";
import { sealGroupBlock } from "./share";

/**
 * Bloc du Journal de raid pour l'addon (format « FRJ », version 1, addon 1.12.0) : ce qui est propre à la guilde ou qui
 * bouge (plans de salle, retouches de la tactique, place des boss sur la carte, chances de butin). Bloc signé à part du
 * bloc FRG (plein), placé AVANT les blocs FRG dans le même texte : un addon plus ancien l'ignore (F.ParseFRG n'écoute
 * rien avant un en-tête FRG). Spécification : docs/addon-format.md, section « Bloc du Journal (FRJ) ».
 *
 *   FRJ;1;<groupe>;<généré le>;<nom>
 *   P;<raid>;<n>;<clé du boss>;<version>
 *   Q;<raid>;<n>;<marqueur 1-8>;<rôle t|m|r|h|a>;<x>;<y>;<nom>;<prénoms,>
 *   K;<clé du boss>;<feuille>;<x>;<y>;<cadre x>;<cadre y>;<cadre l>;<cadre h>
 *   C;<clé du boss>;<kills>;<objet>:<n>,<objet>:<n>
 *   E;<clé du boss>;<bloc>;<version>;<point>|<point>
 *   M;<prénoms>
 *   Z;<clé>;<signature>
 *   END;<nombre de lignes P, Q, K, C et E>
 */

export const JOURNAL_FORMAT_VERSION = 1;
/** Taille au plus du bloc entier (signature et END compris) : sous la limite du partage de l'addon (60 000 octets). */
export const MAX_JOURNAL_BYTES = 59_000;
/** Plafonds d'un plan de salle (design) : 8 positions, nom de 24 caractères, 10 persos par position. */
export const PLAN_LIMITS = { positions: 8, name: 24, names: 10 } as const;

export type PlanRole = "t" | "m" | "r" | "h" | "a";
const PLAN_ROLES: readonly string[] = ["t", "m", "r", "h", "a"];

export interface JournalPlace { boss: string; sheet: number; x: number; y: number; frame: { x: number; y: number; w: number; h: number } | null }
export interface JournalPlanPosition { marker: number; role: PlanRole; x: number; y: number; name: string; names: string[] }
export interface JournalExport {
  /** Plans de salle par raid (`at` : date du raid, secondes Unix, 0 sans date), un par boss. */
  plans: { raidId: string; at: number; bosses: { boss: string; version: number; positions: JournalPlanPosition[] }[] }[];
  /** Retouches de la tactique, boss des raids les plus proches d'abord (ordre gardé tel quel). */
  edits: { boss: string; block: TacticBlock; version: number; lines: string[] }[];
  places: JournalPlace[];
  chances: { boss: string; kills: number; items: Record<number, number> }[];
}

/** Champ sans séparateur du format (« ; », « | », retours à la ligne), espaces resserrés. */
const clean = (s: string) => s.replace(/[;|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
const int = (n: number) => (Number.isFinite(n) ? Math.round(n) : 0);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, int(n)));
/** Coordonnée de la carte ou du plan : entier de 0 à 1000. */
const coord = (n: number) => clamp(n, 0, 1000);
const byteLen = (lines: string[]) => lines.reduce((n, l) => n + new TextEncoder().encode(l).length + 1, 0);
/** Prénoms en jeu sans « , » (séparateur de la liste), sans doublon, dans l'ordre donné. */
const names = (list: string[]) => [...new Set(list.map(n => gameName(n).replace(/,/g, "")).filter(Boolean))];
/** Persos du groupe (ligne M) : comme la ligne M du FRG (prénoms en jeu, sans doublon, triés). */
const members = (list: string[]) => [...new Set(list.map(gameName).filter(Boolean))].sort((a, b) => a.localeCompare(b)).join(",");

function planLines(raidId: string, n: number, plan: JournalExport["plans"][number]["bosses"][number]): string[] {
  const raid = clean(raidId);
  return [
    ["P", raid, n, clean(plan.boss), int(plan.version)].join(";"),
    ...plan.positions.filter(p => PLAN_ROLES.includes(p.role)).slice(0, PLAN_LIMITS.positions).map(p => ["Q", raid, n, clamp(p.marker, 1, 8), p.role,
      coord(p.x), coord(p.y), Array.from(clean(p.name)).slice(0, PLAN_LIMITS.name).join("").trim(), names(p.names).slice(0, PLAN_LIMITS.names).join(",")].join(";")),
  ];
}
const placeLine = (p: JournalPlace) => ["K", clean(p.boss), int(p.sheet), coord(p.x), coord(p.y),
  ...(p.frame ? [coord(p.frame.x), coord(p.frame.y), coord(p.frame.w), coord(p.frame.h)] : ["", "", "", ""])].join(";");
const chanceLine = (c: JournalExport["chances"][number]) => ["C", clean(c.boss), Math.max(0, int(c.kills)),
  Object.entries(c.items).map(([id, n]) => [int(Number(id)), Math.max(0, int(n))] as const).filter(([id]) => id > 0)
    .sort((a, b) => a[0] - b[0]).map(([id, n]) => `${id}:${n}`).join(",")].join(";");
const editLine = (e: JournalExport["edits"][number]) => ["E", clean(e.boss), e.block, int(e.version), sanitizeTacticBlock(e.lines, e.block).join("|")].join(";");

/** Place gardée pour la ligne Z (RSA 2048 : 344 caractères de base64, plus « Z;<keyId>; ») et pour END. */
const SEAL_RESERVE = 400;

/**
 * Bloc FRJ d'un groupe. `share` : le même objet que pour groupAddonExport (persos du groupe, signataire). Chaîne vide
 * quand il n'y a rien à dire. Bloc trop gros : dans l'ordre, plans du raid le plus proche de `generatedAt` (un plan
 * entier ou rien), places (K), chances (C), retouches (E, dans l'ordre donné), puis plans des autres raids, du plus
 * proche au plus lointain ; ce qui ne tient plus est laissé de côté, jamais coupé.
 */
export function journalAddonExport(group: { id: string; name: string }, generatedAt: number, data: JournalExport, share: GroupExportShare = {}): string {
  const raids = data.plans.filter(r => r.bosses.length)
    // Sans date : après tous les raids datés
    .map(r => ({ r, d: r.at > 0 ? Math.abs(r.at - generatedAt) : Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.d - b.d).map(x => x.r);
  if (!raids.length && !data.edits.length && !data.places.length && !data.chances.length) return "";

  const header = `FRJ;${JOURNAL_FORMAT_VERSION};${clean(group.id)};${int(generatedAt)};${clean(group.name)}`;
  const m = `M;${members(share.members ?? [])}`;
  let room = MAX_JOURNAL_BYTES - byteLen([header, m]) - SEAL_RESERVE;
  // Chaque morceau (un plan, une ligne) passe entier ou pas du tout ; un morceau trop gros n'empêche pas les suivants
  const take = (pieces: string[][]) => pieces.filter(p => {
    const cost = byteLen(p);
    if (cost > room) return false;
    room -= cost;
    return true;
  });
  const plansOf = (r: JournalExport["plans"][number]) => r.bosses.map((b, i) => planLines(r.raidId, i + 1, b));
  const near = raids[0] ? take(plansOf(raids[0])) : [];
  const places = take(data.places.map(p => [placeLine(p)]));
  const chances = take(data.chances.map(c => [chanceLine(c)]));
  const edits = take(data.edits.map(e => [editLine(e)]));
  const far = take(raids.slice(1).flatMap(plansOf));

  const body = [...near, ...far, ...places, ...chances, ...edits].flat();
  return sealGroupBlock("FRJ", [header, ...body, m], body.length, share.sign);
}
