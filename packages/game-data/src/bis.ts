/**
 * Module BiS (lot BiS-1, 24/11/2026) : classement des objets par emplacement et proposition d'une BiS complète.
 *
 * Le moteur est générique : une spé = un profil (types d'armure et d'armes portés, poids des caractéristiques,
 * cap de toucher). Les poids sont exprimés dans des unités lisibles : par point pour les caractéristiques et la
 * puissance d'attaque, par 1 % pour le toucher et le critique (les objets de Forever donnent un pourcentage),
 * par point de DPS pour l'arme. Le toucher ne compte que jusqu'au cap (au-delà, `hit2` pour les coups blancs de deux
 * armes), l'expertise jusqu'à 6,5 %. Les profils et leurs sources sont dans bis-profiles.ts.
 *
 * Décisions de Flo (24/11) : poids par spé réglables (guilde, puis chaque joueur pour lui), import de poids
 * depuis les sites de simulation (chaîne Pawn) ; objets à effet (bijoux, reliques, armes à effet) classés à
 * part, sans ordre entre eux ; PvP et BoE affichés avec des filtres ; un objet est obtenable s'il a été vu en
 * jeu ou a une source connue, et pas marqué « non obtenable ».
 */
import { classBit, GEAR_SLOTS, SLOT_INVENTORY_TYPES, type ClassName, type Faction } from "./core";
import type { ItemDetails } from "./items";

export type GearSlot = (typeof GEAR_SLOTS)[number];

/* ---------- Caractéristiques et poids ---------- */

/**
 * Clés des poids, dans l'ordre d'affichage. `ap` : puissance d'attaque d'un objet (mêlée et distance à la fois) ; `rap` : à
 * distance seulement ; `fap` : en forme de félin et d'ours ; `hit2` : toucher au-delà du cap des attaques spéciales, pour les
 * coups blancs de deux armes ; `wdps`, `odps`, `rdps` : DPS de l'arme principale, de la main gauche, de l'arme à distance ;
 * `sp` : dégâts des sorts ; `heal` : soins ; `fire`… `holy` : dégâts d'une seule école ; `spen` : pénétration des sorts.
 */
export const WEIGHT_KEYS = [
  "str", "agi", "sta", "int", "spi", "ap", "rap", "fap", "sp", "heal", "fire", "frost", "arcane", "shadow", "nature", "holy",
  "hit", "hit2", "crit", "haste", "exp", "arp", "spen", "mp5", "wdps", "odps", "rdps",
  "armor", "def", "dodge", "parry", "block", "bv", "hp5",
] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];
export type Weights = Partial<Record<WeightKey, number>>;
type Stats = Partial<Record<WeightKey, number>>;

/** Unité d'un poids : par 1 % (toucher, critique), par point de DPS, sinon par point. */
export const weightUnit = (k: WeightKey): "point" | "%" | "DPS" =>
  k === "hit" || k === "hit2" || k === "crit" ? "%" : k === "wdps" || k === "odps" || k === "rdps" ? "DPS" : "point";

/** Score qui donne 1 %, dans le jeu (WowSims Forever ; 10 et 14 constatés aussi sur les objets). */
export const RATING_PER_PERCENT = { hit: 10, crit: 14, haste: 10, exp: 10, dodge: 12, parry: 15, block: 5 } as const;
const R = RATING_PER_PERCENT;

/** Type de caractéristique du jeu → clés de poids (et diviseur pour passer en %, comme l'infobulle). */
const STAT_KEY: Record<number, [WeightKey, number][]> = {
  3: [["agi", 1]], 4: [["str", 1]], 5: [["int", 1]], 6: [["spi", 1]], 7: [["sta", 1]],
  12: [["def", 1]], 13: [["dodge", 1]], 14: [["parry", 1]], 15: [["block", 1]], 31: [["hit", R.hit]], 32: [["crit", R.crit]],
  36: [["haste", 1]], 37: [["exp", 1]], 38: [["ap", 1]], 39: [["rap", 1]], 40: [["fap", 1]], 44: [["arp", 1]],
  // 45 : « dégâts et soins des sorts » compte des deux côtés ; 41 : soins seulement ; 42 : dégâts seulement
  41: [["heal", 1]], 42: [["sp", 1]], 45: [["sp", 1], ["heal", 1]],
  43: [["mp5", 1]], 46: [["hp5", 1]], 47: [["spen", 1]], 48: [["bv", 1]], 50: [["armor", 1]],
  84: [["holy", 1]], 85: [["fire", 1]], 86: [["nature", 1]], 87: [["frost", 1]], 88: [["shadow", 1]], 89: [["arcane", 1]],
};

/**
 * Effets « Équipé » qui sont en fait des caractéristiques exactes (demande de Flo, 25/11 : « +140 PA en forme de félin »,
 * « +2 % de critique » écrits comme un effet) : ils comptent dans le score. Mêmes textes que les bonus de set.
 */
const same = (...keys: WeightKey[]) => (m: RegExpExecArray): Stats => Object.fromEntries(keys.map(k => [k, Number(m[1])]));
const pct = (k: keyof typeof R) => (m: RegExpExecArray): Stats => ({ [k]: Math.round(Number(m[1]) * R[k] * 10) / 10 });
const STAT_TEXT: [RegExp, (m: RegExpExecArray) => Stats][] = [
  [/^\+(\d+) Attack Power(?:, doubled against [\w ]+ units)?\.?$/i, same("ap")],
  [/^\+(\d+) ranged Attack Power\.?$/i, same("rap")],
  [/^\+(\d+) Attack Power in Cat, Bear, and Dire Bear forms only\.?$/i, same("fap")],
  [/^Increases damage and healing done by magical spells and effects by up to (\d+)\.?$/i, same("sp", "heal")],
  [/^Increases healing done by spells and effects by up to (\d+)\.?$/i, same("heal")],
  [/^Increases healing done by up to (\d+) and damage done by up to (\d+) for all magical spells and effects\.?$/i, m => ({ heal: Number(m[1]), sp: Number(m[2]) })],
  [/^Increases damage done by (Fire|Frost|Arcane|Shadow|Nature|Holy) spells and effects by up to (\d+)\.?$/i, m => ({ [m[1]!.toLowerCase()]: Number(m[2]) })],
  [/^Your spells pierce (\d+) Magical Resistances?\.?$/i, same("spen")],
  [/^Restores \+?(\d+) mana per 5 sec\.?$/i, same("mp5")],
  [/^Restores \+?(\d+) health per 5 sec\.?$/i, same("hp5")],
  [/^Improves your chance to hit(?: with all spells and attacks)? by (\d+(?:\.\d+)?)%\.?$/i, same("hit")],
  [/^Improves your chance to get a critical strike(?: with all spells and attacks)? by (\d+(?:\.\d+)?)%\.?$/i, same("crit")],
  [/^Increases (?:your )?attack speed and casting speed by (\d+(?:\.\d+)?)%\.?$/i, pct("haste")],
  [/^Reduces (?:your )?chance to be Dodged or Parried by (\d+(?:\.\d+)?)%\.?$/i, pct("exp")],
  [/^Increases your chance to Dodge an attack by (\d+(?:\.\d+)?)%\.?$/i, pct("dodge")],
  [/^Increases your chance to Parry an attack by (\d+(?:\.\d+)?)%\.?$/i, pct("parry")],
  [/^Increases your chance to block attacks with a shield by (\d+(?:\.\d+)?)%\.?$/i, pct("block")],
  [/^Increases the block value of your shield by (\d+)\.?$/i, same("bv")],
  [/^\+(\d+) Strength\.?$/i, same("str")], [/^\+(\d+) Agility\.?$/i, same("agi")], [/^\+(\d+) Stamina\.?$/i, same("sta")],
  [/^\+(\d+) Intellect\.?$/i, same("int")], [/^\+(\d+) Spirit\.?$/i, same("spi")], [/^\+(\d+) Armor\.?$/i, same("armor")],
  [/^Increased Defense \+(\d+)\.?$/i, same("def")],
  // Résistances : chiffrées à zéro (rien pour le score, mais ce n'est pas un effet à déclenchement)
  [/^\+(\d+) (?:All Resistances|\w+ Resistance)\.?$/i, () => ({})],
];
/** Caractéristiques lues dans un texte d'effet ou de bonus ; null : effet à déclenchement, non chiffré. */
export function statsFromText(text: string): Stats | null {
  for (const [re, read] of STAT_TEXT) {
    const m = re.exec(text.trim());
    if (m) return read(m);
  }
  return null;
}
/** Effets d'un objet : ceux de « Équipé » convertis en caractéristiques, et les autres (déclenchement, « Utiliser »). */
export function itemEffects(d: ItemDetails | null | undefined) {
  const stats: Partial<Record<WeightKey, number>> = {};
  const rest: { trigger: number; text: string }[] = [];
  for (const e of d?.effects ?? []) {
    const st = e.trigger === 1 ? statsFromText(e.text) : null;
    if (!st) { rest.push(e); continue; }
    for (const [k, v] of Object.entries(st) as [WeightKey, number][]) stats[k] = (stats[k] ?? 0) + v;
  }
  return { stats, rest };
}

/**
 * Caractéristiques d'un objet dans les unités des poids (toucher et critique en %), effets « Équipé » exacts compris. Le DPS
 * d'une arme est toujours sous `wdps` ici : c'est l'emplacement qui dit de quel poids il s'agit (dpsKey).
 */
export function itemStats(d: ItemDetails | null | undefined): Partial<Record<WeightKey, number>> {
  const out: Partial<Record<WeightKey, number>> = {};
  for (const [type, v] of d?.stats ?? []) {
    for (const [k, div] of STAT_KEY[type] ?? []) out[k] = (out[k] ?? 0) + v / div;
  }
  for (const [k, v] of Object.entries(itemEffects(d).stats) as [WeightKey, number][]) out[k] = (out[k] ?? 0) + v;
  if (d?.armor) out.armor = (out.armor ?? 0) + d.armor;
  if (d?.dmg) out.wdps = d.dmg.dps;
  return out;
}

/* ---------- Profils par spé ---------- */

/** D'où viennent les poids d'une spé : montré dans la fenêtre des poids. */
export interface WeightsSource {
  /** wowsims : publiés par WowSims ; engine : mesurés avec le moteur de WowSims par un autre projet ; close : aucune simulation, spé voisine ou valeurs faites à la main. */
  kind: "wowsims" | "engine" | "close";
  /** Site ou projet, et ce qui a été pris (« Fury, équipement BiS »). */
  name: string; what: { fr: string; en: string };
  url: string; date: string;
}

export interface BisText { fr: string; en: string }
/**
 * Un montage de la spé (façon de jouer ou situation) : ses poids et, s'il le faut, ses armes. Les armes restent parmi celles
 * du profil : l'API ne propose que ces objets-là.
 */
export interface BisBuild extends Partial<Pick<BisProfile, "weapons" | "offHand" | "hands">> {
  key: string; name: BisText; weights: Weights; source: WeightsSource;
  /** Mesuré contre des ennemis de niveau 62 : le cap de toucher est celui des donjons, quelle que soit la cible choisie. */
  target?: HitTarget;
}
export interface BisProfile {
  key: string;
  cls: ClassName;
  spec: string;
  /** Sous-classes d'armure portées (classe d'objet 4 ; 0 = divers : cou, doigts, bijoux, et tissu des capes ; 6 = bouclier). */
  armor: number[];
  /** Sous-classes d'armes (classe d'objet 2). Druides de Forever : armes d'hast (6) en plus de celles de Classic. */
  weapons: number[];
  /** Sous-classe de relique (idole, libram, totem), dans l'emplacement « Ranged / Relic ». */
  relic?: number;
  /**
   * Types d'objet acceptés en main gauche (InventoryType) : 23 tenu en main gauche, 14 bouclier, 13 / 22 armes
   * (ambidextrie). Le Druide ne porte pas deux armes.
   */
  offHand: number[];
  /** Arme principale à deux mains obligatoire (« 2h »), interdite (« 1h » : deux armes ou bouclier), ou au choix (absent). */
  hands?: "1h" | "2h";
  /** Attaques qui doivent toucher : mêlée et distance, sorts, ou rien (soigneurs). */
  hitKind: "melee" | "spell" | "none";
  weights: Weights;
  source: WeightsSource;
  /** Ce que vaut un point d'avis sur un effet dans l'unité de ces poids (1 : équivalent puissance d'attaque). */
  fxScale?: number;
  /** Nom du montage par défaut, et les autres montages au choix du joueur (« Réglages ») ; absents : un seul montage connu. */
  buildName?: BisText;
  builds?: BisBuild[];
  /** Cible imposée par le montage choisi (withBuild). */
  target?: HitTarget;
  /** Enchantements conseillés par emplacement (lot BiS-2) ; absent : aucun conseil pour cet emplacement. */
  enchants?: Partial<Record<GearSlot, BisEnchantPick>>;
}

/**
 * Enchantement : une recette d'Enchantement (nom anglais du jeu, retrouvé dans les recettes de la base pour la liste de
 * courses) ou un objet (arcanum), avec un libellé court en français et en anglais.
 */
export interface BisEnchantRef { recipe?: string; item?: string; fr: string; en: string }
export interface BisEnchantPick { best: BisEnchantRef; cheaper?: BisEnchantRef }

/** Cible visée : boss de raid (3 niveaux au-dessus) ou boss de donjon (2 niveaux au-dessus). */
export type HitTarget = "raid" | "dungeon";
/** Cap de toucher (%) : 8 et 6 en mêlée et à distance ; 17 et 6 pour les sorts (table de WowSims Forever). */
export const HIT_CAPS: Record<BisProfile["hitKind"], Record<HitTarget, number>> = {
  melee: { raid: 8, dungeon: 6 }, spell: { raid: 17, dungeon: 6 }, none: { raid: 0, dungeon: 0 },
};
export const hitCap = (p: Pick<BisProfile, "hitKind">, target: HitTarget = "raid") => HIT_CAPS[p.hitKind][target];
/** Clé du montage par défaut d'une spé. */
export const DEFAULT_BUILD = "default";
/** Montages au choix, celui par défaut en tête ; vide quand la spé n'en a qu'un. */
export const buildChoices = (p: Pick<BisProfile, "buildName" | "builds">): { key: string; name: BisText }[] =>
  p.builds?.length && p.buildName ? [{ key: DEFAULT_BUILD, name: p.buildName }, ...p.builds.map(({ key, name }) => ({ key, name }))] : [];
/** Le profil avec les poids et les armes du montage choisi ; montage inconnu (ou celui par défaut) : le profil tel quel. */
export function withBuild(p: BisProfile, key: string | null | undefined): BisProfile {
  const b = p.builds?.find(x => x.key === key);
  if (!b) return p;
  const { key: _, name: __, ...rest } = b;
  return { ...p, ...rest };
}
/** Expertise utile (score) : 6,5 % d'esquive d'un boss de raid ; au-delà, plus rien (cap de WowSims Forever). */
export const EXPERTISE_CAP = 65;
/** Deux armes : les coups blancs ratent encore 19 % de plus que les attaques spéciales ; au-delà, plus rien. */
const WHITE_ROOM = 19;

/** Poids effectifs : défaut de la spé, puis ceux de la guilde, puis ceux du joueur (les plus précis l'emportent). */
export function mergeWeights(...layers: (Weights | null | undefined)[]): Weights {
  const out: Weights = {};
  for (const l of layers) for (const k of WEIGHT_KEYS) {
    const v = l?.[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/* ---------- Toucher déjà acquis ---------- */

/**
 * Talents qui donnent du toucher (% par rang, textes de Forever). `specs` : talent limité à une école, qui ne compte que pour
 * les spés qui en vivent.
 */
export const HIT_TALENTS: { cls: ClassName; name: string; perRank: number; max: number; specs?: string[] }[] = [
  { cls: "Druid", name: "Nature's Reach", perRank: 2, max: 2 },
  { cls: "Hunter", name: "Surefooted", perRank: 1, max: 3 },
  { cls: "Mage", name: "Precision", perRank: 2, max: 3 },
  { cls: "Paladin", name: "Precision", perRank: 1, max: 3 },
  { cls: "Paladin", name: "Divine Precision", perRank: 4, max: 2, specs: ["Holy DPS"] },
  { cls: "Priest", name: "Shadow Focus", perRank: 1, max: 5, specs: ["Shadow"] },
  { cls: "Priest", name: "Holy Precision", perRank: 6, max: 3, specs: ["Discipline DPS"] },
  { cls: "Rogue", name: "Precision", perRank: 1, max: 3 },
  { cls: "Shaman", name: "Tidal Focus", perRank: 1, max: 5 },
  { cls: "Warlock", name: "Suppression", perRank: 1, max: 5 },
];
/** Bonus de toucher des races (Nain : Artisan's Precision, 26/10 ; le Tauren a perdu le sien). */
export const RACE_HIT: Record<string, number> = { Dwarf: 1 };

/** Talents de toucher pris, pour cette spé. */
export function hitTalents(cls: string, talents: { name: string; rank: number }[], spec?: string) {
  return talents.flatMap(tt => {
    const h = tt.rank > 0 ? HIT_TALENTS.find(x => x.cls === cls && x.name === tt.name && (!x.specs || (!!spec && x.specs.includes(spec)))) : undefined;
    return h ? [{ name: h.name, rank: tt.rank, max: h.max, hit: h.perRank * tt.rank }] : [];
  });
}
export const talentHit = (cls: string, talents: { name: string; rank: number }[], spec?: string) =>
  hitTalents(cls, talents, spec).reduce((n, h) => n + h.hit, 0);

/* ---------- Objets ---------- */

/** Provenance d'un objet. Les noms propres (lieux, PNJ, factions) restent dans la langue du jeu. */
export interface BisSource {
  kind: "drop" | "quest" | "craft" | "vendor" | "reputation" | "pvp" | "world" | "raid" | "other";
  /** Instance ou zone (« Stratholme », « Stranglethorn Vale »). */
  where?: string;
  /** Boss, PNJ ou quête. */
  npc?: string;
  /** Métier (nom anglais du jeu, comme PRIMARY_PROFESSIONS) et compétence. */
  profession?: string;
  skill?: number;
  /** Prix chez un vendeur (« 100 Tarnished Undermine Real »). */
  cost?: string;
  /** Réputation : faction et rang (neutral, friendly, honored, revered, exalted). */
  faction?: string;
  standing?: "neutral" | "friendly" | "honored" | "revered" | "exalted";
  /**
   * D'où vient l'information : graine du code (web), addon, admin, ou « auto » (données du jeu : recette, réputation,
   * rang JcJ). Une provenance « auto » s'affiche mais ne rend pas l'objet obtenable à elle seule : une recette ou une
   * réputation peut exister dans les fichiers sans être en jeu.
   */
  from?: "seed" | "addon" | "admin" | "auto" | "catalog";
  /** Page web qui l'a donnée (graine). */
  ref?: string;
  /** Pièce de set échangée contre un jeton (« Corrupted Helm of the Warden ») : le jeton, que donne le boss. */
  token?: string;
}

const KIND_FR: Record<BisSource["kind"], string> = {
  drop: "Butin", quest: "Quête", craft: "Artisanat", vendor: "Vendeur", reputation: "Réputation", pvp: "JcJ", world: "Butin du monde", raid: "Raid", other: "Autre",
};
const KIND_EN: Record<BisSource["kind"], string> = {
  drop: "Drop", quest: "Quest", craft: "Crafted", vendor: "Vendor", reputation: "Reputation", pvp: "PvP", world: "World drop", raid: "Raid", other: "Other",
};
const PROFESSION_FR: Record<string, string> = {
  Leatherworking: "Travail du cuir", Blacksmithing: "Forge", Tailoring: "Couture", Engineering: "Ingénierie", Enchanting: "Enchantement", Alchemy: "Alchimie",
};
const STANDING_FR = { neutral: "neutre", friendly: "amical", honored: "honoré", revered: "révéré", exalted: "exalté" } as const;
const STANDING_EN = { neutral: "Neutral", friendly: "Friendly", honored: "Honored", revered: "Revered", exalted: "Exalted" } as const;

/** Libellé court d'une provenance : « Stratholme · Baron Rivendare », « Travail du cuir 300 », « Pix Xizzix · 100 … ». */
export function sourceLabel(src: BisSource, lang: "fr" | "en" = "fr"): string {
  const en = lang === "en";
  const parts: string[] = [];
  if (src.kind === "craft" && src.profession) parts.push(`${en ? src.profession : PROFESSION_FR[src.profession] ?? src.profession}${src.skill ? ` ${src.skill}` : ""}`);
  if (src.where) parts.push(src.where);
  if (src.npc) parts.push(src.npc);
  if (src.faction) parts.push(src.standing ? `${src.faction} (${(en ? STANDING_EN : STANDING_FR)[src.standing]})` : src.faction);
  if (src.cost) parts.push(src.cost);
  if (src.token) parts.push(`${en ? "token" : "jeton"} ${src.token}`);
  return parts.length ? parts.join(" · ") : (en ? KIND_EN : KIND_FR)[src.kind];
}
export const sourceKindLabel = (kind: BisSource["kind"], lang: "fr" | "en" = "fr") => (lang === "en" ? KIND_EN : KIND_FR)[kind];

/**
 * Faction d'un objet. Les données du jeu de Forever ne la portent pas pour les objets JcJ (les deux versions ont les
 * mêmes drapeaux et toutes les races autorisées) : on la lit d'abord dans le masque de races quand il est restreint,
 * puis dans le nom (titres des rangs JcJ, paires d'objets Theramore / Darkspear vues en jeu). null : les deux.
 */
const ALLIANCE_RACES = [1, 3, 4, 7], HORDE_RACES = [2, 5, 6, 8];
const ALLIANCE_NAME = /^(Private|Corporal|Sergeant Major|Master Sergeant|Knight|Knight-Lieutenant|Knight-Captain|Knight-Champion|Lieutenant Commander|Commander|Marshal|Field Marshal|Grand Marshal)'s |^Premier (Knight|Lieutenant Commander|Commander|Marshal|Field Marshal|Grand Marshal)|^Theramore |^Stormpike /;
const HORDE_NAME = /^(Scout|Grunt|Senior Sergeant|First Sergeant|Stone Guard|Blood Guard|Legionnaire|Centurion|Champion|Lieutenant General|General|Warlord|High Warlord)'s |^Premier (Stone Guard|Blood Guard|Legionnaire|Centurion|Champion|Lieutenant General|General|Warlord|High Warlord)|^Darkspear |^Frostwolf /;
export function itemFaction(name: string, races?: number | null): Faction | null {
  if (races && races !== -1) {
    const has = (r: number) => (races & (1 << (r - 1))) !== 0;
    const a = ALLIANCE_RACES.some(has), h = HORDE_RACES.some(has);
    if (a && !h) return "Alliance";
    if (h && !a) return "Horde";
  }
  if (ALLIANCE_NAME.test(name)) return "Alliance";
  if (HORDE_NAME.test(name)) return "Horde";
  return null;
}

export interface BisItem {
  id: number; name: string; quality: number; itemLevel: number; reqLevel: number;
  /** Libellé du jeu (« Armure · Cuir »), pour l'affichage. */
  kind?: string;
  classId: number; subclassId: number; inventoryType: number;
  details: ItemDetails;
  /** Faction qui peut le porter (null : les deux). */
  faction?: Faction | null;
  /** Rang PvP requis (0 ou absent : aucun). */
  pvpRank?: number;
  /** Vu dans le cache du jeu d'un joueur. */
  seen?: boolean;
  source?: BisSource | null;
  /** Marqué « non obtenable » par un admin. */
  unobtainable?: boolean;
  /** Stats et provenance lues sur un site externe, pas encore vues en jeu (raid-items-web.ts) : « à confirmer ». */
  web?: { site: string; ref: string };
}

export const isPvp = (it: BisItem) => (it.pvpRank ?? 0) > 0 || it.source?.kind === "pvp";
export const isBoe = (it: BisItem) => it.details.bond === 2;
/**
 * Objet à effet : il a un effet non chiffré (« Utiliser », « Chances quand vous touchez », ou un « Équipé » qui n'est pas
 * une caractéristique exacte). Depuis le 24/12, il est classé avec les autres, à sa valeur sans l'effet, et chaque joueur
 * juge l'effet pour lui (EffectRating) : c'est cet avis qui ajoute des points.
 */
export const hasEffect = (it: BisItem) => itemEffects(it.details).rest.length > 0;

/** Avis d'un joueur sur un effet non chiffré : 0 « Ignorer », 1 « Utile », 2 « Très utile ». Sans avis : pas de clé. */
export type EffectRating = 0 | 1 | 2;
/** Avis d'un joueur pour une spé, par numéro d'objet. */
export type EffectRatings = Record<number, EffectRating>;
/** Points ajoutés au score par un avis (équivalent puissance d'attaque) : valeurs de départ, pas issues d'une simulation. */
export const EFFECT_POINTS: Record<EffectRating, number> = { 0: 0, 1: 20, 2: 40 };
/** Points de chaque objet jugé, dans l'unité des poids de la spé : ce que prennent les fonctions de score. */
export type EffectValues = Record<number, number>;
export const effectValues = (ratings: EffectRatings, p?: Pick<BisProfile, "fxScale"> | null): EffectValues =>
  Object.fromEntries(Object.entries(ratings).map(([id, v]) => [id, EFFECT_POINTS[v] * (p?.fxScale ?? 1)]));
/** Points que l'avis du joueur ajoute à cet objet (0 sans avis, ou si l'objet n'a pas d'effet). */
export const effectPoints = (it: BisItem, values?: EffectValues) => (values?.[it.id] && hasEffect(it) ? values[it.id]! : 0);
export const isObtainable = (it: BisItem) => !it.unobtainable && (!!it.seen || (!!it.source && it.source.from !== "auto"));

export interface BisFilters {
  faction?: Faction | null;
  /** Niveau du perso (objets de niveau requis supérieur écartés). */
  level?: number;
  /** "all" (défaut), "none" (sans PvP) ou rang PvP maximum. */
  pvp?: "all" | "none" | number;
  /** Écarter les objets liés quand équipés. */
  noBoe?: boolean;
  /** Garder aussi les objets non obtenables (vue admin). */
  includeUnobtainable?: boolean;
}

/** L'objet peut-il être porté par cette spé, et passe-t-il les filtres ? */
export function usable(it: BisItem, p: BisProfile, f: BisFilters = {}): boolean {
  if (it.classId === 4) {
    if (it.inventoryType === 28) { if (p.relic === undefined || it.subclassId !== p.relic) return false; }
    else if (!p.armor.includes(it.subclassId)) return false;
  } else if (it.classId === 2) {
    if (!p.weapons.includes(it.subclassId)) return false;
  } else return false;
  // Objet réservé à d'autres classes (sets, récompenses de classe)
  if (it.details.classes && !(it.details.classes & classBit(p.cls))) return false;
  if (f.level !== undefined && it.reqLevel > f.level) return false;
  if (f.faction && it.faction && it.faction !== f.faction) return false;
  if (!f.includeUnobtainable && !isObtainable(it)) return false;
  if (f.noBoe && isBoe(it)) return false;
  if (f.pvp === "none" && isPvp(it)) return false;
  if (typeof f.pvp === "number" && (it.pvpRank ?? 0) > f.pvp) return false;
  return true;
}

const TWO_HAND = 17, OFF_HAND_WEAPON = 22, RANGED = [15, 25, 26];

/** L'emplacement accepte-t-il l'objet, pour cette spé (mains : selon le profil) ? */
export const slotAccepts = (slot: GearSlot, it: BisItem, p: BisProfile) =>
  slot === "Off Hand" ? p.offHand.includes(it.inventoryType)
    : SLOT_INVENTORY_TYPES[slot].includes(it.inventoryType)
      && (slot !== "Main Hand" || !p.hands || (p.hands === "2h") === (it.inventoryType === TWO_HAND));

/** Poids qui chiffre le DPS de cette arme, selon où elle est portée. */
const dpsKey = (it: BisItem, slot?: GearSlot): WeightKey =>
  RANGED.includes(it.inventoryType) ? "rdps" : slot === "Off Hand" || it.inventoryType === OFF_HAND_WEAPON ? "odps" : "wdps";

/** Valeur d'un toucher (%) quand il en manque `room` avant le cap ; au-delà, `hit2` pour les coups blancs de deux armes. */
const hitPoints = (w: Weights, hit: number, room: number) => {
  const under = Math.min(hit, Math.max(0, room));
  return (w.hit ?? 0) * under + (w.hit2 ?? 0) * Math.min(hit - under, WHITE_ROOM);
};

/* ---------- Score ---------- */

export interface ItemScore {
  /** Valeur sans le toucher (bonus de set compris, quand on le sait). */
  base: number;
  /** Toucher de l'objet (%), bonus de set compris. */
  hit: number;
  /** Valeur avec le toucher qui compte encore (jusqu'au cap). */
  total: number;
  /** L'objet a un effet non chiffré. */
  effect: boolean;
  /** Points venus de l'avis du joueur sur l'effet (déjà dans base et total). */
  fx: number;
  /** Pièce d'un set : où en est le set avec cette pièce, et ce que cette pièce débloque. */
  set?: SetProgress;
}

/* ---------- Bonus de set (demande de Flo, 24/11 : Feralheart Raiment) ---------- */

/** Bonus d'un set lu dans son texte : caractéristiques chiffrées, ou null (effet à déclenchement, non chiffré). */
export interface SetBonus { n: number; text: string; stats: Partial<Record<WeightKey, number>> | null }
export interface SetProgress { id: number; name: string; have: number; total: number; unlocked: SetBonus[]; next: SetBonus | null }


/** Bonus d'un set, lus dans le texte du jeu (anglais). */
export function setBonuses(set: ItemDetails["set"] | null | undefined): SetBonus[] {
  return (set?.bonuses ?? []).map(b => ({ n: b.n, text: b.text.trim(), stats: statsFromText(b.text) })).sort((a, b) => a.n - b.n);
}

/** Valeur (sans le toucher) et toucher apportés par des bonus. */
function bonusValue(list: SetBonus[], w: Weights) {
  let base = 0, hit = 0;
  for (const b of list) for (const [k, v] of Object.entries(b.stats ?? {}) as [WeightKey, number][]) {
    if (k === "hit") hit += v; else base += (w[k] ?? 0) * v;
  }
  return { base, hit };
}
/** Points d'un bonus de set avec des poids, sans son toucher (0 : effet non chiffré, ou caractéristique sans poids). */
export const setBonusPoints = (b: SetBonus, w: Weights) => bonusValue([b], w).base;

/** Bonus actifs d'une sélection d'objets (chaque objet compté une fois). */
export function activeSetBonuses(items: (Pick<BisItem, "id" | "details"> | null | undefined)[]) {
  const sets = new Map<number, { name: string; ids: Set<number>; bonuses: SetBonus[]; total: number }>();
  for (const it of items) {
    const set = it?.details.set;
    if (!it || !set) continue;
    const cur = sets.get(set.id) ?? { name: set.name, ids: new Set<number>(), bonuses: setBonuses(set), total: set.items.length };
    cur.ids.add(it.id);
    sets.set(set.id, cur);
  }
  const active: SetBonus[] = [];
  const progress: SetProgress[] = [];
  for (const [id, s] of sets) {
    const unlocked = s.bonuses.filter(b => b.n <= s.ids.size);
    active.push(...unlocked);
    progress.push({ id, name: s.name, have: s.ids.size, total: s.total, unlocked, next: s.bonuses.find(b => b.n > s.ids.size) ?? null });
  }
  return { active, progress, unscored: active.filter(b => !b.stats) };
}

/** Points d'expertise comptés au-delà du cap, à retirer : `exp` de score en tout, dont `item` pour l'objet regardé (tout sinon). */
const lostExpertise = (w: Weights, exp: number, item = exp) => (w.exp ?? 0) * Math.min(item, Math.max(0, exp - EXPERTISE_CAP));

/**
 * Score d'une sélection entière : caractéristiques des objets et bonus de set actifs, toucher jusqu'au cap. `slots` : où est
 * porté chaque objet (même ordre), pour le DPS des armes.
 */
export function scoreSelection(items: (BisItem | null | undefined)[], w: Weights, hitRoom: number, fx?: EffectValues, slots: readonly (GearSlot | undefined)[] = []) {
  let base = 0, hit = 0;
  items.forEach((it, i) => { if (it) { const sc = scoreItem(it, w, 0, fx, slots[i]); base += sc.base; hit += sc.hit; } });
  const sets = activeSetBonuses(items);
  const bonus = bonusValue(sets.active, w);
  base += bonus.base - lostExpertise(w, expOf(items)); hit += bonus.hit;
  const r = (x: number) => Math.round(x * 10) / 10;
  return { base: r(base), hit: r(hit), total: r(base + hitPoints(w, hit, hitRoom)), sets };
}

/**
 * Score d'un objet ; `hitRoom` = toucher qui manque encore avant le cap (%), sans compter cet objet. `fx` : points donnés
 * par l'avis du joueur sur les effets (effectValues). `slot` : où il est porté (DPS de la main gauche).
 */
export function scoreItem(it: BisItem, w: Weights, hitRoom: number, fx?: EffectValues, slot?: GearSlot): ItemScore {
  const st = itemStats(it.details);
  const points = effectPoints(it, fx);
  let base = points;
  for (const k of WEIGHT_KEYS) if (k !== "hit" && k !== "wdps") base += (w[k] ?? 0) * (st[k] ?? 0);
  if (st.wdps) base += (w[dpsKey(it, slot)] ?? 0) * st.wdps;
  const hit = st.hit ?? 0;
  const r = (x: number) => Math.round(x * 10) / 10;
  return { base: r(base), hit: r(hit), total: r(base + hitPoints(w, hit, hitRoom)), effect: hasEffect(it), fx: points };
}

export interface RankedItem { item: BisItem; score: ItemScore }

const expOf = (items: (BisItem | null | undefined)[]) => items.reduce((n, o) => n + (o ? itemStats(o.details).exp ?? 0 : 0), 0);

/** Retire l'expertise qui dépasse le cap avec les objets choisis ailleurs. */
function withExpertiseCap(it: BisItem, sc: ItemScore, w: Weights, others: (BisItem | null | undefined)[]): ItemScore {
  const mine = itemStats(it.details).exp ?? 0;
  const lost = mine > 0 && w.exp ? Math.round(lostExpertise(w, mine + expOf(others), mine) * 10) / 10 : 0;
  return lost ? { ...sc, base: Math.round((sc.base - lost) * 10) / 10, total: Math.round((sc.total - lost) * 10) / 10 } : sc;
}

/** Ajoute à une pièce de set les bonus qu'elle débloque avec les pièces déjà choisies ailleurs. */
function withSet(it: BisItem, sc: ItemScore, w: Weights, hitRoom: number, others: (BisItem | null | undefined)[]): ItemScore {
  const set = it.details.set;
  if (!set) return sc;
  const same = new Set(others.filter(o => o && o.id !== it.id && o.details.set?.id === set.id).map(o => o!.id));
  const have = same.size + 1;
  const bonuses = setBonuses(set);
  const unlocked = bonuses.filter(b => b.n === have);
  const v = bonusValue(unlocked, w);
  const hit = sc.hit + v.hit;
  const base = sc.base + v.base;
  const r = (x: number) => Math.round(x * 10) / 10;
  return {
    ...sc, base: r(base), hit: r(hit), total: r(base + hitPoints(w, hit, hitRoom)),
    set: { id: set.id, name: set.name, have, total: set.items.length, unlocked: bonuses.filter(b => b.n <= have), next: bonuses.find(b => b.n > have) ?? null },
  };
}

/**
 * Toutes les options d'un emplacement : d'abord les objets chiffrés, du plus fort au moins fort ; puis les objets à
 * effet, à part, par ordre alphabétique (leur effet n'est pas chiffré).
 */
export function rankSlot(items: BisItem[], slot: GearSlot, p: BisProfile, w: Weights, hitRoom: number, f: BisFilters = {},
  /** Objets des autres emplacements (objectif actuel) : une pièce de set compte ce qu'elle débloque avec eux. */
  others: (BisItem | null | undefined)[] = [], fx?: EffectValues) {
  const scored: RankedItem[] = [], effects: RankedItem[] = [];
  for (const it of items) {
    if (!slotAccepts(slot, it, p) || !usable(it, p, f)) continue;
    const score = withSet(it, withExpertiseCap(it, scoreItem(it, w, hitRoom, fx, slot), w, others), w, hitRoom, others);
    (score.effect ? effects : scored).push({ item: it, score });
  }
  scored.sort(byScore);
  effects.sort((a, b) => a.item.name.localeCompare(b.item.name));
  return { scored, effects };
}
const byScore = (a: RankedItem, b: RankedItem) =>
  b.score.total - a.score.total || b.item.itemLevel - a.item.itemLevel || a.item.name.localeCompare(b.item.name);
/** Les mêmes options en une seule liste (24/12) : un objet à effet est à sa place d'après son score et l'avis du joueur. */
export function rankAll(...args: Parameters<typeof rankSlot>): RankedItem[] {
  const { scored, effects } = rankSlot(...args);
  return [...scored, ...effects].sort(byScore);
}

/* ---------- Proposition d'une BiS complète ---------- */

export interface BisProposal {
  slots: Partial<Record<GearSlot, RankedItem>>;
  /** Toucher apporté par l'équipement proposé (%). */
  gearHit: number;
  /** Toucher total (talents + race + équipement), plafonné à l'affichage par l'appelant. */
  totalHit: number;
  total: number;
  /** Sets de la BiS proposée, et leurs bonus actifs non chiffrés (effets à déclenchement). */
  sets: SetProgress[];
  unscored: SetBonus[];
}

/**
 * Meilleure combinaison sous le cap de toucher : on part du meilleur objet de chaque emplacement, puis on revoit
 * chaque emplacement tant que le total progresse (le toucher est partagé entre les emplacements). Les objets à
 * effet ne sont proposés que si le joueur a jugé leur effet « Utile » ou « Très utile » (`fx`), la relique comprise.
 * `fixed` garde un objet imposé (déjà obtenu…) dans un emplacement.
 */
export function proposeBis(
  items: BisItem[], p: BisProfile, w: Weights,
  opts: { hitHave: number; hitCap?: number; filters?: BisFilters; fixed?: Partial<Record<GearSlot, BisItem>>; slots?: GearSlot[]; fx?: EffectValues },
): BisProposal {
  const f = opts.filters ?? {};
  const cap = opts.hitCap ?? hitCap(p);
  const fx = opts.fx;
  const slots = (opts.slots ?? GEAR_SLOTS.filter(s => s !== "Ranged / Relic" || p.relic === undefined || Object.values(fx ?? {}).some(v => v > 0))).slice();
  const cands = new Map<GearSlot, BisItem[]>();
  for (const s of slots) {
    // Objets sans valeur pour la spé (score nul ou négatif) : jamais proposés, l'emplacement reste à choisir.
    const list = items.filter(it => slotAccepts(s, it, p) && usable(it, p, f) && (!hasEffect(it) || effectPoints(it, fx) > 0) && scoreItem(it, w, cap, fx, s).total > 0);
    list.sort((a, b) => scoreItem(b, w, cap, fx, s).total - scoreItem(a, w, cap, fx, s).total);
    // Les pièces de set restent candidates même faibles seules : leur bonus peut tout changer
    cands.set(s, [...new Set([...list.slice(0, 40), ...list.filter(it => it.details.set)])]);
  }
  const sel = new Map<GearSlot, BisItem | null>();
  const evaluate = (m: Map<GearSlot, BisItem | null>) => {
    const main = m.get("Main Hand");
    const chosen = [...m].filter(([s, it]) => it && !(s === "Off Hand" && main?.inventoryType === TWO_HAND));
    const sc = scoreSelection(chosen.map(([, it]) => it), w, Math.max(0, cap - opts.hitHave), fx, chosen.map(([s]) => s));
    return { total: sc.total, hit: sc.hit, sets: sc.sets };
  };
  const conflicts = (m: Map<GearSlot, BisItem | null>, s: GearSlot, it: BisItem) => {
    for (const [o, x] of m) if (o !== s && x && x.id === it.id) return true;
    return false;
  };
  const climb = (start: Map<GearSlot, BisItem | null>) => {
    const cur = new Map(start);
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (const s of slots) {
        if (opts.fixed?.[s]) continue;
        let best = cur.get(s) ?? null, bestTotal = evaluate(cur).total;
        for (const it of cands.get(s)!) {
          if (it === best || conflicts(cur, s, it)) continue;
          const t = evaluate(new Map(cur).set(s, it)).total;
          if (t > bestTotal + 1e-9) { best = it; bestTotal = t; }
        }
        if (best !== cur.get(s)) { cur.set(s, best); changed = true; }
      }
      if (!changed) break;
    }
    return cur;
  };
  for (const s of slots) sel.set(s, opts.fixed?.[s] ?? null);
  for (const s of slots) if (!sel.get(s)) sel.set(s, cands.get(s)!.find(it => !conflicts(sel, s, it)) ?? null);
  let bestSel = climb(sel);
  // Chaque set présent dans au moins deux emplacements : on part de toutes ses pièces, puis on revoit le reste
  const setSlots = new Map<number, Map<GearSlot, BisItem>>();
  for (const s of slots) for (const it of cands.get(s)!) {
    const id = it.details.set?.id;
    if (!id) continue;
    const m = setSlots.get(id) ?? new Map<GearSlot, BisItem>();
    const prev = m.get(s);
    if (!prev || scoreItem(it, w, cap, fx, s).total > scoreItem(prev, w, cap, fx, s).total) m.set(s, it);
    setSlots.set(id, m);
  }
  for (const m of setSlots.values()) {
    if (m.size < 2) continue;
    const start = new Map(sel);
    for (const [s, it] of m) if (!opts.fixed?.[s] && !conflicts(start, s, it)) start.set(s, it);
    const tried = climb(start);
    if (evaluate(tried).total > evaluate(bestSel).total + 1e-9) bestSel = tried;
  }
  for (const [s, it] of bestSel) sel.set(s, it);
  // Arme à deux mains : la main gauche reste vide.
  if (sel.get("Main Hand")?.inventoryType === TWO_HAND) sel.set("Off Hand", null);
  const { total, hit, sets } = evaluate(sel);
  const room = Math.max(0, cap - opts.hitHave);
  const out: Partial<Record<GearSlot, RankedItem>> = {};
  let used = 0;
  const chosen = [...sel.values()];
  for (const [s, it] of sel) {
    if (!it) continue;
    const before = Math.max(0, room - used);
    const score = withSet(it, withExpertiseCap(it, scoreItem(it, w, before, fx, s), w, chosen.slice(0, chosen.indexOf(it))), w, before, chosen.filter(x => x && x.details.set?.id === it.details.set?.id && x.id !== it.id && chosen.indexOf(x) < chosen.indexOf(it)));
    used += score.hit;
    out[s] = { item: it, score };
  }
  const r = (x: number) => Math.round(x * 10) / 10;
  return { slots: out, gearHit: r(hit), totalHit: r(hit + opts.hitHave), total: r(total), sets: sets.progress, unscored: sets.unscored };
}

/** Toucher (%) apporté par une liste d'objets. */
export const gearHit = (items: (BisItem | { details?: ItemDetails | null } | null | undefined)[]) =>
  Math.round(items.reduce((s, it) => s + (itemStats(it?.details).hit ?? 0), 0) * 10) / 10;

/* ---------- Import de poids (Pawn) ---------- */

/**
 * Noms des caractéristiques chez Pawn (et quelques variantes courantes) → clé de poids, et diviseur : Pawn compte la hâte,
 * l'expertise, l'esquive, la parade et le blocage par 1 %, comme l'infobulle, le module par point de score.
 */
const PAWN_KEYS: Record<string, WeightKey | [WeightKey, number]> = {
  strength: "str", agility: "agi", stamina: "sta", intellect: "int", spirit: "spi",
  ap: "ap", attackpower: "ap", feralap: "fap", feralattackpower: "fap", rap: "rap", rangedap: "rap", rangedattackpower: "rap",
  crit: "crit", critrating: "crit", critpercent: "crit", meleecrit: "crit", spellcrit: "crit",
  hit: "hit", hitrating: "hit", hitpercent: "hit", meleehit: "hit", spellhit: "hit",
  expertise: ["exp", R.exp], expertiserating: ["exp", R.exp], haste: ["haste", R.haste], hasterating: ["haste", R.haste],
  armorpenetration: "arp", spellpenetration: "spen",
  dps: "wdps", meleedps: "wdps", weapondps: "wdps", offhanddps: "odps", rangeddps: "rdps",
  armor: "armor", bonusarmor: "armor", defense: "def", defenserating: "def", dodge: ["dodge", R.dodge], dodgerating: ["dodge", R.dodge],
  parry: ["parry", R.parry], parryrating: ["parry", R.parry], blockrating: ["block", R.block], blockvalue: "bv",
  spelldamage: "sp", spellpower: "sp", healing: "heal", mp5: "mp5", hp5: "hp5",
  firespelldamage: "fire", frostspelldamage: "frost", arcanespelldamage: "arcane", shadowspelldamage: "shadow", naturespelldamage: "nature", holyspelldamage: "holy",
};

export type WeightsImport = { ok: true; name: string | null; weights: Weights; ignored: string[] } | { ok: false; error: string };

/**
 * Chaîne Pawn « ( Pawn: v1: "Nom": Class=Druid, Agility=2.1, Strength=2, … ) », ou simple liste « Agility=2.1, … ».
 * Unités de Pawn sur Forever (celles de l'export de WowSims) : par point, et par 1 % pour les scores que l'infobulle montre en %.
 * WowSims met dans OffHandDps ce que la main gauche vaut en plus (ou en moins) de MeleeDps : on remet le total.
 */
export function parseWeightsImport(input: string): WeightsImport {
  const text = input.trim();
  if (!text) return { ok: false, error: "Colle une chaîne Pawn ou une liste « Caractéristique=valeur »." };
  if (text.length > 4000) return { ok: false, error: "Texte trop long pour une chaîne de poids." };
  const pawn = text.match(/^\(\s*Pawn\s*:\s*v1\s*:\s*"([^"]*)"\s*:(.*)\)\s*$/is);
  const name = pawn ? pawn[1]!.trim() || null : null;
  const body = pawn ? pawn[2]! : text;
  const weights: Weights = {}; const ignored: string[] = [];
  for (const part of body.split(/[,;\n]/)) {
    if (/^\s*(class|spec)\s*[=:]/i.test(part)) continue;
    const m = part.trim().match(/^([A-Za-z][A-Za-z0-9 ]*?)\s*[=:]\s*(-?\d+(?:[.,]\d+)?)$/);
    if (!m) { if (part.trim()) ignored.push(part.trim()); continue; }
    const k = PAWN_KEYS[m[1]!.replace(/\s+/g, "").toLowerCase()];
    if (!k) { ignored.push(m[1]!.trim()); continue; }
    const [key, div] = typeof k === "string" ? [k, 1] as const : k;
    const v = Math.round((Number(m[2]!.replace(",", ".")) / div) * 10_000) / 10_000;
    if (Number.isFinite(v) && Math.abs(v) <= 1000) weights[key] = v;
  }
  if (weights.odps !== undefined && weights.wdps !== undefined) weights.odps = Math.round((weights.odps + weights.wdps) * 10_000) / 10_000;
  if (!Object.keys(weights).length) return { ok: false, error: "Aucune caractéristique reconnue dans ce texte." };
  return { ok: true, name, weights, ignored };
}
