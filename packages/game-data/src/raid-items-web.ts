import type { ItemDetails } from "./items";

/**
 * Stats lues sur un site externe, en secours, pour un objet des nouveaux raids qu'aucune base n'a encore (ni les
 * fichiers du jeu, ni les caches envoyés au site). Choix de Flo (10/12/2026, « Stats prises sur le site externe », et
 * 11/12 : « Maintenant ») : le module BiS les montre marqués « à confirmer ». La base du jeu l'emporte toujours : un
 * objet présent dans `game_items` n'est jamais pris ici. Rien sans numéro ni référence.
 *
 * Vide au 11/12/2026 : le cache du jeu de Flo a apporté tous les objets relevés ; 19 objets le 14/12/2026 (nouveaux sur les
 * tables publiques). La tâche du lundi y ajoute un objet relevé qu'aucune base n'a, et l'en retire dès que l'export du
 * serveur le montre dans la base.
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
];
