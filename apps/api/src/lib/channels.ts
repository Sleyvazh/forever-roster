import { eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { discordDeletions, groups, raidChannels, raids } from "../db/schema";

/**
 * Salons Discord des raids : celui du groupe (#raids), ou le salon du raid créé par le bot (un salon par raid,
 * 11/12/2026, lib/raid-channels.ts). Le salon à part des raids récurrents est retiré (migration 0056).
 */

/**
 * Les salons qu'un officier peut lier : celui du groupe (raids), celui des commandes d'artisanat, celui des sorties
 * donjon (Forever), celui des sondages, celui des paris de la Taverne (17/12/2026).
 */
export const LINKED_KINDS = ["group", "orders", "outings", "polls", "bets"] as const;
export type LinkedKind = (typeof LINKED_KINDS)[number];

/** Une annonce reste synchronisée jusqu'à 12 h après l'heure du raid. */
export const KEEP_AFTER_MS = 12 * 3600e3;

/** Jointure gauche d'un raid vers son salon (à utiliser avec EFFECTIVE_CHANNEL). */
export const CHANNEL_OF_RAID = eq(raidChannels.raidId, raids.id);

/**
 * Salon effectif d'un raid : son salon s'il en a un, sinon celui du groupe (null : aucun). Pour une requête sur `raids`
 * jointe à `groups` et, à gauche, à `raid_channels` (CHANNEL_OF_RAID).
 */
export const EFFECTIVE_CHANNEL = sql<string | null>`coalesce(${raidChannels.channelId}, ${groups.discordChannelId})`;

/** Met en file de suppression des annonces publiées (le bot les efface) et vide les champs Discord de leurs raids. */
export async function queueDeletions(db: Db, rows: { id: string; channelId: string | null; messageId: string | null }[]) {
  const done = rows.filter(r => r.channelId && r.messageId);
  if (!done.length) return 0;
  await db.insert(discordDeletions).values(done.map(r => ({ channelId: r.channelId!, messageId: r.messageId! })));
  await db.update(raids).set({ discordChannelId: null, discordMessageId: null, discordSyncedAt: null }).where(inArray(raids.id, done.map(r => r.id)));
  return done.length;
}
