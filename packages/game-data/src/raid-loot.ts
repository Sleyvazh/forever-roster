import type { BisSource } from "./bis";

/**
 * Butin des nouveaux raids de Forever (ouverts le 09/12/2026) : Barrow Deeps, Hyjal Summit et le nouvel Onyxia.
 * Relevé du 10/12/2026 recoupé avec le cache du jeu de Flo (rapport : projet, `claude/butin-raids-rapport.md`) :
 * CoachCarry (numéros et boss), wowtbc.gg (noms par boss), Umbral Market (données du serveur). Règle : rien sans
 * référence, rien sans numéro ; la base du jeu l'emporte toujours, une correction d'admin l'emporte sur tout.
 * Mis à jour par la tâche du lundi « Provenances BiS Forever Roster ».
 */

export type TokenFamily = "Warden" | "Sentinel" | "Harbinger";
export type TokenSlot = "Head" | "Shoulder" | "Chest" | "Hands" | "Legs" | "Feet";

/** Butin des boss (boss "" : trash). Les jetons et les pièces de set n'y sont pas (RAID_TOKENS, TIER1_SETS). */
export const RAID_LOOT: { instance: string; boss: string; ref: string; items: number[] }[] = [
  { instance: "Barrow Deeps", boss: "Chillhowl", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    279493, // Chillhowl's Dominion
    278555, // Deepscar Knucklebreaker
    278611, // Legguards of Bitter Cold
    278657, // Deepwell Armguards
  ] },
  { instance: "Barrow Deeps", boss: "Khalith the Dreadspinner", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278664, // Gallowsbough
    278934, // Dreadspun Legwraps
    278936, // Mask of the Dreadmother
    278938, // Venomclasp Gauntlets
    278939, // The Hanging Thread
    278942, // Gravesilk Mantle
  ] },
  { instance: "Barrow Deeps", boss: "Amethrax", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278914, // Crystalheart Skullcap
    278918, // Gemcutter's Grips
    278920, // Talusguard Legplates
    278921, // Ring of Violet Diamonds
  ] },
  { instance: "Barrow Deeps", boss: "Elder Tangleclaw", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278668, // The Tangleclaw
    278669, // Blackmaw Chopper
    278958, // Greatbear Legguards
    278960, // Crown of the Blackmaw
    278962, // Omenfur Pelt
    278963, // Totem of Elders
  ] },
  { instance: "Barrow Deeps", boss: "Well of Sorrow", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278932, // Undertow Legplates
  ] },
  { instance: "Barrow Deeps", boss: "", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278992, // Barrow Bastion
  ] },
  { instance: "Hyjal Summit", boss: "Bandalar", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278202, // Dreampiercer
    278203, // Moonwoven Leggings
    278204, // Wildkeeper's Cord
    278205, // Longwatch Handguards
    278206, // Dreamcaller's Visage
    278207, // Ironoak Breastplate
    278208, // Seed of Eternity
    278209, // Bandalar's Grasp
    278210, // Moonwake Bands
    278211, // Grovewalker Treads
    278212, // Mantle of the Greatstag
    278509, // Vest of the Lightless Sky
    278519, // Votive Ring
    278496, // Starbreaker Gauntlets
  ] },
  { instance: "Hyjal Summit", boss: "Ancient of Decay", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278251, // Blightbark Hauberk
    279485, // Gloves of Unbound Thought
  ] },
  { instance: "Hyjal Summit", boss: "Ancient of Decay", ref: "https://umbralmarket.com/forever/guides/hyjal-summit", items: [
    278240, // Rootbound Girdle
  ] },
  { instance: "Hyjal Summit", boss: "Time-Lost Battalion", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278264, // Vaelorian's Clutches
    278266, // Legionstriders
    278267, // Legguards of the Last Stand
    278269, // Basaltus' Seal
    278526, // Pauldrons of Zin-Azshari
  ] },
  { instance: "Hyjal Summit", boss: "Sylvestris Dusksong", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278278, // Libram of the Wild Sky
  ] },
  { instance: "Hyjal Summit", boss: "Old Gloomlurker", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278226, // Wand of Forgotten Wails
    278227, // Dreadmire Hatchet
    278413, // Mirewoven Mitts
    278414, // Miststalker Leggings
    278416, // Belt of Faded Steps
    278417, // Helm of the Murkwatch
    278418, // Suffocating Gauntlets
    278419, // Old Gloomlurker Eye
    278420, // Robe of Unseen Whispers
    278421, // Spaulders of Lost Paths
    278422, // Gloomhide Chestguard
    278424, // Girdle of the Drowned
    278425, // Patient Terror Pauldrons
    278426, // Gloomrunner's Ring
    278514, // Shroud of Bygone Thrones
  ] },
  { instance: "Hyjal Summit", boss: "Gharalis the Abyssal", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278504, // Gharalis' Nightmare
    278228, // Halberd of Regret
    278428, // Cincture of Possession
    278430, // Rothide Handguards
    278431, // Pauldrons of the Hollow God
    278432, // Helm of the Empty Vessel
    278433, // Loop of Lingering Echoes
    278434, // Specterskin Bracers
    278435, // Bands of the Abyss
    278436, // Leggings of Borrowed Flesh
    278438, // Soulwake Gauntlets
    278439, // Monolith Sabatons
    278440, // Totem of The Undergrove
    278442, // Sunken Spaulders
    279491, // Stagspeaker Sash
    280206, // Abysswalker Greathammer
  ] },
  { instance: "Hyjal Summit", boss: "Kathris the Haunted", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278449, // Tunic of the Restless
    278450, // Phantomspeaker Mask
    278463, // Shriekstep Slippers
  ] },
  { instance: "Hyjal Summit", boss: "Anara Chillwind", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278299, // Robe of Veiled Stars
    278301, // Phasewalkers
    278302, // Crown of the Crescent Hunt
    278303, // Shattering Star Girdle
    278304, // Prism of Duality
    278305, // Wand of Pale Light
    278306, // Moonstep Slippers
    278309, // Starfall Leggings
    278500, // Convergence Plate
    278221, // Eventide Blade
  ] },
  { instance: "Hyjal Summit", boss: "Elder Minderel", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278312, // Frozen Shoulderpads
    278480, // Foreststalker Treads
  ] },
  { instance: "Hyjal Summit", boss: "Tracker Stillwind", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278224, // Yjn'raathma, Sword of the Still Wind
    278451, // Crown of Vigilance
  ] },
  { instance: "Onyxia's Lair", boss: "Onyxia", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot", items: [
    17064, // Shard of the Scale
    17068, // Deathbringer
    17075, // Vis'kag the Bloodletter
    228166, // Key to the Kingdom
    278548, // Sash of the Broodmother
    278549, // Bracers of Royal Authority
    278550, // Regent's Veil
    278551, // Matron's Call
    278552, // Grips of Influence
    278553, // Prestor's Stride
  ] },
];

const TOKEN_REF = "https://coachcarry.com/blog/wow-forever-raid-loot-tables";
const TOKEN_NAME: Record<TokenSlot, string> = { Head: "Helm", Shoulder: "Pauldrons", Chest: "Chestguard", Hands: "Gloves", Legs: "Leggings", Feet: "Boots" };
/** Boss qui donne chaque jeton (torse, mains et jambes : pas encore connus au 10/12). */
const TOKEN_BOSS: Partial<Record<TokenSlot, { instance: string; boss: string }>> = {
  Head: { instance: "Onyxia's Lair", boss: "Onyxia" },
  Shoulder: { instance: "Hyjal Summit", boss: "Kathris the Haunted" },
  Feet: { instance: "Hyjal Summit", boss: "Tracker Stillwind" },
};
/** Premier numéro de chaque emplacement : Warden, puis Sentinel, puis Harbinger. */
const TOKEN_FIRST: Record<TokenSlot, number> = { Chest: 279024, Shoulder: 279028, Head: 279031, Hands: 279034, Legs: 279037, Feet: 279040 };
const FAMILIES: TokenFamily[] = ["Warden", "Sentinel", "Harbinger"];

/** Jetons du Tier 1 (« Corrupted Helm of the Warden »…), par numéro. Familles : Warden (druide, chasseur, mage), Sentinel (paladin, prêtre, voleur), Harbinger (chaman, démoniste, guerrier). */
export const RAID_TOKENS: Record<number, { name: string; family: TokenFamily; slot: TokenSlot; instance?: string; boss?: string; ref: string }> = Object.fromEntries(
  (Object.keys(TOKEN_FIRST) as TokenSlot[]).flatMap(slot => FAMILIES.map((family, i) => [TOKEN_FIRST[slot] + i, {
    name: `Corrupted ${TOKEN_NAME[slot]} of the ${family}`, family, slot, ...TOKEN_BOSS[slot], ref: TOKEN_REF,
  }])),
);

/** Les 18 sets du Tier 1 (sets 2098 à 2115 du jeu, cache de Flo du 10/12) : six pièces, échangées contre les jetons de leur famille. */
export const TIER1_SETS: { id: number; name: string; family: TokenFamily; items: number[] }[] = [
  { id: 2098, name: "Manaflare", family: "Warden", items: [280450, 280451, 280452, 280453, 280454, 280455] },
  { id: 2099, name: "Grimstitch", family: "Sentinel", items: [280872, 280875, 280876, 280877, 280878, 280879] },
  { id: 2100, name: "Demonheart", family: "Harbinger", items: [280882, 280883, 280886, 280887, 280888, 280889] },
  { id: 2101, name: "Wildstalker", family: "Warden", items: [280893, 280894, 280895, 280896, 280897, 280898] },
  { id: 2102, name: "Glory", family: "Harbinger", items: [280899, 280900, 280901, 280902, 280903, 280904] },
  { id: 2103, name: "Glory", family: "Harbinger", items: [280905, 280906, 280907, 280908, 280909, 280910] },
  { id: 2104, name: "Conviction", family: "Sentinel", items: [280912, 280913, 280914, 280915, 280917, 280918] },
  { id: 2105, name: "Conviction", family: "Sentinel", items: [280919, 280920, 280921, 280922, 280923, 280924] },
  { id: 2106, name: "Justice", family: "Sentinel", items: [280925, 280926, 280927, 280928, 280929, 280930] },
  { id: 2107, name: "Justice", family: "Sentinel", items: [280931, 280932, 280933, 280934, 280935, 280936] },
  { id: 2108, name: "Justice", family: "Sentinel", items: [280937, 280938, 280939, 280940, 280941, 280942] },
  { id: 2109, name: "Spiritcaller", family: "Harbinger", items: [280944, 280945, 280947, 280949, 280950, 280951] },
  { id: 2110, name: "Spiritcaller", family: "Harbinger", items: [280952, 280953, 280954, 280955, 280956, 280957] },
  { id: 2111, name: "Spiritcaller", family: "Harbinger", items: [280958, 280959, 280960, 280961, 280962, 280963] },
  { id: 2112, name: "Grovekeeper", family: "Warden", items: [280965, 280967, 280971, 280974, 280976, 280977] },
  { id: 2113, name: "Grovekeeper", family: "Warden", items: [280986, 280987, 280988, 280989, 280990, 280991] },
  { id: 2114, name: "Grovekeeper", family: "Warden", items: [280998, 280999, 281000, 281001, 281002, 281003] },
  { id: 2115, name: "Grovekeeper", family: "Warden", items: [280992, 280993, 280994, 280995, 280996, 280997] },
];

const LOOT_BY_ITEM = new Map(RAID_LOOT.flatMap(e => e.items.map(id => [id, e] as const)));
const SET_BY_ITEM = new Map(TIER1_SETS.flatMap(s => s.items.map(id => [id, s] as const)));
/** Emplacement du jeton d'après l'InventoryType de la pièce (5 plastron et 20 robe : torse). */
const SLOT_OF: Record<number, TokenSlot> = { 1: "Head", 3: "Shoulder", 5: "Chest", 20: "Chest", 10: "Hands", 7: "Legs", 8: "Feet" };

/** Provenance relevée d'un objet de boss (ou de trash) des nouveaux raids ; null : pas dans la table. */
export function raidSource(itemId: number): BisSource | null {
  const e = LOOT_BY_ITEM.get(itemId);
  if (!e) return null;
  return { kind: "raid", where: e.instance, ...(e.boss ? { npc: e.boss } : {}), ref: e.ref };
}

/** Provenance d'une pièce du Tier 1 : le jeton de sa famille pour son emplacement, et le boss qui le donne s'il est connu. */
export function tierSource(itemId: number, inventoryType: number): BisSource | null {
  const set = SET_BY_ITEM.get(itemId), slot = SLOT_OF[inventoryType];
  if (!set || !slot) return null;
  const token = RAID_TOKENS[TOKEN_FIRST[slot] + FAMILIES.indexOf(set.family)]!;
  return { kind: "raid", ...(token.instance ? { where: token.instance, npc: token.boss } : {}), token: token.name, ref: token.ref };
}
