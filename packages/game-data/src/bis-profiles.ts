import { RATING_PER_PERCENT, WEIGHT_KEYS, type BisEnchantPick, type BisEnchantRef, type BisProfile, type GearSlot, type WeightKey, type Weights, type WeightsSource } from "./bis";
import type { ClassName } from "./core";

/**
 * Profils BiS de toutes les spés (demande de Flo, 27/12/2026 : « Fais les EP pour toutes les classes, sors les des sites de sim
 * les plus réputés ») : ce que la spé porte, et ses poids (EP) par défaut.
 *
 * D'où viennent les chiffres (relevés le 27/12/2026) :
 *  - **WowSims Forever** (https://github.com/wowsims/forever, commit 0f941a8) : les poids que le site donne par défaut à la
 *    spé, recopiés tels quels, par point de score (`ws`). 17 spés.
 *  - **Moteur de WowSims** : WowSims ne publie rien pour les mages, les démonistes, les soigneurs hors prêtre et le paladin tank.
 *    Pour eux, les mesures faites avec son moteur par GearSetImprover-Forever (`engine`, relevé du 18/12 : hâte, critique,
 *    toucher et expertise par 1 %) et par Prepped (23/12, WowSims v1.0.128 : paladin tank). Prêtres soigneurs compris : les
 *    poids de WowSims pour eux sont ronds, sans mesure annoncée. Contrôle fait le 27/12 sur les classements d'objets simulés de
 *    Prepped (paires d'objets remises dans le bon ordre) : 71 à 86 % avec les poids de WowSims, 88 à 98 % avec ceux-ci.
 *  - Aucune simulation nulle part (Gladiateur, Amélioration tank, Sacré DPS, Givrefeu) : la spé voisine ou des valeurs faites à
 *    la main, marquées `close` et dites dans la fenêtre des poids.
 *
 * Unité : 1 point de puissance d'attaque pour la mêlée et la distance, de dégâts des sorts pour les lanceurs, de soins pour les
 * soigneurs ; les tanks gardent celle de WowSims (1 d'Endurance ≈ 1,15). Les scores ne se comparent donc pas d'une spé à l'autre.
 */

const ench = (recipe: string, fr: string, en: string): BisEnchantRef => ({ recipe, fr, en });
const VORACITY: BisEnchantRef = { item: "Lesser Arcanum of Voracity", fr: "Lesser Arcanum of Voracity", en: "Lesser Arcanum of Voracity" };
/**
 * Enchantements du Félin (relevés le 24/11 : blizzardwatch pour les nouveaux de Forever, rankedboost, wowtbc.gg) ; à
 * vérifier en jeu. Une recette introuvable dans la base s'affiche quand même, sans composants.
 */
const CAT_ENCHANTS: Partial<Record<GearSlot, BisEnchantPick>> = {
  Head: { best: VORACITY }, Legs: { best: VORACITY },
  Neck: { best: ench("Enchant Necklace - Agility", "Agilité (+5)", "Agility (+5)") },
  Back: { best: ench("Enchant Cloak - Agility", "Agilité (+5)", "Agility (+5)"), cheaper: ench("Enchant Cloak - Lesser Agility", "Agilité inférieure (+3)", "Lesser Agility (+3)") },
  Chest: { best: ench("Enchant Chest - Greater Stats", "Caractéristiques supérieures (+4)", "Greater Stats (+4)"), cheaper: ench("Enchant Chest - Stats", "Caractéristiques (+3)", "Stats (+3)") },
  Wrist: { best: ench("Enchant Bracer - Superior Agility", "Agilité supérieure (+9)", "Superior Agility (+9)"), cheaper: ench("Enchant Bracer - Lesser Agility", "Agilité inférieure (+4)", "Lesser Agility (+4)") },
  Hands: { best: ench("Enchant Gloves - Greater Agility", "Agilité supérieure (+7)", "Greater Agility (+7)"), cheaper: ench("Enchant Gloves - Agility", "Agilité (+5)", "Agility (+5)") },
  Feet: { best: ench("Enchant Boots - Greater Agility", "Agilité supérieure (+7)", "Greater Agility (+7)"), cheaper: ench("Enchant Boots - Lesser Agility", "Agilité inférieure (+4)", "Lesser Agility (+4)") },
  "Main Hand": { best: ench("Enchant 2H Weapon - Agility", "Agilité (+25)", "Agility (+25)") },
};


/* ---------- Unités ---------- */

type Raw = Partial<Record<WeightKey, number>>;
const round = (x: number) => Math.round(x * 1000) / 1000;
/** Poids par point de score (WowSims) → par 1 % pour le toucher et le critique, tout ramené à `ref`. */
const ws = (raw: Raw, ref = 1): Weights => Object.fromEntries(WEIGHT_KEYS.flatMap(k => {
  const v = raw[k];
  return v === undefined ? [] : [[k, round((v * (k === "hit" || k === "hit2" ? RATING_PER_PERCENT.hit : k === "crit" ? RATING_PER_PERCENT.crit : 1)) / ref)]];
}));
/** Poids de GearSetImprover-Forever : hâte et expertise par 1 % → par point. */
const engine = (raw: Raw, ref = 1): Weights => Object.fromEntries(WEIGHT_KEYS.flatMap(k => {
  const v = raw[k];
  return v === undefined ? [] : [[k, round(v / (k === "haste" || k === "exp" ? RATING_PER_PERCENT[k] : 1) / ref)]];
}));

/* ---------- Sources ---------- */

const wowsims = (fr: string, en: string): WeightsSource => ({ kind: "wowsims", name: "WowSims Forever", what: { fr, en }, url: "https://wowsims.com/forever/", date: "2026-12-27" });
const GSI = "https://github.com/Yakilo/GearSetImprover-Forever/tree/main/tools/weights";
const PREPPED = "https://github.com/JustinWhittecar/prepped";
const measured = (fr: string, en: string, name = "GearSetImprover-Forever", url = GSI, date = "2026-12-18"): WeightsSource => ({ kind: "engine", name, what: { fr, en }, url, date });
const close = (fr: string, en: string, name: string, url: string, date: string): WeightsSource => ({ kind: "close", name, what: { fr, en }, url, date });

/**
 * Échelle des avis sur les effets (+20, +40 pour le Félin) : une pièce de la meilleure panoplie vaut une centaine de points
 * d'attaque, mais 45 environ pour un lanceur, 75 pour un soigneur ou un tank (relevé du 27/12 sur les objets de WowSims).
 */
const CASTER_FX = 0.5, HEALER_FX = 0.75, TANK_FX = 0.75;

const RAID_HEAL = measured("soins de raid sur 4 minutes, moitié à court de mana, moitié sans manquer", "raid healing over 4 minutes, half short on mana, half with mana to spare");

/* ---------- Ce que chaque classe porte (WowSims Forever, capacités des classes) ---------- */

const CLOTH = [0, 1], LEATHER = [0, 1, 2], MAIL = [0, 1, 2, 3], PLATE = [0, 1, 2, 3, 4], SHIELD = 6;
const BOWS = [2, 3, 18], THROWN = 16, WAND = 19;
const WEAPONS: Record<ClassName, number[]> = {
  Warrior: [0, 1, 4, 5, 6, 7, 8, 10, 13, 15, ...BOWS, THROWN],
  Paladin: [0, 1, 4, 5, 6, 7, 8],
  Hunter: [0, 1, 6, 7, 8, 10, 13, 15, ...BOWS],
  Rogue: [0, 4, 7, 13, 15, ...BOWS, THROWN],
  Priest: [4, 10, 15, WAND],
  Shaman: [0, 1, 4, 5, 10, 13, 15],
  Mage: [7, 10, 15, WAND],
  Warlock: [7, 10, 15, WAND],
  // Armes d'hast (6) : permises aux druides de Forever
  Druid: [4, 5, 6, 10, 13, 15],
};
const LIBRAM = 7, IDOL = 8, TOTEM = 9;
/** Main gauche : objet tenu, bouclier, deuxième arme. */
const HELD = 23, OFF_SHIELD = 14, DUAL = [13, 22];

type Gear = Pick<BisProfile, "armor" | "offHand"> & Partial<Pick<BisProfile, "weapons" | "hands" | "enchants">>;
type Spec = Gear & Pick<BisProfile, "hitKind" | "weights" | "source" | "fxScale">;
const slug = (s: string) => s.toLowerCase().replace(/ /g, "-");
const profile = (cls: ClassName, spec: string, p: Spec): BisProfile => ({
  key: `${slug(cls)}-${slug(spec)}`, cls, spec, weapons: WEAPONS[cls],
  ...(cls === "Paladin" ? { relic: LIBRAM } : cls === "Druid" ? { relic: IDOL } : cls === "Shaman" ? { relic: TOTEM } : {}), ...p,
});

/* ---------- Profils ---------- */

/** Vitesses usuelles, pour réunir en un poids par DPS ce que WowSims compte en DPS et en dégâts moyens du coup. */
const BOW_SPEED = 2.8, MELEE_SPEED = 2.6;
/** Chasseur « tourelle » de WowSims (BM, MM), en Agilité ; 0,34 = 1 de puissance d'attaque. */
const TURRET = ws({ agi: 1, int: 0.81, spi: 0.21, ap: 0.34, rap: 0.34, arp: 0.12, hit: 1.32, crit: 0.87, haste: 0.84, mp5: 0.66, rdps: 2.63 + 0.21 * BOW_SPEED }, 0.34);
/** Feu, mesuré avec le moteur de WowSims ; repris par Givrefeu, qui porte le même équipement chez WowSims. */
const FIRE = engine({ sp: 1, fire: 0.88, arcane: 0.12, int: 0.38, spi: 0.09, crit: 12.69, haste: 11.83, hit: 18.33, spen: 2.38, mp5: 0.15 });

const caster = (cls: "Mage" | "Warlock", spec: string, weights: Weights, source: WeightsSource) =>
  profile(cls, spec, { armor: CLOTH, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX, weights, source });

export const BIS_PROFILES: BisProfile[] = [
  /* Guerrier */
  profile("Warrior", "Arms", { armor: PLATE, offHand: [], hands: "2h", hitKind: "melee",
    weights: ws({ str: 2.2, agi: 1.92, ap: 1, arp: 0.5, hit: 4.88, crit: 2.54, haste: 1.32, exp: 1.78, wdps: 17.24 }), source: wowsims("Armes, équipement BiS", "Arms, BiS gear") }),
  profile("Warrior", "Fury", { armor: PLATE, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ str: 2.2, agi: 1.49, ap: 1, arp: 0.44, hit: 2.41, hit2: 0.57, crit: 1.98, haste: 2.11, exp: 2.62, wdps: 10.52, odps: 4.2 }), source: wowsims("Fureur à deux armes, équipement BiS", "Fury, dual wield, BiS gear") }),
  profile("Warrior", "Protection", { armor: [...PLATE, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee", fxScale: TANK_FX,
    weights: ws({ sta: 1.15, hp5: 0.07, str: 0.63, agi: 0.66, ap: 0.27, hit: 0.68, crit: 0.49, haste: 0.28, exp: 0.79, arp: 0.12, def: 0.5, bv: 0.95, dodge: 0.2, parry: 0.22, armor: 0.08, wdps: 1.32 }),
    source: wowsims("Protection équilibrée (survie et menace), équipement BiS", "Balanced Protection (survival and threat), BiS gear") }),
  // Menace du guerrier Protection (GearSetImprover) et valeur de blocage (Prepped), 1 PA = 0,44 ; de dos, l'expertise vaut le toucher
  profile("Warrior", "Gladiator", { armor: [...PLATE, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee",
    weights: engine({ str: 1, agi: 0.31, ap: 0.44, crit: 9.19, haste: 3.35, arp: 0.15, hit: 16.55, exp: 16.55, bv: 0.41, wdps: 2.15 }, 0.44),
    source: close("aucune simulation du Gladiateur : dégâts et menace du guerrier Protection au bouclier", "no Gladiator simulation: damage and threat of the shield Protection warrior", "GearSetImprover-Forever", GSI, "2026-12-18") }),

  /* Paladin */
  profile("Paladin", "Holy Heal", { armor: [...PLATE, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.16, spi: 0.38, crit: 22.57, haste: 16.04, mp5: 1.81 }), source: RAID_HEAL }),
  profile("Paladin", "Holy DPS", { armor: [...PLATE, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: engine({ sp: 1, holy: 0.85, int: 0.4, spi: 0.1, crit: 7.7, haste: 3, hit: 12, mp5: 0.2, str: 0.2, ap: 0.1, wdps: 0.4 }),
    source: close("aucune simulation : valeurs « Shockadin » faites à la main, toucher aligné sur les lanceurs de WowSims", "no simulation: hand-made “Shockadin” values, hit set like the WowSims casters", "Pawn Forever", "https://github.com/turlockmike/pawn-forever", "2026-12-08") }),
  // Formule de WowSims pour ses tanks (0,6 × menace + 1,15 × dégâts subis) sur les deux mesures de Prepped ; un poids négatif compte zéro
  profile("Paladin", "Protection", { armor: [...PLATE, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee", fxScale: TANK_FX,
    weights: ws({ sta: 1.155, hp5: 0.07, str: 0.616, agi: 0.525, ap: 0.273, sp: 1.553, holy: 1.553, hit: 0.812, crit: 1.1, haste: 1.093, exp: 2.718, arp: 0.042, def: 0.504, block: 0.659, bv: 0.13, dodge: 0.191, parry: 0.175, armor: 0.027, wdps: 3.509 }),
    source: measured("tank équilibré : menace et dégâts subis mesurés, réunis comme WowSims le fait pour ses tanks", "balanced tank: measured threat and damage taken, combined the way WowSims does for its tanks", "Prepped", PREPPED, "2026-12-24") }),
  profile("Paladin", "Retribution", { armor: PLATE, offHand: [], hands: "2h", hitKind: "melee",
    weights: ws({ str: 2.4, agi: 1.79, int: 1.11, ap: 1, sp: 1.46, holy: 1.46, spen: 0.17, arp: 0.25, hit: 6.726, crit: 2.458, haste: 2.067, exp: 5.341, mp5: 0.03, wdps: 14.25 }),
    source: wowsims("Vindicte « Unsealed Wrath »", "Retribution, “Unsealed Wrath”") }),

  /* Chasseur : 1 de puissance d'attaque = 1 */
  profile("Hunter", "Beast Mastery", { armor: MAIL, offHand: DUAL, hitKind: "melee", weights: TURRET, source: wowsims("chasseur à distance (« Turret »)", "ranged hunter (“Turret”)") }),
  profile("Hunter", "Marksmanship", { armor: MAIL, offHand: DUAL, hitKind: "melee", weights: TURRET, source: wowsims("chasseur à distance (« Turret »)", "ranged hunter (“Turret”)") }),
  // Au-delà du cap : part mesurée par GearSetImprover (9,13 pour 26,70 sous le cap)
  profile("Hunter", "Survival", { armor: MAIL, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 1, str: 0.38, int: 0.69, ap: 0.48, rap: 0.14, arp: 0.15, hit: 2.32, hit2: 0.79, crit: 1.13, haste: 1.14, exp: 1.84, mp5: 0.22,
      wdps: 2.28 + 0.72 * MELEE_SPEED, odps: 1.11 + 0.01 * MELEE_SPEED, rdps: 0.06 + 0.1 * BOW_SPEED }, 0.48),
    source: wowsims("Survie au corps à corps, deux armes (« Melee »)", "melee Survival, dual wield (“Melee”)") }),

  /* Voleur : au-delà du cap, mesures de GearSetImprover (celle de WowSims date d'avant ses poids actuels) */
  profile("Rogue", "Assassination", { armor: LEATHER, weapons: [15, ...BOWS, THROWN], offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 2.06, str: 1.1, ap: 1, sta: 0.01, crit: 2.02, haste: 1.93, hit: 2.8, hit2: 1.82, exp: 2.77, arp: 0.4, spen: 0.65, wdps: 8.44, odps: 4.16 }), source: wowsims("Assassinat", "Assassination") }),
  profile("Rogue", "Combat", { armor: LEATHER, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 1.96, str: 1.1, ap: 1, sta: 0.01, crit: 1.7, haste: 1.72, hit: 2.42, hit2: 1.7, exp: 2.55, arp: 0.41, spen: 0.19, wdps: 10.57, odps: 2.93 }), source: wowsims("Combat, Attaque pernicieuse", "Combat, Sinister Strike") }),
  profile("Rogue", "Subtlety", { armor: LEATHER, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 1.93, str: 1.1, ap: 1, sta: 0.01, crit: 1.63, haste: 1.43, hit: 2.12, hit2: 1.42, exp: 2.42, arp: 0.33, spen: 0.16, wdps: 10.47, odps: 2.27 }), source: wowsims("Finesse", "Subtlety") }),

  /* Prêtre */
  profile("Priest", "Discipline Heal", { armor: CLOTH, offHand: [HELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.02, spi: 0.53, crit: 7.4, haste: 0, mp5: 1.47 }), source: RAID_HEAL }),
  profile("Priest", "Discipline DPS", { armor: CLOTH, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.58, spi: 0.57, sp: 1, holy: 0.81, shadow: 0.19, hit: 0.37, crit: 0.32, haste: 0.43, mp5: 1.46 }), source: wowsims("prêtre Châtiment (« Smite »)", "Smite priest") }),
  // Mana toutes les 5 s : mesurée à part par la même source (3,9 à court de mana, 0 sans manquer)
  profile("Priest", "Holy", { armor: CLOTH, offHand: [HELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.3, spi: 1, crit: 6.97, haste: 2.15, mp5: 1.95 }), source: RAID_HEAL }),
  // Hâte : −0,09 chez WowSims, comptée zéro
  profile("Priest", "Shadow", { armor: CLOTH, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.26, sp: 1, shadow: 1, spen: 2.49, hit: 1.2, crit: 0.99, haste: 0, mp5: 0.01 }), source: wowsims("Ombre", "Shadow") }),

  /* Chaman */
  profile("Shaman", "Elemental", { armor: [...MAIL, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.19, spi: 0.02, sp: 1, fire: 0.31, nature: 0.69, spen: 1.81, hit: 1.18, crit: 0.61, haste: 1.23, mp5: 0.04 }), source: wowsims("Élémentaire", "Elemental") }),
  profile("Shaman", "Enhancement DPS", { armor: MAIL, offHand: [], hands: "2h", hitKind: "melee",
    weights: ws({ str: 2.2, agi: 1.54, int: 2.21, spi: 0.28, ap: 1, sp: 1.38, fire: 0.69, nature: 0.69, spen: 3.09, arp: 0.39, hit: 7.7, crit: 2.91, haste: 2.52, exp: 5.02, wdps: 14.44 }),
    source: wowsims("Amélioration, arme à deux mains", "Enhancement, two-hander") }),
  // Armure : celle du guerrier Protection de WowSims (la source la compte 0,2, un bouclier vaudrait alors six pièces)
  profile("Shaman", "Enhancement Tank", { armor: [...MAIL, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee", fxScale: TANK_FX,
    weights: engine({ sta: 1, armor: 0.08, def: 0.85, dodge: 0.65, parry: 0.55, block: 0.15, bv: 0.5, hp5: 0.1, str: 0.45, agi: 0.5, ap: 0.22, sp: 0.45, nature: 0.25, int: 0.4, spi: 0.12, mp5: 0.35, crit: 4.9, haste: 2, hit: 3.75, exp: 5.625, wdps: 4 }),
    source: close("aucune simulation : valeurs faites à la main", "no simulation: hand-made values", "Pawn Forever", "https://github.com/turlockmike/pawn-forever", "2026-12-08") }),
  profile("Shaman", "Restoration", { armor: [...MAIL, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.01, spi: 0.61, crit: 7.92, haste: 9.07, mp5: 1.49 }), source: RAID_HEAL }),

  /* Mage et démoniste : toucher mesuré sous le cap */
  caster("Mage", "Arcane", engine({ sp: 1, arcane: 0.89, fire: 0.11, int: 1.03, spi: 0.34, crit: 11.78, haste: 15.91, hit: 18.75, spen: 2.74, mp5: 0.49 }), measured("Arcanes, équipement de raid", "Arcane, raid gear")),
  caster("Mage", "Fire", FIRE, measured("Feu, équipement de raid", "Fire, raid gear")),
  caster("Mage", "Frost", engine({ sp: 1, frost: 1, int: 0.19, spi: 0.03, crit: 9.58, haste: 10.06, hit: 17.48, spen: 2.18, mp5: 0.06 }), measured("Givre, équipement de raid", "Frost, raid gear")),
  caster("Mage", "Frostfire", FIRE, close("pas de mesure pour Givrefeu : poids du Feu, dont WowSims lui donne l'équipement", "no measure for Frostfire: Fire weights, whose gear WowSims gives it", "GearSetImprover-Forever", GSI, "2026-12-18")),
  caster("Warlock", "Affliction", engine({ sp: 1, shadow: 1, int: 0.4, spi: 0.02, crit: 11.04, haste: 5.14, hit: 7.62, spen: 0.39, mp5: 0.36 }), measured("Affliction, avant raid", "Affliction, pre-raid gear")),
  caster("Warlock", "Demonology", engine({ sp: 1, fire: 0.75, shadow: 0.25, int: 0.34, spi: 0.05, crit: 8.45, haste: 6.97, hit: 14.02, spen: 1.58, mp5: 0.25 }), measured("Démonologie, avant raid", "Demonology, pre-raid gear")),
  caster("Warlock", "Destruction", engine({ sp: 1, fire: 0.65, shadow: 0.35, int: 0.36, spi: 0.1, crit: 9.88, haste: 7.97, hit: 13.15, spen: 2.67, mp5: 0.3 }), measured("Destruction, avant raid", "Destruction, pre-raid gear")),

  /* Druide */
  profile("Druid", "Balance", { armor: LEATHER, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.23, spi: 0.02, sp: 1, arcane: 0.62, nature: 0.38, hit: 1.15, crit: 0.72, haste: 1, mp5: 0.08 }), source: wowsims("Équilibre, avant raid", "Balance, pre-raid gear") }),
  // WowSims compte en DPS : 0,2448 = 1 de puissance d'attaque. L'Endurance reste affichée, à zéro
  profile("Druid", "Feral Cat", { armor: LEATHER, offHand: [HELD], hitKind: "melee", enchants: CAT_ENCHANTS,
    weights: { sta: 0, ...ws({ str: 0.5977, agi: 0.6774, int: 0.0512, spi: 0.0214, ap: 0.2448, fap: 0.2448, hit: 0.5751, crit: 0.5303, haste: 0.2071, arp: 0.0826, exp: 0.5498, mp5: 0.0717, wdps: 2.168 }, 0.2448) },
    source: wowsims("Félin", "Feral Cat") }),
  // Armure d'un objet : multiplicateur de la forme d'ours compris
  profile("Druid", "Feral Bear", { armor: LEATHER, offHand: [HELD], hitKind: "melee", fxScale: TANK_FX,
    weights: ws({ sta: 1.110559, armor: 0.202107, def: 1.870627, dodge: 0.222519, hp5: 0.052395, str: 0.459347, agi: 0.439837, ap: 0.208794, fap: 0.208794, hit: 0.733454, crit: 0.345006, haste: 0.14917, arp: 0.073036, exp: 2.149009, wdps: 2.923117 }),
    source: wowsims("Ours (survie et menace)", "Feral Bear (survival and threat)") }),
  profile("Druid", "Restoration", { armor: LEATHER, offHand: [HELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.12, spi: 1.83, crit: 11.56, haste: 7.47, mp5: 2.45 }), source: RAID_HEAL }),
];

export const bisProfile = (cls: string, spec: string) => BIS_PROFILES.find(p => p.cls === cls && p.spec === spec) ?? null;
