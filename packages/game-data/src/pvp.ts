/**
 * Suivi JcJ (addon 1.14.0, 01/01/2027) : rangs, champs de bataille, lignes PV (site → jeu) et PR, PU, PB, PM, PG (jeu → site).
 * Spec : docs/superpowers/specs/2026-12-31-jcj-site-design.md ; format : docs/addon-format.md.
 */
export const PVP_MAX_RANK = 14;
export const PVP_RESULTS = ["w", "l", "d", "q"] as const;
/** w victoire, l défaite, d match nul, q partie quittée. */
export type PvpResult = (typeof PVP_RESULTS)[number];

export interface PvpTally { w: number; l: number; d: number }
export interface PvpUp { rank: number; at: number; games: number }
/** Une partie, repérée par (perso, `at`) ; `cap` : jouée au plafond de la semaine (hors de l'estimation). */
export interface PvpGame {
  at: number; season: number; map: number; result: PvpResult; duration: number | null; wait: number | null; points: number | null; honor: number | null;
  kills: number | null; deaths: number | null; damage: number | null; healing: number | null; cap: boolean;
}
export interface PvpSummary {
  season: number; level: number; total: number; cap: number; max: number;
  /** Total de points de chaque rang (indice 0 : rang 1), relevé dans le jeu. */
  steps: number[];
  ups: PvpUp[]; left: number; maps: Record<number, PvpTally>;
  /** Noms des champs de bataille tels que le jeu les donne (langue du client) : repli pour ceux que le site ne connaît pas. */
  names: Record<number, string>;
}
export interface PvpExport { summary: PvpSummary | null; games: PvpGame[] }

/** Titres du jeu, du rang 1 au rang 14. */
export const PVP_TITLES: Record<"Horde" | "Alliance", { fr: string; en: string }[]> = {
  Horde: [["Éclaireur", "Scout"], ["Grunt", "Grunt"], ["Sergent", "Sergeant"], ["Sergent-chef", "Senior Sergeant"], ["Adjudant", "First Sergeant"], ["Garde de pierre", "Stone Guard"],
    ["Garde de sang", "Blood Guard"], ["Légionnaire", "Legionnaire"], ["Centurion", "Centurion"], ["Champion", "Champion"], ["Lieutenant général", "Lieutenant General"],
    ["Général", "General"], ["Seigneur de guerre", "Warlord"], ["Grand seigneur de guerre", "High Warlord"]].map(([fr, en]) => ({ fr: fr!, en: en! })),
  Alliance: [["Soldat", "Private"], ["Caporal", "Corporal"], ["Sergent", "Sergeant"], ["Sergent-chef", "Master Sergeant"], ["Sergent-major", "Sergeant Major"], ["Chevalier", "Knight"],
    ["Chevalier-lieutenant", "Knight-Lieutenant"], ["Chevalier-capitaine", "Knight-Captain"], ["Chevalier-champion", "Knight-Champion"], ["Lieutenant-commandant", "Lieutenant Commander"],
    ["Commandant", "Commander"], ["Maréchal", "Marshal"], ["Grand maréchal", "Field Marshal"], ["Connétable", "Grand Marshal"]].map(([fr, en]) => ({ fr: fr!, en: en! })),
};
/** Ce que chaque rang permet d'acheter (article de Blizzard du 07/10/2026). */
export const PVP_REWARDS: { fr: string; en: string }[] = [
  { fr: "Tabard", en: "Tabard" }, { fr: "Bijou JcJ", en: "PvP trinket" }, { fr: "Cape", en: "Cloak" }, { fr: "Collier", en: "Necklace" }, { fr: "Potions de combat", en: "Combat potions" },
  { fr: "Tabard d'élite", en: "Elite tabard" }, { fr: "Étendard de bataille", en: "Battle standard" }, { fr: "Amélioration épique : poignets et ceinture", en: "Epic upgrade: bracers and belt" },
  { fr: "Amélioration épique : bottes", en: "Epic upgrade: boots" }, { fr: "Amélioration épique : gants", en: "Epic upgrade: gloves" }, { fr: "Montures", en: "Mounts" },
  { fr: "Amélioration épique : jambes et épaules", en: "Epic upgrade: legs and shoulders" }, { fr: "Amélioration épique : torse et casque", en: "Epic upgrade: chest and helm" }, { fr: "Armes épiques", en: "Epic weapons" },
];
/** Champs de bataille connus par leur numéro d'instance ; les autres gardent le nom donné par le jeu. */
const PVP_MAPS: Record<number, { fr: string; en: string }> = {
  489: { fr: "Goulet des Chanteguerres", en: "Warsong Gulch" }, 529: { fr: "Bassin d'Arathi", en: "Arathi Basin" }, 30: { fr: "Vallée d'Alterac", en: "Alterac Valley" },
};
export const pvpMapName = (id: number, lang: "fr" | "en", names: Record<number, string> = {}) => PVP_MAPS[id]?.[lang] ?? names[id] ?? "?";
export const pvpTitle = (rank: number, faction: string, lang: "fr" | "en") => PVP_TITLES[faction === "Alliance" ? "Alliance" : "Horde"][rank - 1]?.[lang] ?? null;

/** Victoires, défaites et nuls, tous champs de bataille confondus. */
export const pvpTally = (maps: Record<number, PvpTally>): PvpTally =>
  Object.values(maps).reduce((s, m) => ({ w: s.w + m.w, l: s.l + m.l, d: s.d + m.d }), { w: 0, l: 0, d: 0 });

/** Part du chemin vers le rang suivant (0 à 1). */
export function pvpProgress(s: Pick<PvpSummary, "level" | "total" | "steps">): number {
  const from = s.level ? s.steps[s.level - 1] ?? 0 : 0, to = s.steps[s.level];
  return to && to > from ? Math.min(1, Math.max(0, (s.total - from) / (to - from))) : 0;
}

export type PvpEstimate = { capped: true } | { capped: false; games: number; wins: number; rough: boolean; beyond: boolean };
/**
 * Parties avant un rang, mêmes règles que l'addon (Pvp.lua, P.Estimate) : moyenne des 20 dernières parties, sans celles
 * quittées ou jouées au plafond ; sous 5 parties, 62,5 points (100 par victoire, 25 par défaite). `games` : la plus récente d'abord.
 */
export function pvpEstimate(s: PvpSummary, games: Pick<PvpGame, "result" | "points" | "cap">[], rank: number): PvpEstimate | null {
  const need = s.steps[rank - 1];
  if (!need || rank <= s.level) return null;
  if (s.cap > 0 && s.level >= s.cap && s.level < s.max) return { capped: true };
  const used = games.filter(g => g.result !== "q" && g.points !== null && !g.cap).slice(0, 20);
  const sum = used.reduce((n, g) => n + g.points!, 0), won = used.filter(g => g.result === "w");
  const rough = used.length < 5 || sum <= 0;
  const average = rough ? 62.5 : sum / used.length;
  const wonSum = won.reduce((n, g) => n + g.points!, 0);
  const win = !rough && wonSum > 0 ? wonSum / won.length : 100;
  const missing = Math.max(1, need - s.total);
  return { capped: false, games: Math.ceil(missing / average), wins: Math.ceil(missing / win), rough, beyond: s.cap > 0 && rank > s.cap };
}

/** Ligne PV : persos dont le joueur a activé le suivi, avec l'heure d'activation (secondes Unix). `name` : prénom en jeu. */
export const pvpLine = (chars: { name: string; since: number }[]) =>
  `PV;${[...new Map(chars.filter(c => c.name).map(c => [c.name, c])).values()].sort((a, b) => a.name.localeCompare(b.name)).map(c => `${c.name}:${Math.floor(c.since)}`).join(",")}`;

/** Parties lues par bloc, au plus (l'addon en écrit 200). */
export const PVP_MAX_GAMES_PER_BLOCK = 400;
const nat = (s: string | undefined, max: number) => (/^\d{1,12}$/.test(s ?? "") && Number(s) <= max ? Number(s) : null);
const BIG = 2_000_000_000;

/** Lit une ligne PR, PU, PB, PM ou PG d'un bloc FRC ; un champ invalide : ligne (ou entrée) ignorée sans erreur. PR vient en premier. */
export function readPvpLine(f: string[], out: PvpExport): void {
  const s = out.summary;
  if (f[0] === "PR") {
    const [season, level, total, cap, max] = [nat(f[1], 999), nat(f[2], PVP_MAX_RANK), nat(f[3], BIG), nat(f[4], PVP_MAX_RANK), nat(f[5], PVP_MAX_RANK)];
    // Totaux des rangs vides : le jeu ne les a pas encore donnés, le reste compte quand même
    const steps = (f[6] ? f[6].split(",") : []).map(x => nat(x, BIG));
    if (season === null || level === null || total === null || cap === null || !max) return;
    if (steps.length > PVP_MAX_RANK || steps.some((x, i) => x === null || (i > 0 && x <= steps[i - 1]!))) return;
    out.summary = { season, level, total, cap, max, steps: steps as number[], ups: [], left: 0, maps: {}, names: {} };
  } else if (f[0] === "PU" && s && nat(f[1], 999) === s.season) {
    for (const p of (f[2] ?? "").split(",")) {
      const [r, at, games] = p.split(":").map(x => nat(x, BIG));
      if (r && r <= PVP_MAX_RANK && at && games != null && !s.ups.some(u => u.rank === r)) s.ups.push({ rank: r, at, games });
    }
  } else if (f[0] === "PB" && s && nat(f[1], 999) === s.season) {
    s.left = nat(f[2], 1e6) ?? 0;
    for (const p of (f[3] ?? "").split(",").slice(0, 30)) {
      const [id, w, l, d] = p.split(":").map(x => nat(x, 1e6));
      if (id && w != null && l != null && d != null) s.maps[id] = { w, l, d };
    }
  } else if (f[0] === "PM" && s) {
    const id = nat(f[1], 1e6), name = (f[2] ?? "").replace(/[\p{Cc}|]/gu, "").trim().slice(0, 40);
    if (id && name && Object.keys(s.names).length < 30) s.names[id] = name;
  } else if (f[0] === "PG" && out.games.length < PVP_MAX_GAMES_PER_BLOCK) {
    const at = nat(f[1], 4_000_000_000), season = nat(f[2], 999), map = nat(f[3], 1e6), result = f[4] as PvpResult;
    if (!at || season === null || map === null || !PVP_RESULTS.includes(result) || out.games.some(g => g.at === at)) return;
    const v = (i: number) => nat(f[i], BIG);
    out.games.push({ at, season, map, result, duration: v(5), wait: v(6), points: v(7), honor: v(8), kills: v(9), deaths: v(10), damage: v(11), healing: v(12), cap: f[13] === "1" });
  }
}
