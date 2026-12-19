import { gameName, type RaidLogLoot } from "@forever/game-data";
import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, lootReceivers } from "../db/schema";

/**
 * Suivi du butin : receveur changé par un officier. Le changement est gardé à part du bilan (table loot_receivers) et
 * l'emporte sur tout nouvel envoi du bilan : on retrouve l'objet par son identifiant et son heure (2 s près, deux relevés
 * d'un même objet peuvent différer), le prénom ne sert qu'à départager deux exemplaires.
 */

/** Écart d'heure toléré entre deux relevés d'un même objet (secondes). */
export const DROP_SLACK = 2;

const key = (name: string) => gameName(name).toLowerCase();

export interface Receiver { itemId: number; at: number; recipient: string; characterId: string; name: string; by: string }
export type EffectiveLoot = RaidLogLoot & { characterId?: string; reassigned?: { by: string; previous: string } };

/**
 * Index de l'objet du bilan : même objet, heure à 2 s près. Priorité à l'heure exacte, puis au même prénom (sans la casse),
 * puis à l'heure la plus proche. -1 si aucun.
 */
export function findDrop(loot: readonly { itemId: number; at: number; name: string }[], itemId: number, at: number, name?: string): number {
  const want = name === undefined ? null : key(name);
  let best = -1, bestScore = -1;
  loot.forEach((x, i) => {
    const d = Math.abs(x.at - at);
    if (x.itemId !== itemId || d > DROP_SLACK) return;
    const score = (d === 0 ? 1000 : 0) + (want !== null && key(x.name) === want ? 100 : 0) + (DROP_SLACK - d);
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

/** Changements de receveur de ces raids, par raid (nom actuel du perso inclus). */
export async function raidReceivers(db: Db, raidIds: string[]): Promise<Map<string, Receiver[]>> {
  const out = new Map<string, Receiver[]>();
  if (!raidIds.length) return out;
  const rows = await db.select({ raidId: lootReceivers.raidId, itemId: lootReceivers.itemId, at: lootReceivers.at, recipient: lootReceivers.recipient,
    characterId: lootReceivers.characterId, name: characters.name, by: lootReceivers.createdByName })
    .from(lootReceivers).innerJoin(characters, eq(characters.id, lootReceivers.characterId))
    .where(inArray(lootReceivers.raidId, raidIds));
  for (const { raidId, ...r } of rows) out.set(raidId, [...(out.get(raidId) ?? []), r]);
  return out;
}

/**
 * Le bilan tel qu'il compte : le receveur choisi par un officier prend l'objet (nom du perso, characterId forcé).
 * - « à remettre » donné au gagnant prévu : l'objet prend l'attribution (état et gagnant partent, méthode, réponse et détail restent) ;
 * - « en attente » ou « à remettre » donné à un autre : compté avec la méthode « maître du butin », sans réponse ni détail ;
 * - sinon, seul le receveur change.
 */
export function effectiveLoot(loot: readonly RaidLogLoot[], receivers: readonly Receiver[]): EffectiveLoot[] {
  const out: EffectiveLoot[] = loot.map(l => ({ ...l }));
  for (const r of receivers) {
    const i = findDrop(loot, r.itemId, r.at, r.recipient);
    if (i < 0) continue;
    const base = loot[i]!;
    const e: EffectiveLoot = { ...base, name: r.name, characterId: r.characterId, reassigned: { by: r.by, previous: base.name } };
    if (base.state) {
      const planned = base.state === "hand" && !!base.want && key(base.want) === key(r.name);
      delete e.state; delete e.want;
      if (!planned) { e.method = "ml"; delete e.response; delete e.detail; }
    }
    out[i] = e;
  }
  return out;
}
