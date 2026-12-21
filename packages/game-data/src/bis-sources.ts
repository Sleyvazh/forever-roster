/**
 * Provenances de départ des objets (module BiS), relevées sur le web le 24/11/2026, complétées le 30/11/2026, le 07/12/2026, le 14/12/2026 et le 21/12/2026. Elles servent tant que l'addon
 * n'a rien appris et qu'aucun admin n'a corrigé l'objet (la base l'emporte sur cette table). Un objet présent ici
 * compte comme obtenable même si personne ne l'a encore vu en jeu.
 *
 * Mise à jour : Claude repasse de temps en temps sur les bases web (Wowhead Forever, metaforge…) pour compléter
 * cette table (décision de Flo, 24/11). Ne mettre ici que ce qu'une page publique affirme, avec sa référence.
 * Butin des nouveaux raids de Forever (Barrow Deeps, Hyjal Summit, nouvel Onyxia) et pièces du Tier 1 : `raid-loot.ts`.
 */
import type { BisSource } from "./bis";

const WOWTBC = "https://wowtbc.gg/warcraftforever/bis-list/feral-dps-druid/";
const WOWGG = "https://wow.gg/guides/wow-forever-feral-druid";
const TIMESAVER = "https://timesaver.gg/tools/wow-forever/leveling-gear/druid/feral";
// Relevé du 30/11/2026
const CQ_FERAL = "https://conquestcapped.com/guides/wow-forever/wow-forever-feral-druid-bis/";
const CQ_TANK = "https://conquestcapped.com/guides/wow-forever/wow-forever-feral-tank-druid-bis/";
const CQ_DARKSPEAR = "https://conquestcapped.com/guides/wow-forever/wow-forever-darkspear-islands-reputation/";
const METHOD = "https://www.method.gg/wow-forever/class-guides/feral-dps-druid/bis-gear-and-stats";
const MYTHIC = "https://mythicsim.com/wow-forever/bis/feral-druid";
const MYTHIC_BEAR = "https://mythicsim.com/wow-forever/bis/feral-bear-druid";
const TIMESAVER_BIS = "https://timesaver.gg/tools/wow-forever/bis/druid/feral";
const METABOT_OUTLAW = "https://metabot.gg/en/wow-forever/items/outlaws-collar";
const WIKI_LW = "https://warcraft.wiki.gg/wiki/Forever_leatherworking_patterns";
const MMONSTER_PVP = "https://mmonster.co/wow-forever/guides/pvp/gear";
// Relevé du 07/12/2026
const CQ_WATCHERS = "https://conquestcapped.com/guides/wow-forever/the-watchers-reputation/";
const METHOD_ONY = "https://www.method.gg/wow-forever/onyxias-lair-attunement-in-wow-forever-how-to-get-the-drakefire-amulet";
// Relevé du 14/12/2026
const WH_FERAL = "https://www.wowhead.com/forever/guide/classes/druid/feral/bis-gear-dps";
const WH_TANK = "https://www.wowhead.com/forever/guide/classes/druid/feral/bis-gear-tank";
const WH_LVL30_TANK = "https://www.wowhead.com/forever/guide/classes/druid/feral/level-30-tank-overview";

const drop = (where: string, npc: string, ref: string): BisSource => ({ kind: "drop", where, npc, ref });
const craft = (profession: string, skill: number | undefined, ref: string): BisSource => ({ kind: "craft", profession, ...(skill ? { skill } : {}), ref });
const pix = (cost: number): BisSource => ({ kind: "vendor", where: "Booty Bay", npc: "Pix Xizzix", cost: `${cost} Tarnished Undermine Real`, ref: WOWTBC });
const av: BisSource = { kind: "reputation", faction: "Stormpike Guard / Frostwolf Clan", standing: "exalted", ref: WOWTBC };
const quest = (where: string | undefined, name: string, ref: string): BisSource => ({ kind: "quest", ...(where ? { where } : {}), npc: name, ref });
const rep = (faction: string, standing: BisSource["standing"], ref: string): BisSource => ({ kind: "reputation", faction, ...(standing ? { standing } : {}), ref });
const zone = (where: string, ref: string): BisSource => ({ kind: "drop", where, ref });
const world = (ref: string, npc?: string): BisSource => ({ kind: "world", ...(npc ? { npc } : {}), ref });
const watchers = (standing: BisSource["standing"]): BisSource => ({ kind: "reputation", where: "Winterspring", npc: "Nelanna Keeneye", faction: "The Watchers", standing, ref: CQ_WATCHERS });
const rank14 = (where: string, npc: string): BisSource => ({ kind: "pvp", where, npc, cost: "22500 Honor + 20 Alterac Valley Mark", ref: MMONSTER_PVP });

export const BIS_SOURCE_SEED: Record<number, BisSource> = {
  // wowtbc.gg (pré-raid Feral DPS)
  16708: drop("Stratholme", "Cannon Master Willey", WOWTBC), // Shadowcraft Spaulders
  13340: drop("Stratholme", "Baron Rivendare", WOWTBC), // Cape of the Black Baron
  252484: craft("Leatherworking", undefined, WOWTBC), // Timbermaw Tunic
  16710: { kind: "world", ref: WOWTBC }, // Shadowcraft Bracers
  272396: pix(100), // Shifter's Belt
  16711: drop("Scholomance", "Rattlegore", WOWTBC), // Shadowcraft Boots
  19325: av, // Don Julio's Band
  272408: pix(75), // Cutthroat's Signet
  280065: drop("Blackmaw Hold", "Blackmaw Behemoth", WOWTBC), // Behemoth Bones
  19323: av, // The Unstoppable Force
  272427: pix(50), // Howling Idol
  // wow.gg (compétence de métier précisée)
  19049: craft("Leatherworking", 300, WOWGG), // Timbermaw Brawlers
  15065: craft("Leatherworking", 285, WOWGG), // Warbear Woolies
  22241: drop("Blackrock Depths", "Warder Stilgiss", WOWGG), // Dark Warder's Pauldrons
  19044: craft("Leatherworking", 290, WOWGG), // Might of the Timbermaw
  19052: craft("Leatherworking", 290, WOWGG), // Dawn Treaders
  250613: craft("Blacksmithing", 270, WOWGG), // Thorium Greatmace
  220606: craft("Enchanting", 320, WOWGG), // Idol of the Dream
  // timesaver.gg
  13404: drop("Stratholme", "The Unforgiven", TIMESAVER), // Mask of the Unforgiven
  12927: drop("Blackrock Spire", "Pyroguard Emberseer", TIMESAVER), // Truestrike Shoulders
  252483: craft("Leatherworking", undefined, TIMESAVER), // Dawn Armor
  15063: craft("Leatherworking", undefined, TIMESAVER), // Devilsaur Gauntlets
  15062: craft("Leatherworking", undefined, TIMESAVER), // Devilsaur Leggings
  19167: craft("Blacksmithing", undefined, TIMESAVER), // Blackfury
  13213: drop("Blackrock Spire", "Mother Smolderweb", TIMESAVER), // Smolderweb's Eye
  12966: drop("Blackrock Spire", "The Beast", TIMESAVER), // Blackmist Armguards
  273887: craft("Leatherworking", undefined, TIMESAVER), // Grovekeeper Stompers
  13392: drop("Stratholme", "Postmaster Malown", TIMESAVER), // The Postmaster's Seal
  // 30/11/2026 — conquestcapped.com (Feral DPS, Feral tank, Darkspear Islands)
  272105: rep("Darkspear Raiders", "exalted", CQ_FERAL), // Darkspear Pauldrons
  271955: rep("Theramore Expeditionary Force", "exalted", CQ_FERAL), // Theramore Pauldrons
  272099: rep("Darkspear Raiders", "exalted", CQ_FERAL), // Raider Gloves
  271948: rep("Theramore Expeditionary Force", "exalted", CQ_FERAL), // Theramore Gloves
  272064: rep("Darkspear Raiders", "honored", CQ_DARKSPEAR), // Insurgent's Band
  271908: rep("Theramore Expeditionary Force", "honored", CQ_DARKSPEAR), // Theramore Signet
  272063: rep("Darkspear Raiders", "honored", CQ_DARKSPEAR), // Darkspear Raider's Cloak
  271907: rep("Theramore Expeditionary Force", "honored", CQ_DARKSPEAR), // Expeditionary's Cape
  272072: rep("Darkspear Raiders", "honored", CQ_DARKSPEAR), // Darkspear Warding Pendant
  271917: rep("Theramore Expeditionary Force", "honored", CQ_DARKSPEAR), // Seal of the Expedition
  275736: quest("Mount Hyjal", "Work Well Done", CQ_TANK), // Horn of Ve'han
  15855: quest("Eastern Plaguelands", "Hidden Treasures", CQ_TANK), // Ring of Protection
  17774: quest("Maraudon", "The Pariah's Instructions", CQ_TANK), // Mark of the Chosen
  279251: craft("Enchanting", 300, CQ_TANK), // Idol of the Ursine Twins
  273898: craft("Leatherworking", undefined, CQ_TANK), // Grovekeeper Spaulders
  273897: craft("Leatherworking", undefined, CQ_TANK), // Grovekeeper Gauntlets
  273896: craft("Leatherworking", undefined, CQ_TANK), // Grovekeeper Leggings
  273899: craft("Leatherworking", undefined, CQ_TANK), // Grovekeeper Treads
  227803: craft("Leatherworking", 290, CQ_TANK), // Dire Warbear Harness
  227804: craft("Leatherworking", 290, CQ_TANK), // Dire Warbear Woolies
  287040: world(CQ_TANK, "Eastgrotto Gorillas"), // Dinosaur Hide Belt
  // 30/11/2026 — method.gg (numéros Wowhead Forever)
  19514: rep("Silverwing Sentinels", "honored", METHOD), // Protector's Band
  21278: craft("Leatherworking", undefined, METHOD), // Stormshroud Gloves
  // 30/11/2026 — warcraft.wiki.gg (compétence ; numéros : method.gg, mythicsim.com)
  15056: craft("Leatherworking", 260, WIKI_LW), // Stormshroud Armor
  15057: craft("Leatherworking", 250, WIKI_LW), // Stormshroud Pants
  15064: craft("Leatherworking", 250, WIKI_LW), // Warbear Harness
  252474: craft("Leatherworking", 250, WIKI_LW), // Skulker's Leather Waistguard
  252473: craft("Leatherworking", 250, WIKI_LW), // Prowler's Leather Waistguard
  252469: craft("Leatherworking", 235, WIKI_LW), // Skulker's Leather Boots
  252468: craft("Leatherworking", 235, WIKI_LW), // Prowler's Leather Boots
  252539: craft("Leatherworking", 225, WIKI_LW), // Prowler's Leather Bracers
  // 30/11/2026 — metabot.gg (numéro : Wowhead Forever item=279253)
  279253: craft("Leatherworking", 300, METABOT_OUTLAW), // Outlaw's Collar
  // 30/11/2026 — timesaver.gg (numéros : mythicsim.com)
  22150: quest("Dire Maul", "Falrin's Vendetta", TIMESAVER_BIS), // Beads of Ogre Might
  274599: drop("The Drowned City", "Zul'Alai", TIMESAVER_BIS), // Oathbound Bracers
  17713: drop("Maraudon", "Princess Theradras", TIMESAVER_BIS), // Blackstone Ring
  // 30/11/2026 — mythicsim.com (Feral, Ours)
  19491: quest("Darkmoon Faire", "1200 Tickets - Amulet of the Darkmoon", MYTHIC), // Amulet of the Darkmoon
  19289: quest(undefined, "Darkmoon Elementals Deck", MYTHIC), // Darkmoon Card: Maelstrom
  21319: quest(undefined, "Winterfall Activity", MYTHIC), // Gloves of the Pathfinder
  260196: quest(undefined, "Vek'zol", MYTHIC), // Belt of Shadows
  277202: quest(undefined, "Greater Friend of the Library", MYTHIC_BEAR), // Artifact Seeker's Pendant
  12082: quest("Blackrock Depths", "A Taste of Flame", MYTHIC_BEAR), // Wyrmhide Spaulders
  19587: rep("Silverwing Sentinels / Warsong Outriders", undefined, MYTHIC), // Forest Stalker's Bracers
  19510: rep("Warsong Outriders", undefined, MYTHIC), // Legionnaire's Band
  22749: rep("Silverwing Sentinels", undefined, MYTHIC), // Sentinel's Leather Pants
  22740: rep("Warsong Outriders", undefined, MYTHIC), // Outrider's Leather Pants
  20059: rep("League of Arathor", undefined, MYTHIC), // Highlander's Leather Shoulders
  20194: rep("The Defilers", undefined, MYTHIC), // Defiler's Leather Shoulders
  20073: rep("League of Arathor", undefined, MYTHIC), // Cloak of the Honor Guard
  20068: rep("The Defilers", undefined, MYTHIC), // Deathguard's Cloak
  20060: rep("League of Arathor", undefined, MYTHIC_BEAR), // Highlander's Lizardhide Shoulders
  20175: rep("The Defilers", undefined, MYTHIC_BEAR), // Defiler's Lizardhide Shoulders
  20045: rep("League of Arathor", undefined, MYTHIC_BEAR), // Highlander's Leather Girdle
  20190: rep("The Defilers", undefined, MYTHIC_BEAR), // Defiler's Leather Girdle
  19058: craft("Leatherworking", undefined, MYTHIC_BEAR), // Golden Mantle of the Dawn
  252482: craft("Leatherworking", undefined, MYTHIC), // Blue Suede Hat
  252485: craft("Leatherworking", undefined, MYTHIC), // Warbear Helm
  250619: craft("Blacksmithing", undefined, MYTHIC), // Legionite Glaive
  12796: craft("Blacksmithing", undefined, MYTHIC_BEAR), // Hammer of the Titans
  249441: craft("Enchanting", undefined, MYTHIC), // Talons of Wrath
  249396: craft("Enchanting", undefined, MYTHIC_BEAR), // Mystic Mushroom
  287046: zone("Shaper's Terrace", MYTHIC), // Pylon Poker
  280078: zone("Blackmaw Hold", MYTHIC), // Apprentice's Protective Treads
  287019: zone("Alcaz Prison", MYTHIC_BEAR), // Defias Enforcer's Mask
  287020: zone("Alcaz Prison", MYTHIC), // Defias Enforcer's Chest
  276740: zone("Alcaz Prison", MYTHIC_BEAR), // Sentimental Locket
  13089: zone("Alcaz Prison", MYTHIC), // Skibi's Pendant
  284282: world(MYTHIC), // Queen Guard's Royal Seal
  2246: world(MYTHIC), // Myrmidon's Signet
  13120: world(MYTHIC), // Deepfury Bracers
  // 30/11/2026 — mmonster.co (armes de rang 14, Premier)
  272601: rank14("Orgrimmar", "Sergeant Thunderhorn"), // Premier High Warlord's Pulverizer
  272603: rank14("Orgrimmar", "Sergeant Thunderhorn"), // Premier High Warlord's War Staff
  272682: rank14("Orgrimmar", "Sergeant Thunderhorn"), // Premier High Warlord's Destroyer
  272850: rank14("Stormwind", "Captain O'Neal"), // Premier Grand Marshal's Stave
  272848: rank14("Stormwind", "Captain O'Neal"), // Premier Grand Marshal's Battle Hammer
  272858: rank14("Stormwind", "Captain O'Neal"), // Premier Grand Marshal's Demolisher
  // 07/12/2026 — conquestcapped.com (The Watchers, numéros Wowhead Forever ; PNJ : gamingcy.com)
  275968: watchers("friendly"), // Initiate's Signet of Ferocity
  275972: watchers("honored"), // Tracker's Signet of Ferocity
  275976: watchers("revered"), // Watcher's Signet of Ferocity
  275981: watchers("exalted"), // Warden's Signet of Ferocity
  275971: watchers("friendly"), // Initiate's Signet of Vigilance
  275975: watchers("honored"), // Tracker's Signet of Vigilance
  275980: watchers("revered"), // Watcher's Signet of Vigilance
  275984: watchers("exalted"), // Warden's Signet of Vigilance
  275969: watchers("friendly"), // Initiate's Signet of Brilliance
  275973: watchers("honored"), // Tracker's Signet of Brilliance
  275977: watchers("revered"), // Watcher's Signet of Brilliance
  275982: watchers("exalted"), // Warden's Signet of Brilliance
  275970: watchers("friendly"), // Initiate's Signet of Resolve
  275974: watchers("honored"), // Tracker's Signet of Resolve
  275979: watchers("revered"), // Watcher's Signet of Resolve
  275983: watchers("exalted"), // Warden's Signet of Resolve
  // 07/12/2026 — method.gg (harmonisation d'Onyxia ; numéro : Wowhead Forever item=16309)
  16309: quest("Upper Blackrock Spire", "Blood of the Black Dragon Champion (Horde) / Drakefire Amulet (Alliance)", METHOD_ONY), // Drakefire Amulet
  // 14/12/2026 — Wowhead Forever, BiS Feral DPS (11/12 ; numéros des liens de la page)
  260211: quest("Azshara", "Deadliest Catch", WH_FERAL), // Panic Hands
  18506: craft("Leatherworking", undefined, WH_FERAL), // Mongoose Boots
  12470: drop("Zul'Farrak", "Zerillis", WH_FERAL), // Sandstalker Ankleguards
  260205: quest("Azshara", "Your Final Reward", WH_FERAL), // Highborne Research Tablet
  249470: craft("Enchanting", undefined, WH_FERAL), // Molten Heart of the Mountain
  19106: { kind: "quest", where: "Alterac Valley", ref: WH_FERAL }, // Ice Barbed Spear
  // 14/12/2026 — Wowhead Forever, BiS Feral tank (11/12 ; numéros des liens de la page)
  9449: drop("Gnomeregan", "Crowd Pummeler 9-60", WH_LVL30_TANK), // Manual Crowd Pummeler
  252549: craft("Leatherworking", undefined, WH_TANK), // Warden's Leather Gauntlets
  252475: craft("Leatherworking", undefined, WH_TANK), // Warden's Leather Waistguard
  252470: craft("Leatherworking", undefined, WH_TANK), // Warden's Leather Boots
  22741: rep("Warsong Outriders", "exalted", WH_TANK), // Outrider's Lizardhide Pants
  22750: rep("Silverwing Sentinels", "exalted", WH_TANK), // Sentinel's Lizardhide Pants
  12544: quest(undefined, "The Princess Saved?", WH_TANK), // Thrall's Resolve
  20072: rep("The Defilers", undefined, WH_TANK), // Defiler's Talisman
  20071: rep("League of Arathor", undefined, WH_TANK), // Talisman of Arathor
  10418: quest(undefined, "Did You Lose This?", WH_TANK), // Glimmering Mithril Insignia
  14557: world(WH_TANK), // The Lion Horn of Stormwind
  270275: quest(undefined, "Saving Sharpbeak", WH_TANK), // Cleansed Vilebranch Medallion
  19120: quest(undefined, "Job Opening: Guard Captain of Revantusk Village", WH_TANK), // Rune of the Guard Captain
  // 21/12/2026 — Wowhead Forever, BiS Feral DPS (mis à jour le 18/12 ; numéros des liens de la page)
  11874: quest(undefined, "Ancient Spirit", WH_FERAL), // Clouddrift Mantle
  22274: quest(undefined, "A Better Ingredient", WH_FERAL), // Grizzled Pelt
  // 21/12/2026 — Wowhead Forever, BiS Feral tank (mis à jour le 19/12 ; numéros des liens de la page ; zone de la quête : timesaver.gg)
  12757: quest("Winterspring", "Breastplate of Bloodthirst", WH_TANK), // Breastplate of Bloodthirst
  272518: { kind: "pvp", ref: WH_TANK }, // Premier Legionnaire's Dragonhide Bracers (rang JcJ 8, Horde)
  272754: { kind: "pvp", ref: WH_TANK }, // Premier Knight-Captain's Beasthide Bracers (rang JcJ 8, Alliance)
};
