import { RATING_PER_PERCENT, WEIGHT_KEYS, type BisBuild, type BisEnchantPick, type BisEnchantRef, type BisProfile, type BisText, type GearSlot, type WeightKey, type Weights, type WeightsSource } from "./bis";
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
 * Montages au choix du joueur (demande de Flo, 27/12 : « pour chaque classe, ouvre le choix à l'utilisateur ») : les autres
 * poids que WowSims publie pour la spé, et les mesures de GearSetImprover-Forever à plusieurs cibles (4 ennemis de niveau 62,
 * donc cap de toucher de donjon) et pour les soigneurs (à court de mana, ou mana à volonté).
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

/* ---------- Montages au choix ---------- */

const SINGLE: BisText = { fr: "Une cible", en: "Single target" };
/** Plusieurs cibles, mesuré par GearSetImprover ; les poids sont ramenés à la même unité que le montage par défaut. */
const aoe = (weights: Weights, fr = "", en = ""): BisBuild => ({
  key: "aoe", name: { fr: "Plusieurs cibles (donjon)", en: "Multiple targets (dungeon)" }, target: "dungeon", weights,
  source: measured(`4 cibles de niveau 62${fr}`, `4 level 62 targets${en}`),
});
/** Soigneur : les deux mesures dont le montage par défaut est la moyenne ; un poids négatif compte zéro. */
const healer = (mana: Raw, free: Raw): Pick<BisProfile, "buildName" | "builds"> => ({
  buildName: { fr: "Équilibré", en: "Balanced" },
  builds: [
    { key: "mana", name: { fr: "À court de mana", en: "Short on mana" }, weights: engine({ heal: 1, ...mana }), source: measured("soins de raid sur 4 minutes, à court de mana", "raid healing over 4 minutes, short on mana") },
    { key: "free", name: { fr: "Mana à volonté", en: "Mana to spare" }, weights: engine({ heal: 1, ...free }), source: measured("soins de raid sur 4 minutes, sans manquer de mana", "raid healing over 4 minutes, with mana to spare") },
  ],
});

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
type Spec = Gear & Pick<BisProfile, "hitKind" | "weights" | "source" | "fxScale" | "buildName" | "builds">;
const slug = (s: string) => s.toLowerCase().replace(/ /g, "-");
const profile = (cls: ClassName, spec: string, p: Spec): BisProfile => ({
  key: `${slug(cls)}-${slug(spec)}`, cls, spec, weapons: WEAPONS[cls],
  ...(cls === "Paladin" ? { relic: LIBRAM } : cls === "Druid" ? { relic: IDOL } : cls === "Shaman" ? { relic: TOTEM } : {}), ...p,
});

/* ---------- Profils ---------- */

/** Vitesses usuelles, pour réunir en un poids par DPS ce que WowSims compte en DPS et en dégâts moyens du coup. */
const BOW_SPEED = 2.8, MELEE_SPEED = 2.6, TWO_HAND_SPEED = 3.5;
/** Chasseur « tourelle » de WowSims (BM, MM), en Agilité ; 0,34 = 1 de puissance d'attaque. */
const TURRET = ws({ agi: 1, int: 0.81, spi: 0.21, ap: 0.34, rap: 0.34, arp: 0.12, hit: 1.32, crit: 0.87, haste: 0.84, mp5: 0.66, rdps: 2.63 + 0.21 * BOW_SPEED }, 0.34);
/** Feu, mesuré avec le moteur de WowSims ; repris par Givrefeu, qui porte le même équipement chez WowSims. */
const FIRE = engine({ sp: 1, fire: 0.88, arcane: 0.12, int: 0.38, spi: 0.09, crit: 12.69, haste: 11.83, hit: 18.33, spen: 2.38, mp5: 0.15 });

/** Farouche hybride de WowSims : moyenne de ses poids de félin et d'ours, sur l'équipement hybride. */
const HYBRID: Raw = { sta: 0.5098, hp5: 0.0048, armor: 0.1011, def: 0.2225, str: 0.5098, agi: 0.5098, int: 0.026, spi: 0.0107, ap: 0.2183, fap: 0.2183, hit: 0.6705, crit: 0.4286, haste: 0.245, arp: 0.0798, exp: 1.0204, mp5: 0.0359, wdps: 2.4265 };

const caster = (cls: "Mage" | "Warlock", spec: string, weights: Weights, source: WeightsSource, more: Pick<BisProfile, "buildName" | "builds"> = {}) =>
  profile(cls, spec, { armor: CLOTH, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX, weights, source, ...more });

export const BIS_PROFILES: BisProfile[] = [
  /* Guerrier */
  profile("Warrior", "Arms", { armor: PLATE, offHand: [], hands: "2h", hitKind: "melee",
    weights: ws({ str: 2.2, agi: 1.92, ap: 1, arp: 0.5, hit: 4.88, crit: 2.54, haste: 1.32, exp: 1.78, wdps: 17.24 }), source: wowsims("Armes, équipement BiS", "Arms, BiS gear"),
    buildName: { fr: "Équipement de raid", en: "Raid gear" }, builds: [
      { key: "preraid", name: { fr: "Équipement avant raid", en: "Pre-raid gear" }, weights: ws({ str: 2.2, agi: 1.76, ap: 1, arp: 0.46, hit: 5.03, crit: 2.32, haste: 1.29, exp: 1.57, wdps: 16.71 }), source: wowsims("Armes, équipement avant raid", "Arms, pre-raid gear") },
      aoe(engine({ str: 1, agi: 0.58, ap: 0.45, crit: 10.13, haste: 4.74, arp: 0.15, hit: 15.65, exp: 6.95, wdps: 7.67 }, 0.45)),
    ] }),
  profile("Warrior", "Fury", { armor: PLATE, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ str: 2.2, agi: 1.49, ap: 1, arp: 0.44, hit: 2.41, hit2: 0.57, crit: 1.98, haste: 2.11, exp: 2.62, wdps: 10.52, odps: 4.2 }), source: wowsims("Fureur à deux armes, équipement BiS", "Fury, dual wield, BiS gear"),
    buildName: { fr: "Équipement de raid", en: "Raid gear" }, builds: [
      { key: "preraid", name: { fr: "Équipement avant raid", en: "Pre-raid gear" }, weights: ws({ str: 2.2, agi: 1.7, ap: 1, arp: 0.39, hit: 1.69, hit2: 0.57, crit: 2.26, haste: 1.76, exp: 2.35, wdps: 12.59, odps: 2.66 }), source: wowsims("Fureur à deux armes, équipement avant raid", "Fury, dual wield, pre-raid gear") },
      aoe(engine({ str: 1, agi: 0.55, ap: 0.45, crit: 10.93, haste: 5.17, arp: 0.14, hit: 11.23, hit2: 3.63, exp: 11.62, wdps: 4.24, odps: 2.13 }, 0.45)),
    ] }),
  profile("Warrior", "Protection", { armor: [...PLATE, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee", fxScale: TANK_FX,
    weights: ws({ sta: 1.15, hp5: 0.07, str: 0.63, agi: 0.66, ap: 0.27, hit: 0.68, crit: 0.49, haste: 0.28, exp: 0.79, arp: 0.12, def: 0.5, bv: 0.95, dodge: 0.2, parry: 0.22, armor: 0.08, wdps: 1.32 }),
    source: wowsims("Protection équilibrée (survie et menace), équipement BiS", "Balanced Protection (survival and threat), BiS gear"),
    // Offensif : WowSims y mesure le toucher au-delà du cap (0,02) ; sous le cap, celui du montage équilibré
    buildName: { fr: "Équilibré (survie et menace)", en: "Balanced (survival and threat)" }, builds: [
      { key: "offensive", name: { fr: "Offensif (plus de menace)", en: "Offensive (more threat)" },
        weights: ws({ sta: 1.15, hp5: 0.07, str: 0.64, agi: 0.74, ap: 0.27, hit: 0.68, crit: 0.47, haste: 0.33, exp: 0.95, arp: 0.12, def: 0.61, bv: 1.1, dodge: 0.28, parry: 0.27, armor: 0.1, wdps: 1.35 }),
        source: wowsims("Protection offensive, équipement BiS", "Offensive Protection, BiS gear") },
    ] }),
  // Menace du guerrier Protection (GearSetImprover) et valeur de blocage (Prepped), 1 PA = 0,44 ; de dos, l'expertise vaut le toucher
  profile("Warrior", "Gladiator", { armor: [...PLATE, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee",
    weights: engine({ str: 1, agi: 0.31, ap: 0.44, crit: 9.19, haste: 3.35, arp: 0.15, hit: 16.55, exp: 16.55, bv: 0.41, wdps: 2.15 }, 0.44),
    source: close("aucune simulation du Gladiateur : dégâts et menace du guerrier Protection au bouclier", "no Gladiator simulation: damage and threat of the shield Protection warrior", "GearSetImprover-Forever", GSI, "2026-12-18") }),

  /* Paladin */
  profile("Paladin", "Holy Heal", { armor: [...PLATE, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.16, spi: 0.38, crit: 22.57, haste: 16.04, mp5: 1.81 }), source: RAID_HEAL,
    ...healer({ int: 1.71, spi: 0.76, crit: 16.95, haste: 2.1, mp5: 3.62 }, { int: 0.6, spi: 0, crit: 28.19, haste: 29.98, mp5: 0 }) }),
  profile("Paladin", "Holy DPS", { armor: [...PLATE, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: engine({ sp: 1, holy: 0.85, int: 0.4, spi: 0.1, crit: 7.7, haste: 3, hit: 12, mp5: 0.2, str: 0.2, ap: 0.1, wdps: 0.4 }),
    source: close("aucune simulation : valeurs « Shockadin » faites à la main, toucher aligné sur les lanceurs de WowSims", "no simulation: hand-made “Shockadin” values, hit set like the WowSims casters", "Pawn Forever", "https://github.com/turlockmike/pawn-forever", "2026-12-08") }),
  // Formule de WowSims pour ses tanks (0,6 × menace + 1,15 × dégâts subis) sur les deux mesures de Prepped ; un poids négatif compte zéro
  profile("Paladin", "Protection", { armor: [...PLATE, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee", fxScale: TANK_FX,
    weights: ws({ sta: 1.155, hp5: 0.07, str: 0.616, agi: 0.525, ap: 0.273, sp: 1.553, holy: 1.553, hit: 0.812, crit: 1.1, haste: 1.093, exp: 2.718, arp: 0.042, def: 0.504, block: 0.659, bv: 0.13, dodge: 0.191, parry: 0.175, armor: 0.027, wdps: 3.509 }),
    source: measured("tank équilibré : menace et dégâts subis mesurés, réunis comme WowSims le fait pour ses tanks", "balanced tank: measured threat and damage taken, combined the way WowSims does for its tanks", "Prepped", PREPPED, "2026-12-24") }),
  profile("Paladin", "Retribution", { armor: PLATE, offHand: [], hands: "2h", hitKind: "melee",
    weights: ws({ str: 2.4, agi: 1.79, int: 1.11, ap: 1, sp: 1.46, holy: 1.46, spen: 0.17, arp: 0.25, hit: 6.726, crit: 2.458, haste: 2.067, exp: 5.341, mp5: 0.03, wdps: 14.25 }),
    source: wowsims("Vindicte « Unsealed Wrath »", "Retribution, “Unsealed Wrath”"),
    buildName: { fr: "Unsealed Wrath", en: "Unsealed Wrath" }, builds: [
      { key: "holy-shock", name: { fr: "Holy Shock", en: "Holy Shock" }, weights: ws({ str: 2.4, agi: 1.64, int: 0.97, ap: 1, sp: 1.76, holy: 1.76, spen: 0.17, arp: 0.24, hit: 5.958, crit: 2.457, haste: 1.603, exp: 4.614, mp5: 0.3, wdps: 14.36 }), source: wowsims("Vindicte « Holy Shock »", "Retribution, “Holy Shock”") },
      aoe(engine({ str: 1, agi: 0.75, int: 1.08, ap: 0.42, sp: 1.36, holy: 1, spen: 0.59, crit: 18.71, haste: 18.68, arp: 0.09, hit: 40.15, exp: 23.31, wdps: 5.89 }, 0.42)),
    ] }),

  /* Chasseur : 1 de puissance d'attaque = 1 */
  profile("Hunter", "Beast Mastery", { armor: MAIL, offHand: DUAL, hitKind: "melee", weights: TURRET, source: wowsims("chasseur à distance (« Turret »)", "ranged hunter (“Turret”)"),
    buildName: SINGLE, builds: [aoe(engine({ agi: 1, int: 0.4, ap: 0.33, rap: 0.33, crit: 13.16, haste: 15.27, arp: 0.12, mp5: 0.01, hit: 15.74, exp: 3.06, wdps: 0.18, rdps: 3.42 }, 0.33))] }),
  profile("Hunter", "Marksmanship", { armor: MAIL, offHand: DUAL, hitKind: "melee", weights: TURRET, source: wowsims("chasseur à distance (« Turret »)", "ranged hunter (“Turret”)"),
    buildName: SINGLE, builds: [aoe(engine({ agi: 1, int: 0.41, ap: 0.34, rap: 0.34, crit: 12.64, haste: 14.92, arp: 0.13, mp5: 0.03, hit: 15.83, exp: 1.25, wdps: 0.17, rdps: 3.68 }, 0.34))] }),
  // Au-delà du cap : part mesurée par GearSetImprover (9,13 pour 26,70 sous le cap)
  profile("Hunter", "Survival", { armor: MAIL, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 1, str: 0.38, int: 0.69, ap: 0.48, rap: 0.14, arp: 0.15, hit: 2.32, hit2: 0.79, crit: 1.13, haste: 1.14, exp: 1.84, mp5: 0.22,
      wdps: 2.28 + 0.72 * MELEE_SPEED, odps: 1.11 + 0.01 * MELEE_SPEED, rdps: 0.06 + 0.1 * BOW_SPEED }, 0.48),
    source: wowsims("Survie au corps à corps, deux armes (« Melee »)", "melee Survival, dual wield (“Melee”)"),
    // Alterner : arme à deux mains (Raptor Strike), lente ; à distance : la tourelle sans familier pour profiter de la hâte
    buildName: { fr: "Corps à corps, deux armes", en: "Melee, dual wield" }, builds: [
      { key: "weave", name: { fr: "Alterner arc et mêlée", en: "Melee weaving" }, offHand: [], hands: "2h",
        weights: ws({ agi: 1, str: 0.22, int: 0.44, spi: 0.03, ap: 0.39, rap: 0.19, arp: 0.14, hit: 1.43, crit: 0.83, haste: 0.52, exp: 0.64, mp5: 0.1, wdps: 0.61 * TWO_HAND_SPEED, rdps: 0.31 + 0.5 * BOW_SPEED }, 0.39),
        source: wowsims("Survie, tirs et corps à corps alternés (« Weave »)", "Survival, shots and melee weaved (“Weave”)") },
      { key: "ranged", name: { fr: "À distance", en: "Ranged" }, hands: undefined, weights: { ...TURRET, haste: 2 }, source: wowsims("Survie à distance (« Turret, No Pet »)", "ranged Survival (“Turret, No Pet”)") },
    ] }),

  /* Voleur : au-delà du cap, mesures de GearSetImprover (celle de WowSims date d'avant ses poids actuels) */
  profile("Rogue", "Assassination", { armor: LEATHER, weapons: [15, ...BOWS, THROWN], offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 2.06, str: 1.1, ap: 1, sta: 0.01, crit: 2.02, haste: 1.93, hit: 2.8, hit2: 1.82, exp: 2.77, arp: 0.4, spen: 0.65, wdps: 8.44, odps: 4.16 }), source: wowsims("Assassinat", "Assassination") }),
  profile("Rogue", "Combat", { armor: LEATHER, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 1.96, str: 1.1, ap: 1, sta: 0.01, crit: 1.7, haste: 1.72, hit: 2.42, hit2: 1.7, exp: 2.55, arp: 0.41, spen: 0.19, wdps: 10.57, odps: 2.93 }), source: wowsims("Combat, Attaque pernicieuse", "Combat, Sinister Strike"),
    buildName: { fr: "Attaque pernicieuse", en: "Sinister Strike" }, builds: [
      { key: "daggers", name: { fr: "Dagues (Attaque sournoise)", en: "Daggers (Backstab)" }, weapons: [15, ...BOWS, THROWN],
        weights: ws({ agi: 1.95, str: 1.1, ap: 1, sta: 0.01, crit: 1.68, haste: 1.7, hit: 2.35, hit2: 1.7, exp: 2.21, arp: 0.43, spen: 0.21, wdps: 10.18, odps: 2.97 }), source: wowsims("Combat aux dagues", "Combat, daggers") },
      aoe(engine({ str: 0.63, agi: 1, ap: 0.57, crit: 11.19, haste: 8.97, arp: 0.21, spen: 0.13, hit: 13.58, hit2: 8.62, exp: 11.75, wdps: 5.5, odps: 2.07 }, 0.57)),
    ] }),
  profile("Rogue", "Subtlety", { armor: LEATHER, offHand: DUAL, hands: "1h", hitKind: "melee",
    weights: ws({ agi: 1.93, str: 1.1, ap: 1, sta: 0.01, crit: 1.63, haste: 1.43, hit: 2.12, hit2: 1.42, exp: 2.42, arp: 0.33, spen: 0.16, wdps: 10.47, odps: 2.27 }), source: wowsims("Finesse", "Subtlety") }),

  /* Prêtre */
  profile("Priest", "Discipline Heal", { armor: CLOTH, offHand: [HELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.02, spi: 0.53, crit: 7.4, haste: 0, mp5: 1.47 }), source: RAID_HEAL,
    ...healer({ int: 1.89, spi: 1, crit: 7.05, haste: 0, mp5: 2.9 }, { int: 0.15, spi: 0.06, crit: 7.75, haste: 0, mp5: 0.04 }) }),
  profile("Priest", "Discipline DPS", { armor: CLOTH, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.58, spi: 0.57, sp: 1, holy: 0.81, shadow: 0.19, hit: 0.37, crit: 0.32, haste: 0.43, mp5: 1.46 }), source: wowsims("prêtre Châtiment (« Smite »)", "Smite priest") }),
  // Mana toutes les 5 s : mesurée à part par la même source (3,9 à court de mana, 0 sans manquer)
  profile("Priest", "Holy", { armor: CLOTH, offHand: [HELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.3, spi: 1, crit: 6.97, haste: 2.15, mp5: 1.95 }), source: RAID_HEAL,
    ...healer({ int: 2.45, spi: 1.75, crit: 7.03, haste: 0, mp5: 3.9 }, { int: 0.14, spi: 0.25, crit: 6.9, haste: 7.11, mp5: 0 }) }),
  // Hâte : −0,09 chez WowSims, comptée zéro
  profile("Priest", "Shadow", { armor: CLOTH, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.26, sp: 1, shadow: 1, spen: 2.49, hit: 1.2, crit: 0.99, haste: 0, mp5: 0.01 }), source: wowsims("Ombre", "Shadow"),
    buildName: SINGLE, builds: [aoe(engine({ sp: 1, shadow: 1, int: 0.24, crit: 12.79, haste: 2.55, spen: 1.49, mp5: 0.03, hit: 6.19 }))] }),

  /* Chaman */
  profile("Shaman", "Elemental", { armor: [...MAIL, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.19, spi: 0.02, sp: 1, fire: 0.31, nature: 0.69, spen: 1.81, hit: 1.18, crit: 0.61, haste: 1.23, mp5: 0.04 }), source: wowsims("Élémentaire", "Elemental"),
    buildName: SINGLE, builds: [aoe(engine({ sp: 1, fire: 0.32, nature: 0.68, int: 0.94, spi: 0.66, crit: 12.44, haste: 2.09, spen: 2.39, mp5: 1.77, hit: 21.82 }))] }),
  profile("Shaman", "Enhancement DPS", { armor: MAIL, offHand: [], hands: "2h", hitKind: "melee",
    weights: ws({ str: 2.2, agi: 1.54, int: 2.21, spi: 0.28, ap: 1, sp: 1.38, fire: 0.69, nature: 0.69, spen: 3.09, arp: 0.39, hit: 7.7, crit: 2.91, haste: 2.52, exp: 5.02, wdps: 14.44 }),
    source: wowsims("Amélioration, arme à deux mains", "Enhancement, two-hander"),
    buildName: SINGLE, builds: [aoe(engine({ str: 1, agi: 0.69, int: 1.38, ap: 0.45, sp: 1.66, nature: 0.29, crit: 25.38, haste: 21.86, arp: 0.17, spen: 3.23, mp5: 0.03, hit: 25, exp: 24.1, wdps: 6.44 }, 0.45))] }),
  // Armure : celle du guerrier Protection de WowSims (la source la compte 0,2, un bouclier vaudrait alors six pièces)
  profile("Shaman", "Enhancement Tank", { armor: [...MAIL, SHIELD], offHand: [OFF_SHIELD], hands: "1h", hitKind: "melee", fxScale: TANK_FX,
    weights: engine({ sta: 1, armor: 0.08, def: 0.85, dodge: 0.65, parry: 0.55, block: 0.15, bv: 0.5, hp5: 0.1, str: 0.45, agi: 0.5, ap: 0.22, sp: 0.45, nature: 0.25, int: 0.4, spi: 0.12, mp5: 0.35, crit: 4.9, haste: 2, hit: 3.75, exp: 5.625, wdps: 4 }),
    source: close("aucune simulation : valeurs faites à la main", "no simulation: hand-made values", "Pawn Forever", "https://github.com/turlockmike/pawn-forever", "2026-12-08") }),
  profile("Shaman", "Restoration", { armor: [...MAIL, SHIELD], offHand: [HELD, OFF_SHIELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.01, spi: 0.61, crit: 7.92, haste: 9.07, mp5: 1.49 }), source: RAID_HEAL,
    ...healer({ int: 1.97, spi: 1.22, crit: 12.35, haste: 4.26, mp5: 3 }, { int: 0.06, spi: 0, crit: 3.48, haste: 13.89, mp5: 0 }) }),

  /* Mage et démoniste : toucher mesuré sous le cap. Mages à plusieurs cibles : l'équipement simulé dépasse déjà le cap, le
     toucher sous le cap est donc celui de la mesure sur une cible */
  caster("Mage", "Arcane", engine({ sp: 1, arcane: 0.89, fire: 0.11, int: 1.03, spi: 0.34, crit: 11.78, haste: 15.91, hit: 18.75, spen: 2.74, mp5: 0.49 }), measured("Arcanes, équipement de raid", "Arcane, raid gear"),
    { buildName: SINGLE, builds: [aoe(engine({ sp: 1, arcane: 0.98, fire: 0.02, int: 1.08, spi: 1.8, crit: 19.46, haste: 0.03, spen: 4.34, hit: 18.75 }), " ; toucher repris de la mesure sur une cible", "; hit from the single-target measure")] }),
  caster("Mage", "Fire", FIRE, measured("Feu, équipement de raid", "Fire, raid gear"),
    { buildName: SINGLE, builds: [aoe(engine({ sp: 1, arcane: 0.98, fire: 0.02, int: 0.93, spi: 1.95, crit: 11.37, haste: 0, spen: 4.11, hit: 18.33 }), " ; toucher repris de la mesure sur une cible", "; hit from the single-target measure")] }),
  caster("Mage", "Frost", engine({ sp: 1, frost: 1, int: 0.19, spi: 0.03, crit: 9.58, haste: 10.06, hit: 17.48, spen: 2.18, mp5: 0.06 }), measured("Givre, équipement de raid", "Frost, raid gear"),
    { buildName: SINGLE, builds: [aoe(engine({ sp: 1, frost: 1, int: 1.76, spi: 1.73, crit: 25.57, haste: 0, spen: 5.62, hit: 17.48 }), " ; toucher repris de la mesure sur une cible", "; hit from the single-target measure")] }),
  caster("Mage", "Frostfire", FIRE, close("pas de mesure pour Givrefeu : poids du Feu, dont WowSims lui donne l'équipement", "no measure for Frostfire: Fire weights, whose gear WowSims gives it", "GearSetImprover-Forever", GSI, "2026-12-18")),
  caster("Warlock", "Affliction", engine({ sp: 1, shadow: 1, int: 0.4, spi: 0.02, crit: 11.04, haste: 5.14, hit: 7.62, spen: 0.39, mp5: 0.36 }), measured("Affliction, avant raid", "Affliction, pre-raid gear"),
    { buildName: SINGLE, builds: [aoe(engine({ sp: 1, fire: 0.37, shadow: 0.63, int: 1.19, spi: 0.5, crit: 24.41, haste: 6.83, spen: 8.92, mp5: 1.32, hit: 37.79 }))] }),
  caster("Warlock", "Demonology", engine({ sp: 1, fire: 0.75, shadow: 0.25, int: 0.34, spi: 0.05, crit: 8.45, haste: 6.97, hit: 14.02, spen: 1.58, mp5: 0.25 }), measured("Démonologie, avant raid", "Demonology, pre-raid gear"),
    { buildName: SINGLE, builds: [aoe(engine({ sp: 1, fire: 0.58, shadow: 0.42, int: 2.37, spi: 0.74, crit: 54.1, haste: 8.5, spen: 11.58, mp5: 2.38, hit: 63.94 }))] }),
  caster("Warlock", "Destruction", engine({ sp: 1, fire: 0.65, shadow: 0.35, int: 0.36, spi: 0.1, crit: 9.88, haste: 7.97, hit: 13.15, spen: 2.67, mp5: 0.3 }), measured("Destruction, avant raid", "Destruction, pre-raid gear"),
    { buildName: SINGLE, builds: [aoe(engine({ sp: 1, fire: 0.45, shadow: 0.55, int: 1.94, spi: 0.51, crit: 46.44, haste: 11.04, spen: 9.61, mp5: 2.05, hit: 57.19 }))] }),

  /* Druide */
  profile("Druid", "Balance", { armor: LEATHER, offHand: [HELD], hitKind: "spell", fxScale: CASTER_FX,
    weights: ws({ int: 0.23, spi: 0.02, sp: 1, arcane: 0.62, nature: 0.38, hit: 1.15, crit: 0.72, haste: 1, mp5: 0.08 }), source: wowsims("Équilibre, avant raid", "Balance, pre-raid gear"),
    buildName: SINGLE, builds: [aoe(engine({ sp: 1, arcane: 0.26, nature: 0.74, int: 0.41, spi: 0.12, crit: 14.98, haste: 14.5, spen: 1.33, mp5: 0.26, hit: 15.37 }))] }),
  // WowSims compte en DPS : 0,2448 = 1 de puissance d'attaque. L'Endurance reste affichée, à zéro
  profile("Druid", "Feral Cat", { armor: LEATHER, offHand: [HELD], hitKind: "melee", enchants: CAT_ENCHANTS,
    weights: { sta: 0, ...ws({ str: 0.5977, agi: 0.6774, int: 0.0512, spi: 0.0214, ap: 0.2448, fap: 0.2448, hit: 0.5751, crit: 0.5303, haste: 0.2071, arp: 0.0826, exp: 0.5498, mp5: 0.0717, wdps: 2.168 }, 0.2448) },
    source: wowsims("Félin", "Feral Cat"),
    buildName: { fr: "Félin", en: "Cat" }, builds: [
      // Moitié félin, moitié ours : 0,2183 = 1 de puissance d'attaque
      { key: "hybrid", name: { fr: "Hybride (félin et ours)", en: "Hybrid (cat and bear)" }, weights: ws(HYBRID, 0.2183), source: wowsims("Farouche hybride, félin et ours à parts égales", "hybrid Feral, equal parts cat and bear") },
      aoe({ sta: 0, ...engine({ str: 1, agi: 0.92, ap: 0.41, fap: 0.41, crit: 8.74, haste: 3.73, arp: 0.07, hit: 6.7, exp: 6.28, wdps: 2.21 }, 0.41) }),
    ] }),
  // Armure d'un objet : multiplicateur de la forme d'ours compris
  profile("Druid", "Feral Bear", { armor: LEATHER, offHand: [HELD], hitKind: "melee", fxScale: TANK_FX,
    weights: ws({ sta: 1.110559, armor: 0.202107, def: 1.870627, dodge: 0.222519, hp5: 0.052395, str: 0.459347, agi: 0.439837, ap: 0.208794, fap: 0.208794, hit: 0.733454, crit: 0.345006, haste: 0.14917, arp: 0.073036, exp: 2.149009, wdps: 2.923117 }),
    source: wowsims("Ours (survie et menace)", "Feral Bear (survival and threat)"),
    buildName: { fr: "Ours", en: "Bear" }, builds: [
      { key: "hybrid", name: { fr: "Hybride (ours et félin)", en: "Hybrid (bear and cat)" }, weights: ws(HYBRID), source: wowsims("Farouche hybride, ours et félin à parts égales", "hybrid Feral, equal parts bear and cat") },
    ] }),
  profile("Druid", "Restoration", { armor: LEATHER, offHand: [HELD], hitKind: "none", fxScale: HEALER_FX,
    weights: engine({ heal: 1, int: 1.12, spi: 1.83, crit: 11.56, haste: 7.47, mp5: 2.45 }), source: RAID_HEAL,
    ...healer({ int: 2, spi: 3.19, crit: 11.33, haste: 1.83, mp5: 4.89 }, { int: 0.24, spi: 0.46, crit: 11.78, haste: 13.11, mp5: 0.02 }) }),
];

export const bisProfile = (cls: string, spec: string) => BIS_PROFILES.find(p => p.cls === cls && p.spec === spec) ?? null;
