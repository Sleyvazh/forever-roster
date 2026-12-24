import { type GearSlot } from "@forever/game-data";
import { getLang } from "./i18n";

/** Disposition de la fiche du jeu : colonne gauche, colonne droite, armes en bas. */
export const LEFT: GearSlot[] = ["Head", "Neck", "Shoulder", "Back", "Chest", "Wrist"];
export const RIGHT: GearSlot[] = ["Hands", "Waist", "Legs", "Feet", "Finger 1", "Finger 2", "Trinket 1", "Trinket 2"];
export const WEAPONS: GearSlot[] = ["Main Hand", "Off Hand", "Ranged / Relic"];

const SLOT_FR: Record<GearSlot, string> = {
  Head: "Tête", Neck: "Cou", Shoulder: "Épaules", Back: "Dos", Chest: "Torse", Wrist: "Poignets",
  Hands: "Mains", Waist: "Taille", Legs: "Jambes", Feet: "Pieds", "Finger 1": "Doigt 1", "Finger 2": "Doigt 2",
  "Trinket 1": "Bijou 1", "Trinket 2": "Bijou 2", "Main Hand": "Main droite", "Off Hand": "Main gauche", "Ranged / Relic": "À distance / Relique",
};
/** Nom de l'emplacement : en français, ou le nom anglais du jeu (la clé). */
export const slotName = (s: GearSlot) => (getLang() === "en" ? s : SLOT_FR[s]);

/** Pictogramme de chaque emplacement (vide, ou objet sans icône). */
export const GLYPH: Record<GearSlot, string> = {
  Head: "head", Neck: "neck", Shoulder: "shoulder", Back: "back", Chest: "chest", Wrist: "wrist", Hands: "hands", Waist: "waist",
  Legs: "legs", Feet: "feet", "Finger 1": "ring", "Finger 2": "ring", "Trinket 1": "trinket", "Trinket 2": "trinket",
  "Main Hand": "weapon", "Off Hand": "shield", "Ranged / Relic": "ranged",
};
