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

/**
 * Rapproche chaque cible (changement de receveur, exclusion) d'un objet du bilan, un à un : jamais deux cibles sur le même
 * objet. D'abord l'heure exacte et le même prénom, puis l'heure exacte, puis l'heure la plus proche (2 s au plus) ;
 * un objet déjà pris est sauté. Renvoie l'index de l'objet de chaque cible (-1 si aucun).
 */
export function matchDrops(loot: readonly { itemId: number; at: number; name: string }[], targets: readonly { itemId: number; at: number; name?: string }[]): number[] {
  const out = targets.map(() => -1);
  const claimed = new Set<number>();
  const order = targets.map((_, t) => t).sort((a, b) => targets[a]!.at - targets[b]!.at || (targets[a]!.name ?? "").localeCompare(targets[b]!.name ?? "") || a - b);
  for (const pass of [0, 1, 2]) {
    for (const t of order) {
      if (out[t]! >= 0) continue;
      const tg = targets[t]!, want = tg.name === undefined ? null : key(tg.name);
      let best = -1, bestD = Infinity;
      loot.forEach((x, i) => {
        const d = Math.abs(x.at - tg.at);
        if (claimed.has(i) || x.itemId !== tg.itemId || d > DROP_SLACK) return;
        if (pass < 2 && d !== 0) return;
        if (pass === 0 && (want === null || key(x.name) !== want)) return;
        // Au plus proche ; à égalité, le même prénom
        if (d < bestD || (d === bestD && want !== null && key(x.name) === want && key(loot[best]!.name) !== want)) { best = i; bestD = d; }
      });
      if (best >= 0) { out[t] = best; claimed.add(best); }
    }
  }
  return out;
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
  const where = matchDrops(loot, receivers.map(r => ({ itemId: r.itemId, at: r.at, name: r.recipient })));
  receivers.forEach((r, n) => {
    const i = where[n]!;
    if (i < 0) return;
    const base = loot[i]!;
    const e: EffectiveLoot = { ...base, name: r.name, characterId: r.characterId, reassigned: { by: r.by, previous: base.name } };
    if (base.state) {
      const planned = base.state === "hand" && !!base.want && key(base.want) === key(r.name);
      delete e.state; delete e.want;
      if (!planned) { e.method = "ml"; delete e.response; delete e.detail; }
    }
    out[i] = e;
  });
  return out;
}
