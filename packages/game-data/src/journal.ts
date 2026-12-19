import { instanceMapId } from "./instances";
import { bossKey, RAID_INSTANCES } from "./prep";
import { RAID_LOOT, RAID_TOKENS } from "./raid-loot";

/**
 * Journal de raid : catalogue des boss des trois raids suivis (Barrow Deeps, Hyjal Summit, Onyxia), format des
 * tactiques et fichier Lua généré pour l'addon (`addon/ForeverRoster/JournalData.lua`). L'API et le site lisent ce
 * module ; l'addon lit le fichier généré.
 */

/** Les trois raids du Journal (clés de RAID_INSTANCES). */
export const JOURNAL_RAIDS = ["bd", "hyjal", "ony"] as const;
export type JournalRaid = (typeof JOURNAL_RAIDS)[number];
const isJournalRaid = (k: string): k is JournalRaid => (JOURNAL_RAIDS as readonly string[]).includes(k);

export const TACTIC_ROLES = ["tank", "heal", "melee", "ranged"] as const;
export const TACTIC_BLOCKS = [...TACTIC_ROLES, "spells"] as const;
export type TacticRole = (typeof TACTIC_ROLES)[number];
export type TacticBlock = (typeof TACTIC_BLOCKS)[number];

/** Plafonds d'une tactique : 4 phases de 40 caractères, 5 points de 160 caractères par rôle, 8 sorts. */
export const TACTIC_LIMITS = { phases: 4, phase: 40, points: 5, point: 160, spells: 8 } as const;

/** Tactique en clair d'un boss : phases, un bloc de points par rôle, sorts (« Nom : effet » sur une ligne). */
export interface Tactic { phases: string[]; tank: string[]; heal: string[]; melee: string[]; ranged: string[]; spells: string[] }

/** Tactique de base, en deux langues, avec sa référence et la date du relevé. `unsure` : pas encore vérifiée en jeu. */
export interface BaseTactic { fr: Tactic; en: Tactic; ref: string; at: string; unsure?: boolean }

/** Clé d'un boss dans le Journal : « ony:onyxia ». */
export function journalBossKey(raidKey: string, bossName: string): string {
  return `${raidKey}:${bossKey(bossName)}`;
}

/**
 * Noms que le jeu donne à un boss quand ils diffèrent du catalogue (clé du Journal → noms). Vide tant que le relevé
 * des noms en jeu n'est pas fait.
 */
export const BOSS_ALIASES: Record<string, string[]> = {};

/** Clé du Journal d'un boss à partir du nom donné par le jeu (nom du catalogue ou alias) ; null si inconnu. */
export function matchJournalBoss(raidKey: string, gameName: string, aliases: Record<string, string[]> = BOSS_ALIASES): string | null {
  const inst = isJournalRaid(raidKey) ? RAID_INSTANCES.find(i => i.key === raidKey) : undefined;
  const k = bossKey(gameName);
  if (!inst || !k) return null;
  for (const boss of inst.bosses) {
    const key = journalBossKey(raidKey, boss.name);
    if (bossKey(boss.name) === k || (aliases[key] ?? []).some(a => bossKey(a) === k)) return key;
  }
  return null;
}

export interface JournalBoss { key: string; name: string; encounterId: number | null; npcIds: number[]; aliases: string[]; loot: number[] }

/** Boss d'un raid du Journal, dans l'ordre de RAID_INSTANCES ; butin : objets de RAID_LOOT puis jetons de RAID_TOKENS. */
export function journalBosses(raidKey: string): JournalBoss[] {
  const inst = isJournalRaid(raidKey) ? RAID_INSTANCES.find(i => i.key === raidKey) : undefined;
  if (!inst) return [];
  return inst.bosses.map(boss => {
    const key = journalBossKey(raidKey, boss.name);
    const items = RAID_LOOT.filter(e => e.instance === inst.name && bossKey(e.boss) === bossKey(boss.name)).flatMap(e => e.items);
    const tokens = Object.entries(RAID_TOKENS)
      .filter(([, t]) => t.instance === inst.name && t.boss !== undefined && bossKey(t.boss) === bossKey(boss.name))
      .map(([id]) => Number(id)).sort((a, b) => a - b);
    return { key, name: boss.name, encounterId: boss.encounterId, npcIds: [...boss.npcIds], aliases: [...(BOSS_ALIASES[key] ?? [])], loot: [...items, ...tokens] };
  });
}

/** Tactiques de base, par clé du Journal. Textes écrits pour Forever Roster ; chaque boss a sa référence. */
export const BASE_TACTICS: Record<string, BaseTactic> = {
  "ony:onyxia": {
    fr: {
      phases: ["Au sol jusqu'à 65 %", "En l'air jusqu'à 40 %", "Au sol, jusqu'à la fin"],
      tank: [
        "Phase 1 : garder Onyxia de profil, dos au mur, souffle de flammes loin du raid",
        "Ne jamais la laisser tourner : queue et souffle touchent derrière et devant",
        "Phase 3 : la reprendre dès qu'elle se pose, sans attendre le rugissement",
      ],
      heal: [
        "Soigner le tank en priorité, puis les dégâts de zone des whelps",
        "Phase 2 : se disperser, la boule de feu touche une cible au hasard",
        "Phase 3 : se soigner vite après la peur, les fissures de lave piquent",
      ],
      melee: [
        "Rester sur le flanc, jamais devant (souffle) ni derrière (queue)",
        "Phase 2 : tuer les whelps qui sortent des grottes, puis revenir sur elle",
        "Phase 3 : éviter les fissures de lave au sol",
      ],
      ranged: [
        "Phase 2 : se répartir dans la salle, la boule de feu vise une cible au hasard",
        "Se mettre à l'abri du souffle profond : changer de côté dès qu'il part",
        "Phase 3 : rester loin des fissures de lave et frapper sans s'arrêter",
      ],
      spells: [
        "Souffle de flammes : cône devant elle, gros dégâts de feu",
        "Balayage de queue : repousse ceux qui sont derrière, vers les œufs de whelps",
        "Boule de feu : cible au hasard en phase 2, dégâts de feu à distance",
        "Souffle profond : vague de feu qui traverse la salle en phase 2",
        "Rugissement : peur sur tout le raid en phase 3",
      ],
    },
    en: {
      phases: ["On the ground until 65%", "In the air until 40%", "On the ground to the end"],
      tank: [
        "Phase 1: hold Onyxia sideways with her back to the wall, Flame Breath away from the raid",
        "Never let her turn: tail and breath hit behind and in front",
        "Phase 3: pick her up as soon as she lands, don't wait for the roar",
      ],
      heal: [
        "Heal the tank first, then the area damage from the whelps",
        "Phase 2: spread out, Fireball hits a random target",
        "Phase 3: heal up fast after the fear, lava fissures sting",
      ],
      melee: [
        "Stay on her flank, never in front (breath) or behind (tail)",
        "Phase 2: kill the whelps coming out of the caves, then go back to her",
        "Phase 3: avoid the lava fissures on the ground",
      ],
      ranged: [
        "Phase 2: spread across the room, Fireball picks a random target",
        "Get out of the Deep Breath: switch sides as soon as it starts",
        "Phase 3: stay away from the lava fissures and keep casting",
      ],
      spells: [
        "Flame Breath: cone in front of her, heavy fire damage",
        "Tail Sweep: knocks back whoever stands behind her, toward the whelp eggs",
        "Fireball: random target in phase 2, ranged fire damage",
        "Deep Breath: wave of fire across the room in phase 2",
        "Bellowing Roar: fears the whole raid in phase 3",
      ],
    },
    ref: "https://www.wowhead.com/classic/npc=10184/onyxia",
    at: "2026-12-19",
    unsure: true,
  },
};

const EMPTY_TACTIC: Tactic = { phases: [], tank: [], heal: [], melee: [], ranged: [], spells: [] };

/** Texte d'une ligne de tactique : sans `;`, `|` ni retour à la ligne (séparateurs du format FRJ). */
const cleanLine = (s: string): string => s.replace(/[;|\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/** Bloc de tactique nettoyé : lignes sans `;` ni `|` ni retour à la ligne, non vides, dans les plafonds. */
export function sanitizeTacticBlock(lines: string[], block: TacticBlock): string[] {
  const max = block === "spells" ? TACTIC_LIMITS.spells : TACTIC_LIMITS.points;
  return lines.map(cleanLine).filter(Boolean).slice(0, max).map(l => Array.from(l).slice(0, TACTIC_LIMITS.point).join("").trim());
}

/** Tactique de base dont les blocs retouchés (rôle ou sorts) sont remplacés ; les autres blocs et les phases restent. */
export function mergeTactic(base: Tactic | null, edits: Partial<Record<TacticBlock, string[]>>): Tactic {
  const out: Tactic = { ...EMPTY_TACTIC, ...(base ?? {}) };
  for (const block of TACTIC_BLOCKS) {
    const edit = edits[block];
    if (edit) out[block] = sanitizeTacticBlock(edit, block);
  }
  return out;
}

/* ---------- Fichier Lua généré ---------- */

/** Chaîne Lua entre guillemets (`\`, `"` et retours à la ligne échappés). */
const q = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n")}"`;
const list = (xs: string[]): string => `{ ${xs.map(q).join(", ")} }`;
const nums = (xs: number[]): string => `{ ${xs.join(", ")} }`;

function tacticLua(t: Tactic): string {
  return `{ ${(["phases", ...TACTIC_BLOCKS] as const).map(k => `${k} = ${list(t[k])}`).join(", ")} }`;
}

/** Contenu de `addon/ForeverRoster/JournalData.lua` : boss, butin et tactiques de base des trois raids. */
export function journalLua(): string {
  const out: string[] = [
    "-- Fichier généré par packages/game-data (journal.ts) : ne pas modifier à la main.",
    "local _, ns = ...",
    "",
    "ns.JournalData = { raids = {",
  ];
  for (const raidKey of JOURNAL_RAIDS) {
    const inst = RAID_INSTANCES.find(i => i.key === raidKey)!;
    const mapId = instanceMapId(inst.name);
    out.push(`  { key = ${q(raidKey)}, name = ${q(inst.name)},${mapId === null ? "" : ` mapId = ${mapId},`} bosses = {`);
    for (const boss of journalBosses(raidKey)) {
      const tactic = BASE_TACTICS[boss.key];
      const t = tactic
        ? `, tactic = { fr = ${tacticLua(tactic.fr)}, en = ${tacticLua(tactic.en)}, ref = ${q(tactic.ref)}, at = ${q(tactic.at)}, unsure = ${tactic.unsure ? "true" : "false"} }`
        : "";
      out.push(`    { key = ${q(boss.key)}, name = ${q(boss.name)}, encounterId = ${boss.encounterId ?? "nil"}, npcIds = ${nums(boss.npcIds)}, aliases = ${list(boss.aliases)}, loot = ${nums(boss.loot)}${t} },`);
    }
    out.push("  }, sheets = {} },");
  }
  out.push("} }", "");
  return out.join("\n");
}
