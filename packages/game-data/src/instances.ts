/**
 * Instances de Classic : nom anglais du lieu, tel que l'écrivent les provenances des objets (module BiS), et identifiant
 * de carte que le jeu donne à l'entrée (`GetInstanceInfo`, 8e valeur). Sert au bandeau « Ici pour ta BiS » de l'addon
 * (1.7.8). Les donjons propres à Forever (Blackmaw Hold, Shaper's Terrace, Alcaz Prison, The Drowned City…) n'ont pas encore d'identifiant connu :
 * l'addon compare alors le nom.
 */
export const INSTANCE_MAP_IDS: Record<string, number> = {
  "Ragefire Chasm": 389,
  "Wailing Caverns": 43,
  "The Deadmines": 36,
  "Deadmines": 36,
  "Shadowfang Keep": 33,
  "Blackfathom Deeps": 48,
  "The Stockade": 34,
  "Gnomeregan": 90,
  "Razorfen Kraul": 47,
  "Scarlet Monastery": 189,
  "Razorfen Downs": 129,
  "Uldaman": 70,
  "Zul'Farrak": 209,
  "Maraudon": 349,
  "Sunken Temple": 109,
  "The Temple of Atal'Hakkar": 109,
  "Blackrock Depths": 230,
  "Blackrock Spire": 229,
  "Lower Blackrock Spire": 229,
  "Upper Blackrock Spire": 229,
  "Dire Maul": 429,
  "Dire Maul East": 429,
  "Dire Maul West": 429,
  "Dire Maul North": 429,
  "Scholomance": 289,
  "Stratholme": 329,
  "Molten Core": 409,
  "Onyxia's Lair": 249,
  "Blackwing Lair": 469,
  "Zul'Gurub": 309,
  "Ruins of Ahn'Qiraj": 509,
  "Temple of Ahn'Qiraj": 531,
  "Naxxramas": 533,
};

export function instanceMapId(where: string): number | null {
  return INSTANCE_MAP_IDS[where.trim()] ?? null;
}
