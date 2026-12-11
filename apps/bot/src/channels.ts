import type { InternalApi, LinkedChannel } from "./api";
import type { Logger } from "./sync";

/**
 * Nom des salons liés (groupe, commandes, sorties, sondages) : le bot rapporte au site le nom réel d'un salon quand il
 * diffère de celui que connaît le site (salon renommé à la main) : le site affiche le nom de chaque salon. Le salon à
 * part des raids récurrents (renommé chaque semaine) est retiré depuis le 11/12/2026.
 * Logique pure, testée avec de faux salons ; main.ts fournit l'accès à Discord.
 */

/** Codes d'erreur de l'API de Discord. */
const UNKNOWN_CHANNEL = 10003, MISSING_ACCESS = 50001;

/** Salon tel que le bot le voit (un salon textuel de discord.js, ou un faux dans les tests). */
export interface NamedChannel { name: string; guildId: string | null }
/** Accès aux salons : null si le salon n'existe plus (ou n'est pas un salon de serveur). */
export type ChannelFetcher = (channelId: string) => Promise<NamedChannel | null>;

/** Salon supprimé, ou que le bot ne voit pas : rien à rapporter ni à journaliser pour son nom. */
const isGone = (e: unknown) => [UNKNOWN_CHANNEL, MISSING_ACCESS].includes(Number((e as { code?: unknown } | null)?.code));

export function createLinkedNames(api: Pick<InternalApi, "linkedChannels" | "channelName">, fetchChannel: ChannelFetcher, log: Logger) {
  let running = false;

  /** Nom réel d'un salon lié, rapporté au site seulement s'il diffère du sien (salon introuvable : rien). */
  async function linkedName(c: LinkedChannel) {
    let ch: NamedChannel | null;
    try { ch = await fetchChannel(c.channelId); } catch (e) {
      if (!isGone(e)) log.warn(`Salon ${c.channelId} non relevé`, e instanceof Error ? e.message : e);
      return;
    }
    if (!ch || !ch.name || (c.guildId && ch.guildId !== c.guildId) || ch.name === c.name) return;
    await api.channelName({ kind: c.kind, id: c.id, channelId: c.channelId, name: ch.name });
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const c of await api.linkedChannels()) {
        try { await linkedName(c); } catch (e) { log.warn(`Nom du salon ${c.channelId} non rapporté`, e instanceof Error ? e.message : e); }
      }
    } finally { running = false; }
  }

  return { tick };
}
