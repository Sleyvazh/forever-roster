import type { ItemDetails } from "./items";

/**
 * Stats lues sur un site externe, en secours, pour un objet des nouveaux raids qu'aucune base n'a encore (ni les
 * fichiers du jeu, ni les caches envoyés au site). Choix de Flo (10/12/2026, « Stats prises sur le site externe », et
 * 11/12 : « Maintenant ») : le module BiS les montre marqués « à confirmer ». La base du jeu l'emporte toujours : un
 * objet présent dans `game_items` n'est jamais pris ici. Rien sans numéro ni référence.
 *
 * Vide au 11/12/2026 : le cache du jeu de Flo a apporté tous les objets relevés ; 19 objets le 14/12/2026 (nouveaux sur les
 * tables publiques) ; 55 de plus le 21/12/2026 (boss derrière la porte de Barrow Deeps, Umbrinoth, fin de Hyjal). La
 * tâche du lundi y ajoute un objet relevé qu'aucune base n'a, et l'en retire dès que l'export du serveur le montre dans
 * la base.
 */
export interface RaidItemWeb {
  id: number; name: string; quality: number; itemLevel: number; reqLevel: number; kind?: string;
  classId: number; subclassId: number; inventoryType: number; details: ItemDetails;
  /** Site lu (« CoachCarry ») et page. */
  site: string; ref: string;
}

export const RAID_ITEMS_WEB: RaidItemWeb[] = [
  // Relevé du 14/12/2026 : objets relevés avec leur numéro, absents de l'export du serveur (10/12) et du cache de Flo
  // (10/12). Stats lues sur la page de CoachCarry (effets « Équipé » réécrits au format de l'infobulle du jeu ; qualité
  // épique d'après la liste du serveur d'Umbral Market). Stillwind's Bindings (278502, page sans stats) et Dream's Divide
  // (279513, qualité non donnée) n'y sont pas.
  { id: 18204, name: "Eskhandar's Pelt", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 16,
    details: { armor: 50, stats: [[7, 15]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.0%." }, { trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot" }, // Eskhandar's Pelt
  { id: 279495, name: "Leggings of Overwhelming Power", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 7,
    details: { armor: 100, stats: [[7, 15], [5, 18]], effects: [{ trigger: 1, text: "Increases damage done by Shadow spells and effects by up to 54." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot" }, // Leggings of Overwhelming Power
  { id: 18202, name: "Eskhandar's Left Claw", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Weapon · Fist Weapon", classId: 2, subclassId: 13, inventoryType: 22,
    details: { dmg: { min: 49, max: 92, speed: 1.5, dps: 47.0 }, stats: [[4, 7], [3, 8]], effects: [{ trigger: 2, text: "Slows enemy's movement by 60% and causes them to bleed for 105 damage over 5 sec." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Eskhandar's Left Claw
  { id: 278497, name: "Cord of Ancient Burden", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 6,
    details: { armor: 125, stats: [[4, 7], [3, 15], [7, 26]], effects: [{ trigger: 1, text: "Increased Defense +12." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Cord of Ancient Burden
  { id: 278268, name: "Girdle of Living Granite", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 6,
    details: { armor: 415, stats: [[5, 15]], effects: [{ trigger: 1, text: "Increases attack speed and casting speed by 2.0%." }, { trigger: 1, text: "Increases healing done by up to 37 and damage done by up to 12 for all magical spells and effects." }, { trigger: 1, text: "Increases healing done by up to 18 and damage done by up to 6 for all magical spells and effects while in Mountainous areas." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Girdle of Living Granite
  { id: 278498, name: "Astraea's Promise", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { stats: [[7, 10], [6, 19]], effects: [{ trigger: 1, text: "Increases healing done by up to 40 and damage done by up to 13 for all magical spells and effects." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Astraea's Promise
  { id: 278273, name: "Roostkeeper's Visage", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 1,
    details: { armor: 160, stats: [[4, 21], [7, 31]], effects: [{ trigger: 1, text: "+10 Nature Resistance." }, { trigger: 1, text: "Increased Defense +10." }, { trigger: 1, text: "Reduces chance to be Dodged or Parried by 0.9%." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Roostkeeper's Visage
  { id: 18203, name: "Eskhandar's Right Claw", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Weapon · Fist Weapon", classId: 2, subclassId: 13, inventoryType: 21,
    details: { dmg: { min: 49, max: 92, speed: 1.5, dps: 47.0 }, effects: [{ trigger: 2, text: "Increases your attack speed by 10% for 6 sec." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Eskhandar's Right Claw
  { id: 278318, name: "Headdress of Enduring Faith", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 1,
    details: { armor: 81, stats: [[7, 22], [5, 15], [6, 29]], effects: [{ trigger: 1, text: "Increases healing done by up to 31 and damage done by up to 10 for all magical spells and effects." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Headdress of Enduring Faith
  { id: 278501, name: "Blackthorne Boots", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 8,
    details: { armor: 79, stats: [[7, 12], [5, 12], [6, 11]], effects: [{ trigger: 1, text: "Increases healing done by up to 37 and damage done by up to 12 for all magical spells and effects." }, { trigger: 1, text: "Improves your chance to get a critical strike or critical heal by 6.0% against targets below 25% health." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Blackthorne Boots
  { id: 278411, name: "Legplates of Predatory Instinct", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 7,
    details: { armor: 646, stats: [[4, 23], [7, 21], [5, 15]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.4%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 13." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Legplates of Predatory Instinct
  { id: 280213, name: "Darkened Apotheosis Signet", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { stats: [[7, 9], [5, 8]], effects: [{ trigger: 1, text: "Increases healing done by up to 37 and damage done by up to 12 for all magical spells and effects." }, { trigger: 1, text: "Reduces the hit chance of Fear effects against you by 5%." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Darkened Apotheosis Signet
  { id: 278488, name: "Thaloruun, Crown of the Wild King", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 1,
    details: { armor: 180, stats: [[4, 28], [3, 15], [7, 20]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.5%." }, { trigger: 1, text: "Reduces chance to be Dodged or Parried by 1.0%." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" }, // Thaloruun, Crown of the Wild King
  { id: 228162, name: "Deceit", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Weapon · Dagger", classId: 2, subclassId: 15, inventoryType: 21,
    details: { dmg: { min: 53, max: 98, speed: 1.6, dps: 47.2 }, stats: [[7, 7]], effects: [{ trigger: 1, text: "Increases your chance to Dodge an attack by 1.0%." }, { trigger: 0, text: "Deceive enemies with a look-alike, causing nearby creatures to attack it for 15 sec." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot" }, // Deceit
  { id: 228165, name: "Dragonslayer's Javelin", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Weapon · Thrown", classId: 2, subclassId: 16, inventoryType: 25,
    details: { dmg: { min: 77, max: 144, speed: 2.6, dps: 42.5 }, stats: [[7, 8]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 0.5%." }, { trigger: 1, text: "+12 Attack Power." }, { trigger: 1, text: "+12 Attack Power against Dragonkin." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot" }, // Dragonslayer's Javelin
  { id: 18205, name: "Eskhandar's Collar", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 2,
    details: { stats: [[7, 14]], effects: [{ trigger: 1, text: "Increases your chance to Dodge an attack by 1.0%." }, { trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot" }, // Eskhandar's Collar
  { id: 17078, name: "Sapphiron Drape", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 16,
    details: { armor: 50, stats: [[7, 9], [5, 11]], effects: [{ trigger: 1, text: "+6 Arcane Resistance." }, { trigger: 1, text: "+6 Frost Resistance." }, { trigger: 1, text: "Improves your chance to get a critical strike by 0.5%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 16." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot" }, // Sapphiron Drape
  { id: 18813, name: "Ring of Binding", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { armor: 50, effects: [{ trigger: 1, text: "+8 All Resistances." }, { trigger: 1, text: "Increased Defense +4." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot" }, // Ring of Binding
  { id: 17067, name: "Ancient Cornerstone Grimoire", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 23,
    details: { stats: [[7, 8], [5, 14], [6, 7]], effects: [{ trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 20." }, { trigger: 0, text: "Summons a Skeleton that will protect you for 1 min." }] },
    site: "CoachCarry", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot" }, // Ancient Cornerstone Grimoire
  // Relevé du 21/12/2026 : objets relevés avec leur numéro (Method, guide BiS tank de Wowhead), absents de l'export du serveur
  // (10/12) et du cache de Flo (10/12). Stats lues sur la page Wowhead Forever de chaque objet (qualité épique : description
  // de la page). Gift of Cenarius (279519, jouet) n'y est pas ; Warden's Resolve : valeur de blocage (30) non reprise.
  { id: 279498, name: "Locket of Forbidden Love", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 2,
    details: { stats: [[3, 10], [7, 10]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.5%." }, { trigger: 1, text: "Reduces chance to be Dodged or Parried by 1.0%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=279498" }, // Locket of Forbidden Love
  { id: 278968, name: "Mantle of Desire", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 3,
    details: { armor: 594, stats: [[4, 29], [5, 12]], effects: [{ trigger: 1, text: "Increases your attack speed and casting speed by 1.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 14." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278968" }, // Mantle of Desire
  { id: 278964, name: "Darlissa's Embrace", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 5,
    details: { armor: 107, stats: [[7, 19]], effects: [{ trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 30." }, { trigger: 1, text: "Your spells pierce 6 Magical Resistance." }, { trigger: 1, text: "Increases damage done to Demons by magical spells and effects by up to 35." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278964" }, // Darlissa's Embrace
  { id: 278965, name: "Lover's Guile", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 6,
    details: { armor: 118, stats: [[4, 12], [3, 21], [7, 16]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.2%." }, { trigger: 1, text: "Reduces the hit chance of Charm effects against you by 5%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278965" }, // Lover's Guile
  { id: 278916, name: "Waistguard of Hidden Splendor", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 6,
    details: { armor: 445, stats: [[7, 7], [5, 9]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 2.0%." }, { trigger: 1, text: "Increases healing done by up to 29 and damage done by up to 10 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278916" }, // Waistguard of Hidden Splendor
  { id: 278967, name: "Kilt of Eternal Devotion", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Mail", classId: 4, subclassId: 3, inventoryType: 7,
    details: { armor: 390, stats: [[7, 16], [5, 27], [6, 12]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases healing done by up to 44 and damage done by up to 15 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278967" }, // Kilt of Eternal Devotion
  { id: 278556, name: "Sayaadstep Sandals", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 8,
    details: { armor: 74, stats: [[7, 12], [5, 25], [6, 11]], effects: [{ trigger: 1, text: "Increases healing done by up to 37 and damage done by up to 13 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278556" }, // Sayaadstep Sandals
  { id: 278966, name: "Footpads of Secret Trysts", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 8,
    details: { armor: 144, stats: [[7, 11], [5, 10], [6, 20]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 19." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278966" }, // Footpads of Secret Trysts
  { id: 278670, name: "Edge of Obsession", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Dagger", classId: 2, subclassId: 15, inventoryType: 13,
    details: { dmg: { min: 65, max: 121, speed: 1.8, dps: 51.67 }, stats: [[3, 14], [7, 6]], effects: [{ trigger: 1, text: "+33 Attack Power against Demons." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278670" }, // Edge of Obsession
  { id: 278969, name: "Idol of Primal Attraction", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Idol", classId: 4, subclassId: 8, inventoryType: 28,
    details: { effects: [{ trigger: 1, text: "Shred damage extends the duration of your Rake on the target by 1 sec. Against Demons, this duration is extended by an additional 2 sec." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278969" }, // Idol of Primal Attraction
  { id: 278940, name: "Circlet of Preserved Moments", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 1,
    details: { armor: 87, stats: [[5, 26]], effects: [{ trigger: 1, text: "Increases healing done by up to 86 and damage done by up to 29 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278940" }, // Circlet of Preserved Moments
  { id: 278943, name: "Bracers of Elsewhere", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Mail", classId: 4, subclassId: 3, inventoryType: 9,
    details: { armor: 195, stats: [[7, 11], [5, 8]], effects: [{ trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 15." }, { trigger: 1, text: "Your spells pierce 5 Magical Resistance." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278943" }, // Bracers of Elsewhere
  { id: 278971, name: "Gloves of Distant Self", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 10,
    details: { armor: 67, stats: [[5, 16]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.5%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 25." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278971" }, // Gloves of Distant Self
  { id: 278941, name: "Songwood Grasps", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 10,
    details: { armor: 131, stats: [[7, 12], [5, 12]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.9%." }, { trigger: 1, text: "Increases your attack speed and casting speed by 1.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 19." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278941" }, // Songwood Grasps
  { id: 278937, name: "Flickerstep Treads", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Mail", classId: 4, subclassId: 3, inventoryType: 8,
    details: { armor: 307, stats: [[4, 22], [7, 14], [5, 18]], effects: [{ trigger: 1, text: "+33 Attack Power against Elementals." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278937" }, // Flickerstep Treads
  { id: 279499, name: "Paradox Band", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { unique: true, stats: [[7, 10]], effects: [{ trigger: 1, text: "Increases damage done by Arcane spells and effects by up to 37." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=279499" }, // Paradox Band
  { id: 278945, name: "The Uncertain Circle", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { unique: true, stats: [[3, 20], [7, 12]], effects: [{ trigger: 1, text: "Reduces chance to be Dodged or Parried by 0.9%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278945" }, // The Uncertain Circle
  { id: 278975, name: "Inverted Stopwatch", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 12,
    details: { unique: true, effects: [{ trigger: 1, text: "Increases your attack speed and casting speed by 1.5%." }, { trigger: 0, text: "Increases movement speed while walking backwards by 200% for 12 sec. (5 Min Cooldown)" }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278975" }, // Inverted Stopwatch
  { id: 278665, name: "Riftbite", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Axe", classId: 2, subclassId: 0, inventoryType: 13,
    details: { dmg: { min: 65, max: 121, speed: 1.8, dps: 51.67 }, effects: [{ trigger: 2, text: "Deal 58 to 82 Arcane damage to the target. Deals 3 times as much damage if the target is casting." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278665" }, // Riftbite
  { id: 278671, name: "Parallax", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Staff", classId: 2, subclassId: 10, inventoryType: 17,
    details: { dmg: { min: 127, max: 192, speed: 3.2, dps: 49.84 }, stats: [[7, 27], [5, 25]], effects: [{ trigger: 1, text: "Increases your attack speed and casting speed by 2.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 98." }, { trigger: 1, text: "Restores +4 mana per 5 sec." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278671" }, // Parallax
  { id: 278980, name: "Hunter's Trophy", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 2,
    details: { stats: [[3, 12], [7, 11]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.6%." }, { trigger: 1, text: "+33 Attack Power against Humanoids." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278980" }, // Hunter's Trophy
  { id: 278987, name: "Doomwarden Spaulders", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 3,
    details: { armor: 161, stats: [[4, 17], [7, 24]], effects: [{ trigger: 1, text: "Increased Defense +9." }, { trigger: 1, text: "Reduces chance to be Dodged or Parried by 1.2%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278987" }, // Doomwarden Spaulders
  { id: 278979, name: "Warden's Resolve", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 5,
    details: { armor: 814, stats: [[4, 20], [7, 29]], effects: [{ trigger: 1, text: "Increased Defense +10." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278979" }, // Warden's Resolve
  { id: 278977, name: "Nightwarden Bindings", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 9,
    details: { armor: 94, stats: [[3, 19], [7, 10]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.5%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278977" }, // Nightwarden Bindings
  { id: 278978, name: "Bracers of Unending Watch", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Mail", classId: 4, subclassId: 3, inventoryType: 9,
    details: { armor: 201, stats: [[7, 12], [5, 10]], effects: [{ trigger: 1, text: "Increases your attack speed and casting speed by 1.3%." }, { trigger: 1, text: "Increases healing done by up to 29 and damage done by up to 10 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278978" }, // Bracers of Unending Watch
  { id: 279503, name: "Talons of the Iron Raven", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 10,
    details: { armor: 139, stats: [[4, 20], [3, 10], [7, 12]], effects: [{ trigger: 1, text: "Increased Defense +7." }, { trigger: 1, text: "Reduces chance to be Dodged or Parried by 2.0%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=279503" }, // Talons of the Iron Raven
  { id: 278944, name: "Waistguard of the Inexorable", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 6,
    details: { armor: 458, stats: [[4, 19], [7, 17]], effects: [{ trigger: 1, text: "+51 Attack Power against Humanoids." }, { trigger: 1, text: "Reduces the hit chance of Root and Snare effects against you by 10%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278944" }, // Waistguard of the Inexorable
  { id: 278976, name: "Footpads of Final Judgment", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 8,
    details: { armor: 76, stats: [[7, 8], [5, 19]], effects: [{ trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 21." }, { trigger: 1, text: "Increases damage done to Humanoids by magical spells and effects by up to 30." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278976" }, // Footpads of Final Judgment
  { id: 278981, name: "Signet of Darkhallow", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { unique: true, stats: [[7, 9], [5, 9]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.2%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 16." }, { trigger: 1, text: "Your spells pierce 3 Magical Resistance." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278981" }, // Signet of Darkhallow
  { id: 276786, name: "Quel'Shalla, the Perfect Darkness", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Sword", classId: 2, subclassId: 7, inventoryType: 13,
    details: { dmg: { min: 90, max: 168, speed: 2.5, dps: 51.6 }, stats: [[7, -11]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "+20 Attack Power." }, { trigger: 2, text: "Increases Attack Power by 60 for 10 sec. This effect is doubled against Demons." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=276786" }, // Quel'Shalla, the Perfect Darkness
  { id: 269027, name: "Sonya's Darkened Glaive", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Sword", classId: 2, subclassId: 7, inventoryType: 13,
    details: { dmg: { min: 90, max: 168, speed: 2.5, dps: 51.6 }, stats: [[7, -11]] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=269027" }, // Sonya's Darkened Glaive
  { id: 278957, name: "Buriza-Do Kyanon", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Crossbow", classId: 2, subclassId: 18, inventoryType: 26,
    details: { dmg: { min: 99, max: 150, speed: 3.1, dps: 40.16 }, stats: [[3, 8]], effects: [{ trigger: 2, text: "Deal 48 to 60 Frost damage and slow movement speed by 40% for 5 sec. Strikes up to 2 additional nearby enemies, may strike the original target multiple times." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278957" }, // Buriza-Do Kyanon
  { id: 278991, name: "Ancient Verdict", quality: 4, itemLevel: 62, reqLevel: 60, kind: "Weapon · Mace", classId: 2, subclassId: 5, inventoryType: 17,
    details: { dmg: { min: 159, max: 239, speed: 3.4, dps: 58.53 }, stats: [[4, 20], [7, 30]], effects: [{ trigger: 1, text: "+15 Nature Resistance." }, { trigger: 1, text: "Increased Defense +7." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278991" }, // Ancient Verdict
  { id: 278499, name: "Kindred Bands", quality: 4, itemLevel: 75, reqLevel: 60, kind: "Armor · Mail", classId: 4, subclassId: 3, inventoryType: 9,
    details: { armor: 208, stats: [[3, 19], [7, 12], [5, 11]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.0%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278499" }, // Kindred Bands
  { id: 266151, name: "Twisted Bough of the World Tree", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Weapon · Staff", classId: 2, subclassId: 10, inventoryType: 17,
    details: { dmg: { min: 109, max: 165, speed: 3.0, dps: 45.67 }, stats: [[7, 10], [5, 38], [6, 15]], effects: [{ trigger: 1, text: "Increases healing done by up to 176 and damage done by up to 58 for all magical spells and effects." }, { trigger: 0, text: "Commune with slumbering druids within the Stormrage Barrow Dens. (5 Sec Cooldown)" }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=266151" }, // Twisted Bough of the World Tree
  { id: 266152, name: "Bough of the World Tree", quality: 4, itemLevel: 65, reqLevel: 60, kind: "Weapon · Staff", classId: 2, subclassId: 10, inventoryType: 17,
    details: { dmg: { min: 109, max: 165, speed: 3.0, dps: 45.67 }, stats: [[7, 10], [5, 38], [6, 15]], effects: [{ trigger: 1, text: "Increases healing done by up to 176 and damage done by up to 58 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=266152" }, // Bough of the World Tree
  { id: 278457, name: "Starsong Circlet", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 1,
    details: { armor: 171, stats: [[7, 21], [5, 13]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.8%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 29." }, { trigger: 1, text: "Your spells pierce 5 Magical Resistance." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278457" }, // Starsong Circlet
  { id: 278446, name: "Cloak of the Verdant Conclave", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 16,
    details: { armor: 54, stats: [[4, 10], [7, 10]], effects: [{ trigger: 1, text: "Increased Defense +7." }, { trigger: 1, text: "Reduces chance to be Dodged or Parried by 1.6%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278446" }, // Cloak of the Verdant Conclave
  { id: 278407, name: "Gloves of Flourishing Grace", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 10,
    details: { armor: 67, stats: [[7, 24], [5, 14]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases healing done by up to 31 and damage done by up to 10 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278407" }, // Gloves of Flourishing Grace
  { id: 278459, name: "Direclaw Greaves", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 8,
    details: { armor: 544, stats: [[4, 25], [5, 8]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases damage done by Holy spells and effects by up to 23." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278459" }, // Direclaw Greaves
  { id: 278454, name: "Astralthorn Dagger", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Dagger", classId: 2, subclassId: 15, inventoryType: 21,
    details: { dmg: { min: 40, max: 76, speed: 1.7, dps: 34.12 }, stats: [[7, 6]], effects: [{ trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 98." }, { trigger: 1, text: "Your spells pierce 3 Magical Resistance." }, { trigger: 1, text: "Increases damage done to Elementals by magical spells and effects by up to 28." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278454" }, // Astralthorn Dagger
  { id: 278495, name: "King's Covenant", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 2,
    details: { stats: [[5, 6]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.1%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 27." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278495" }, // King's Covenant
  { id: 279482, name: "Mantle of Malignant Ascension", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 3,
    details: { armor: 161, stats: [[7, 12], [5, 16]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 27." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=279482" }, // Mantle of Malignant Ascension
  { id: 280205, name: "Cloak of Wild Majesty", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 16,
    details: { armor: 55, stats: [[7, 11], [5, 11], [6, 6]], effects: [{ trigger: 1, text: "Increases your attack speed and casting speed by 1.0%." }, { trigger: 1, text: "Increases healing done by up to 33 and damage done by up to 11 for all magical spells and effects." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280205" }, // Cloak of Wild Majesty
  { id: 280210, name: "Ritualforged Breastplate", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Mail", classId: 4, subclassId: 3, inventoryType: 5,
    details: { armor: 458, stats: [[4, 21], [7, 21], [5, 15]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 23." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280210" }, // Ritualforged Breastplate
  { id: 280208, name: "Bracers of the Unmade King", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Cloth", classId: 4, subclassId: 1, inventoryType: 9,
    details: { armor: 48, stats: [[7, 13], [5, 12]], effects: [{ trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 18." }, { trigger: 1, text: "Your spells pierce 3 Magical Resistance." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280208" }, // Bracers of the Unmade King
  { id: 280211, name: "Bracers of Borrowed Power", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Plate", classId: 4, subclassId: 4, inventoryType: 9,
    details: { armor: 356, stats: [[4, 16], [3, 9], [7, 12], [5, 9]], effects: [{ trigger: 1, text: "Increases damage done by Holy spells and effects by up to 13." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280211" }, // Bracers of Borrowed Power
  { id: 280209, name: "Gloves of Stolen Divinity", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Leather", classId: 4, subclassId: 2, inventoryType: 10,
    details: { armor: 134, stats: [[4, 13], [3, 22], [7, 12]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases the chance your Pick Pocket and Distract abilities are successful by 3%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280209" }, // Gloves of Stolen Divinity
  { id: 280212, name: "Band of Fallen Ambition", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 11,
    details: { unique: true, stats: [[4, 16], [3, 14]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.6%." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280212" }, // Band of Fallen Ambition
  { id: 291869, name: "Wild God's Blessing", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 12,
    details: { unique: true, effects: [{ trigger: 1, text: "+20 Nature Resistance." }, { trigger: 1, text: "Increases damage done to Beasts by magical spells and effects by up to 53." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=291869" }, // Wild God's Blessing
  { id: 280207, name: "Amalgamation Splitter", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Axe", classId: 2, subclassId: 0, inventoryType: 13,
    details: { dmg: { min: 72, max: 134, speed: 2.0, dps: 51.5 }, stats: [[3, 14], [7, 9]], effects: [{ trigger: 2, text: "Split the target in two, inflicting 70 Shadow damage over 5 sec. Deals 3 times as much damage if applied while in front of the target." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280207" }, // Amalgamation Splitter
  { id: 278478, name: "Temerabor, Greatsword of Reckoning", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Sword", classId: 2, subclassId: 8, inventoryType: 17,
    details: { dmg: { min: 187, max: 282, speed: 3.5, dps: 67.0 }, stats: [[4, 31], [3, 9], [7, 20]], effects: [{ trigger: 1, text: "+60 Attack Power against Humanoids." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278478" }, // Temerabor, Greatsword of Reckoning
  { id: 278427, name: "Worldspine Maul", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Mace", classId: 2, subclassId: 5, inventoryType: 17,
    details: { dmg: { min: 187, max: 282, speed: 3.5, dps: 67.0 }, stats: [[4, 22], [7, 32]], effects: [{ trigger: 1, text: "Improves your chance to get a critical strike by 1.0%." }, { trigger: 1, text: "Increases damage and healing done by magical spells and effects by up to 20." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278427" }, // Worldspine Maul
  { id: 278678, name: "Drazhuul, Harvester of Empires", quality: 4, itemLevel: 70, reqLevel: 60, kind: "Weapon · Polearm", classId: 2, subclassId: 6, inventoryType: 17,
    details: { dmg: { min: 204, max: 306, speed: 3.8, dps: 67.11 }, stats: [[4, 25], [7, 16]], effects: [{ trigger: 1, text: "Improves your chance to hit by 1.6%." }, { trigger: 1, text: "+75 Attack Power against Demons." }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=278678" }, // Drazhuul, Harvester of Empires
  { id: 280573, name: "Right Tusk of Umbrinoth", quality: 4, itemLevel: 72, reqLevel: 60, kind: "Armor · Miscellaneous", classId: 4, subclassId: 0, inventoryType: 12,
    details: { unique: true, effects: [{ trigger: 1, text: "Reduces chance to be Dodged or Parried by 1.1%." }, { trigger: 1, text: "Melee and ranged attacks against Demons have a chance to deal 368 to 416 Shadowflame damage. (100ms cooldown)" }] },
    site: "Wowhead", ref: "https://www.wowhead.com/forever/item=280573" }, // Right Tusk of Umbrinoth
];
