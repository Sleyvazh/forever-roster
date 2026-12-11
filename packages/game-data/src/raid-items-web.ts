import type { ItemDetails } from "./items";

/**
 * Stats lues sur un site externe, en secours, pour un objet des nouveaux raids qu'aucune base n'a encore (ni les
 * fichiers du jeu, ni les caches envoyés au site). Choix de Flo (10/12/2026, « Stats prises sur le site externe », et
 * 11/12 : « Maintenant ») : le module BiS les montre marqués « à confirmer ». La base du jeu l'emporte toujours : un
 * objet présent dans `game_items` n'est jamais pris ici. Rien sans numéro ni référence.
 *
 * Vide au 11/12/2026 : le cache du jeu de Flo a apporté tous les objets relevés. La tâche du lundi y ajoute un objet
 * relevé qu'aucune base n'a, et l'en retire dès que l'export du serveur le montre dans la base.
 */
export interface RaidItemWeb {
  id: number; name: string; quality: number; itemLevel: number; reqLevel: number; kind?: string;
  classId: number; subclassId: number; inventoryType: number; details: ItemDetails;
  /** Site lu (« CoachCarry ») et page. */
  site: string; ref: string;
}

export const RAID_ITEMS_WEB: RaidItemWeb[] = [];
