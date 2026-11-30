import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { ApiError, type InternalApi } from "./api";
import { tr, type Lang } from "./i18n";
import { renderLogsCard } from "./logs-core";

/**
 * /logs lien:<rapport> (podium Warcraft Logs, 30/11/2026) : le site lit le rapport et garde le résumé ; le bot répond
 * dans le salon avec la carte. Erreur (droits, rapport privé…) : la réponse publique est retirée et l'erreur n'est
 * visible que du demandeur.
 */
interface Deps { api: InternalApi; replyLang(i: { locale: string; channelId: string | null }): Lang }

export function createLogs({ api, replyLang }: Deps) {
  async function command(i: ChatInputCommandInteraction) {
    const lang = replyLang(i);
    if (!i.inGuild() || !i.channelId) return i.reply({ content: tr(lang, "Commande à utiliser dans un salon de serveur."), flags: MessageFlags.Ephemeral });
    await i.deferReply();
    try {
      const { summary } = await api.withLang(lang).postLogs({ guildId: i.guildId, channelId: i.channelId, discordUserId: i.user.id, link: i.options.getString("lien", true) });
      return i.editReply(renderLogsCard(summary));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      await i.deleteReply().catch(() => {});
      return i.followUp({ content: `⚠️ ${e.message}`, flags: MessageFlags.Ephemeral });
    }
  }
  return { command };
}
