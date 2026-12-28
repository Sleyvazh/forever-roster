import type { LootMode } from "@forever/game-data";
import { useQuery } from "@tanstack/react-query";
import { get } from "../api";

/** Raid récurrent du groupe (onglet Raids, « ↻ Récurrents »). */
export interface RaidTemplate {
  id: string; name: string; description: string; weekday: number; time: string; leadDays: number; active: boolean; lootMode: LootMode; srHidden: boolean; size: number; comps: number;
}

/** Raids récurrents du groupe (les événements en direct rafraîchissent la requête). */
export function useRaidTemplates(groupId: string) {
  return useQuery({ queryKey: ["raid-templates", groupId], queryFn: () => get<{ templates: RaidTemplate[] }>(`/groups/${groupId}/raid-templates`) });
}
