import {
  ChannelType, Client, DiscordAPIError, Events, GatewayIntentBits, MessageFlags, OverwriteType, Partials, PermissionFlagsBits,
  type AutocompleteInteraction, type ButtonInteraction, type ChatInputCommandInteraction, type Interaction, type StringSelectMenuInteraction,
} from "discord.js";
import { ApiError, InternalApi, type OutingRole, type OutingView, type RaidView } from "./api";
import { createLinkedNames } from "./channels";
import { createRaidChannels, MissingModel, raidChannelOverwrites } from "./raid-channels";
import { COMMANDS } from "./commands";
import { loadConfig } from "./config";
import { outingTimeChoices, parseOutingTime, parseRaidDate } from "./dates";
import { makeLookup, noEmoji, syncEmojis, type EmojiLookup } from "./emojis";
import { createFeedback, isFeedbackId } from "./feedback";
import { confirmation, guestLabel, onCharPicked, onClassPicked, onStatus, type Step } from "./flow";
import { decodeId, decodeOutingId, splitValue } from "./ids";
import { createOrderSync, renderOrder } from "./orders";
import { createPolls } from "./polls";
import { createLogs } from "./logs";
import { isPollId } from "./polls-core";
import { isBetId, notePanel } from "./bets-core";
import { createBets } from "./bets";
import { createOutingSync, onOutingClass, onOutingRole, outingConfirmation, renderNotice, renderOuting, roleWord, waitChooser, type OutingStep } from "./outings";
import { langOf, localeLang, recall, remember, tr, trn, type Lang } from "./i18n";
import { createLevelAnnouncer } from "./levels";
import { renderAsk, renderAskAnswered, renderNudge, renderNudgeReport } from "./reach";
import { renderAnnouncement, renderMore, renderReminder } from "./render";
import { CAPTURE_NAME, createReportSync, renderReport } from "./reports";
import { createBankNotices } from "./bank";
import { createSiteAlertSync, renderSiteAlert } from "./site-alerts";
import { outingWhenText, resolveGameLang } from "@forever/game-data";
import { createSync, type Publisher } from "./sync";

/** « ce soir 21:00 », « demain, dès que complet ». */
const outingWhen = (v: { at: string | null; day: string }, lang: Lang) => outingWhenText(v.at ? new Date(v.at) : null, v.day, undefined, undefined, lang);

/** Langue des noms du jeu dans les menus : celle du Discord du joueur (français ou anglais). */
const gameLangOf = (i: { locale: string }) => resolveGameLang(null, i.locale);
/**
 * Langue d'une réponse au joueur : celle de la guilde (apprise des annonces : raid, sortie, commande ou salon), sinon celle
 * de son Discord.
 */
const replyLang = (i: { locale: string; channelId: string | null }, ...ids: (string | null | undefined)[]): Lang => recall(...ids, i.channelId) ?? localeLang(i.locale);

const log = {
  info: (msg: string, extra?: unknown) => console.log(new Date().toISOString(), msg, extra ?? ""),
  warn: (msg: string, extra?: unknown) => console.warn(new Date().toISOString(), msg, extra ?? ""),
};

const cfg = loadConfig();
if (!cfg.token) {
  // Pas de jeton : le service reste en veille plutôt que de redémarrer en boucle.
  log.info("DISCORD_BOT_TOKEN absent : bot Discord inactif.");
  setInterval(() => {}, 2 ** 30);
} else {
  await start();
}

async function start() {
  const api = new InternalApi(cfg.apiUrl, cfg.apiSecret);
  // Intents « Guilds » et « Direct Messages » : le bot ne lit aucun message des salons ni la liste des membres.
  // Il ne lit que les MP qu'on lui écrit (l'avis en cours d'écriture), sans les garder.
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages], partials: [Partials.Channel] });

  const UNKNOWN_MESSAGE = 10008, UNKNOWN_CHANNEL = 10003, CANNOT_DM = 50007;
  /** Émojis de classe / spé (vide tant que les icônes ne sont pas envoyées à Discord). */
  let emoji: EmojiLookup = noEmoji;
  const publisher: Publisher = {
    async upsert(view, messageId) {
      const ch = await client.channels.fetch(view.channelId);
      if (!ch || !ch.isSendable()) throw new Error(`Salon ${view.channelId} inaccessible`);
      remember(view.group.lang, view.raid.id, view.channelId);
      const payload = renderAnnouncement(view, emoji);
      if (messageId) {
        try {
          const m = await ch.messages.edit(messageId, payload);
          return { channelId: ch.id, messageId: m.id };
        } catch (e) {
          if (!(e instanceof DiscordAPIError && e.code === UNKNOWN_MESSAGE)) throw e;
          // Message supprimé à la main : on republie
        }
      }
      const m = await ch.send(payload);
      return { channelId: ch.id, messageId: m.id };
    },
    async remove(channelId, messageId) {
      try {
        const ch = await client.channels.fetch(channelId);
        if (ch?.isTextBased()) await ch.messages.delete(messageId);
      } catch (e) {
        if (e instanceof DiscordAPIError && [UNKNOWN_MESSAGE, UNKNOWN_CHANNEL].includes(Number(e.code))) return;
        throw e;
      }
    },
  };
  const sync = createSync(api, publisher, log);
  // Commandes d'artisanat (lot F) : même principe que les annonces, dans le salon des commandes
  const orders = createOrderSync(api, {
    async upsert(o, messageId) {
      const ch = await client.channels.fetch(o.channelId);
      if (!ch || !ch.isSendable()) throw new Error(`Salon ${o.channelId} inaccessible`);
      remember(o.group.lang, o.id, o.channelId);
      const payload = renderOrder(o);
      if (messageId) {
        try { const m = await ch.messages.edit(messageId, payload); return { channelId: ch.id, messageId: m.id }; }
        catch (e) { if (!(e instanceof DiscordAPIError && e.code === UNKNOWN_MESSAGE)) throw e; }
      }
      const m = await ch.send(payload);
      return { channelId: ch.id, messageId: m.id };
    },
  }, log);
  // Sorties donjon (Forever) : annonce compacte dans le salon des sorties (ou celui du groupe), mise à jour sur place
  const outings = createOutingSync(api, {
    async upsert(v, messageId) {
      const ch = await client.channels.fetch(v.channelId);
      if (!ch || !ch.isSendable()) throw new Error(`Salon ${v.channelId} inaccessible`);
      remember(v.group.lang, v.id, v.channelId);
      const payload = renderOuting(v, emoji);
      if (messageId) {
        try { const m = await ch.messages.edit(messageId, payload); return { channelId: ch.id, messageId: m.id }; }
        catch (e) { if (!(e instanceof DiscordAPIError && e.code === UNKNOWN_MESSAGE)) throw e; }
      }
      const m = await ch.send(payload);
      return { channelId: ch.id, messageId: m.id };
    },
  }, log);
  const publishOutingSoon = (v: OutingView) => { outings.publish(v).catch(e => log.warn("Mise à jour de la sortie impossible", e?.message)); };
  // Signalements du site : salon privé des admins (/signalements-lier). La capture est jointe au message
  // (renvoyée à chaque modification, rare : statut ou réponse) ; si elle n'est plus lisible, le message part sans.
  const reports = createReportSync(api, {
    async upsert(r, messageId) {
      const ch = await client.channels.fetch(r.channelId);
      if (!ch || !ch.isSendable()) throw new Error(`Salon ${r.channelId} inaccessible`);
      // Sans le droit « Joindre des fichiers », le message part sans la capture (elle reste sur le site)
      const canAttach = !("permissionsFor" in ch) || !!ch.permissionsFor(client.user!)?.has(PermissionFlagsBits.AttachFiles);
      const image = r.hasImage && canAttach ? await api.reportImage(r.id) : null;
      const payload = { ...renderReport(r, !!image), files: image ? [{ attachment: image, name: CAPTURE_NAME }] : [], attachments: [] };
      if (messageId) {
        try { const m = await ch.messages.edit(messageId, payload); return { channelId: ch.id, messageId: m.id }; }
        catch (e) { if (!(e instanceof DiscordAPIError && e.code === UNKNOWN_MESSAGE)) throw e; }
      }
      const { attachments: _, ...first } = payload;
      const m = await ch.send(first);
      return { channelId: ch.id, messageId: m.id };
    },
  }, log);
  // Alertes de surveillance (bot tombé, sauvegarde en retard) : dans le salon des signalements, quand le bot répond
  const siteAlerts = createSiteAlertSync(api, {
    async post(a) {
      const ch = await client.channels.fetch(a.channelId);
      if (!ch || !ch.isSendable()) throw new Error(`Salon ${a.channelId} inaccessible`);
      await ch.send(renderSiteAlert(a, cfg.timeZone));
    },
  }, log);
  // Nom réel des salons liés, rapporté au site s'il a changé
  const channels = createLinkedNames(api, async id => {
    const ch = await client.channels.fetch(id);
    if (!ch || ch.isDMBased() || !("name" in ch)) return null;
    return { name: ch.name, guildId: ch.guildId };
  }, log);
  // Un salon par raid : créé dans la catégorie de #raids avec les droits de #raids (plus, pour le bot lui-même, de quoi
  // y poster, puis le renommer et le supprimer), renommé, supprimé 24 h après le raid. Seulement ceux que le site désigne.
  const RAID_CHANNEL_RIGHTS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels].reduce((a, b) => a | b, 0n);
  const textChannel = async (id: string) => {
    const ch = await client.channels.fetch(id);
    if (!ch || !ch.isSendable() || ch.isDMBased()) throw new Error(`Salon ${id} inaccessible`);
    return ch;
  };
  const gone = (e: unknown, ...codes: number[]) => e instanceof DiscordAPIError && codes.includes(Number(e.code));
  const raidChannels = createRaidChannels(api, {
    async create({ guildId, modelChannelId, name }) {
      let model;
      try { model = await client.channels.fetch(modelChannelId); } catch (e) { if (gone(e, UNKNOWN_CHANNEL)) throw new MissingModel(); throw e; }
      if (!model || model.type !== ChannelType.GuildText || model.guildId !== guildId) throw new MissingModel();
      const bot = await model.guild.members.fetchMe();
      // Discord refuse d'accorder ou d'interdire un droit que le bot n'a pas sur le serveur, et « Gérer les rôles » hors administrateur.
      let held = bot.permissions.bitfield;
      if (!bot.permissions.has(PermissionFlagsBits.Administrator)) held &= ~PermissionFlagsBits.ManageRoles;
      const overwrites = raidChannelOverwrites({
        locked: model.permissionsLocked === true,
        me: bot.id,
        overwrites: [...model.permissionOverwrites.cache.values()].map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield })),
        botInModel: model.permissionsFor(bot).bitfield & held,
        botInParent: (model.parent ? model.parent.permissionsFor(bot).bitfield : bot.permissions.bitfield) & held,
        rights: RAID_CHANNEL_RIGHTS,
      });
      const ch = await model.guild.channels.create({
        name, type: ChannelType.GuildText, parent: model.parentId ?? undefined, reason: "Roster : salon du raid",
        ...(overwrites ? { permissionOverwrites: overwrites.map(o => ({ ...o, type: o.type === 1 ? OverwriteType.Member : OverwriteType.Role })) } : {}),
      });
      return ch.id;
    },
    async send(channelId, text) {
      const m = await (await textChannel(channelId)).send({ content: text, allowedMentions: { parse: [] } });
      return m.id;
    },
    async edit(channelId, messageId, text) {
      await (await textChannel(channelId)).messages.edit(messageId, { content: text, allowedMentions: { parse: [] } });
    },
    async rename(channelId, name) {
      const ch = await client.channels.fetch(channelId);
      if (!ch || ch.isDMBased() || !("setName" in ch)) throw new Error(`Salon ${channelId} inaccessible`);
      await ch.setName(name, "Roster : nom du raid");
    },
    async removeChannel(channelId) {
      try { const ch = await client.channels.fetch(channelId); if (ch && !ch.isDMBased()) await ch.delete("Roster : raid passé ou supprimé"); }
      catch (e) { if (!gone(e, UNKNOWN_CHANNEL)) throw e; }
    },
    async removeMessage(channelId, messageId) {
      try { const ch = await client.channels.fetch(channelId); if (ch?.isTextBased()) await ch.messages.delete(messageId); }
      catch (e) { if (!gone(e, UNKNOWN_CHANNEL, UNKNOWN_MESSAGE)) throw e; }
    },
  }, log);
  const publishSoon = (view: RaidView) => { sync.publish(view).catch(e => log.warn("Mise à jour de l'annonce impossible", e?.message)); };

  /** Envoie les icônes du serveur comme émojis d'application, remplace celles qui ont changé (au démarrage, puis toutes les 6 h). */
  const refreshEmojis = async () => {
    const app = client.application!;
    const ids = await syncEmojis(cfg.iconsDir, {
      list: async () => [...(await app.emojis.fetch()).values()].map(e => ({ id: e.id, name: e.name })),
      create: (name, data) => app.emojis.create({ attachment: data, name }).then(e => ({ id: e.id, name: e.name })),
      remove: async id => { await app.emojis.delete(id); },
    }, msg => log.info(msg));
    emoji = ids.size ? makeLookup(ids) : noEmoji;
  };

  /** Rappels de la veille, en message privé ; un joueur qui refuse les MP est simplement ignoré. */
  const sendReminders = async () => {
    const { reminders } = await api.claimReminders();
    for (const { view, recipients } of reminders) {
      let sent = 0;
      remember(view.group.lang, view.raid.id);
      for (const r of recipients) {
        try {
          await client.users.send(r.discordUserId, renderReminder(view, r, emoji));
          sent++;
        } catch (e) {
          if (!(e instanceof DiscordAPIError && e.code === CANNOT_DM)) log.warn(`Rappel non envoyé (${view.raid.name})`, (e as Error).message);
        }
        await new Promise(res => setTimeout(res, 300));
      }
      log.info(`Rappel « ${view.raid.name} » : ${sent}/${recipients.length} message(s) privé(s).`);
    }
  };

  /** MP à un joueur ; false si ses MP sont fermés (ou plus de serveur en commun), sans bruit dans les journaux. */
  const dm = async (userId: string, payload: Parameters<typeof client.users.send>[1], what: string) => {
    try {
      await client.users.send(userId, payload);
      return true;
    } catch (e) {
      if (!(e instanceof DiscordAPIError && e.code === CANNOT_DM)) log.warn(`${what} non envoyé`, (e as Error).message);
      return false;
    } finally {
      await new Promise(res => setTimeout(res, 300));
    }
  };

  /** Relance des sans-réponse (lot D2), puis la liste aux officiers pour la relance automatique. */
  const sendNudges = async () => {
    const { nudges } = await api.claimNudges();
    for (const n of nudges) {
      remember(n.view.group.lang, n.view.raid.id);
      const sent: string[] = [], closed: string[] = [];
      for (const r of n.recipients) (await dm(r.discordUserId, renderNudge(n.view), "Relance") ? sent : closed).push(r.name);
      for (const o of n.officers) await dm(o, renderNudgeReport(n, sent, closed), "Liste des sans-réponse");
      log.info(`Relance « ${n.view.raid.name} »${n.auto ? "" : " (à la main)"} : ${sent.length}/${n.recipients.length} MP, ${n.officers.length} officier(s) prévenu(s).`);
    }
  };

  /** « Demander à X » (lot D2) : un MP par demande ; si le MP est impossible, l'officier le voit sur le site. */
  const sendAsks = async () => {
    const { asks } = await api.claimAsks();
    for (const a of asks) {
      remember(a.group.lang, a.raid.id, a.id);
      if (!(await dm(a.discordUserId, renderAsk(a, emoji), "Demande"))) await api.askFailed(a.id).catch(() => {});
    }
  };

  /** Course au 60 : montées de niveau dans le salon de la guilde (réglage de la guilde, une fois par perso et par palier). */
  const levels = createLevelAnnouncer(api, async (channelId, payload) => {
    const ch = await client.channels.fetch(channelId);
    if (!ch || !ch.isSendable()) throw new Error(`Salon ${channelId} inaccessible`);
    await ch.send(payload);
  }, log);

  /** MP des sorties : complète (au créateur), 15 min avant, heure changée, annulée, place libérée. MP fermés : ignoré. */
  const sendOutingNotices = async () => {
    const { notices } = await api.claimOutingNotices();
    for (const n of notices) {
      remember(n.payload.lang, n.payload.outingId);
      await dm(n.discordUserId, renderNotice(n), "MP de sortie");
    }
  };

  /** MP de la banque : demande de retrait préparée ou refusée (le site ne remet que ceux que le joueur accepte). */
  const bankNotices = createBankNotices(api, dm, log);

  client.once(Events.ClientReady, async c => {
    log.info(`Connecté en tant que ${c.user.tag}`);
    await c.application.commands.set(COMMANDS);
    await refreshEmojis().catch(e => log.warn("Émojis non synchronisés", e?.message));
    setInterval(() => { refreshEmojis().catch(e => log.warn("Émojis non synchronisés", e?.message)); }, 6 * 3600e3);
    setInterval(() => { sync.tick().catch(e => log.warn("Relève impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { raidChannels.tick().catch(e => log.warn("Relève des salons des raids impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { orders.tick().catch(e => log.warn("Relève des commandes impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { outings.tick().catch(e => log.warn("Relève des sorties impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { polls.tick().catch(e => log.warn("Relève des sondages impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { bets.tick().catch(e => log.warn("Relève des paris impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { sendOutingNotices().catch(e => log.warn("MP des sorties impossibles", e?.message)); }, 30e3);
    setInterval(() => { bankNotices.tick().catch(e => log.warn("MP de la banque impossibles", e?.message)); }, 30e3);
    setInterval(() => { levels.tick().catch(e => log.warn("Annonces de niveau impossibles", e?.message)); }, 60e3);
    setInterval(() => { reports.tick().catch(e => log.warn("Relève des signalements impossible", e?.message)); }, cfg.pollMs);
    setInterval(() => { feedback.tick().catch(e => log.warn("Relève des avis impossible", e?.message)); }, cfg.pollMs);
    // Alertes de surveillance : dès le retour du bot (la coupure qu'il n'a pas pu poster), puis chaque minute
    void siteAlerts.tick().catch(e => log.warn("Relève des alertes du site impossible", e?.message));
    setInterval(() => { siteAlerts.tick().catch(e => log.warn("Relève des alertes du site impossible", e?.message)); }, 60e3);
    // Nom des salons liés : toutes les 5 minutes
    void channels.tick().catch(e => log.warn("Noms des salons non relevés", e?.message));
    setInterval(() => { channels.tick().catch(e => log.warn("Noms des salons non relevés", e?.message)); }, 5 * 60e3);
    setInterval(() => { sendReminders().catch(e => log.warn("Rappels impossibles", e?.message)); }, 60e3);
    setInterval(() => { sendNudges().catch(e => log.warn("Relances impossibles", e?.message)); }, 60e3);
    setInterval(() => { sendAsks().catch(e => log.warn("Demandes impossibles", e?.message)); }, 15e3);
  });

  client.on(Events.InteractionCreate, (i: Interaction) => {
    handle(i).catch(async e => {
      const msg = e instanceof ApiError ? e.message : tr(replyLang(i), "Une erreur est survenue, réessaie dans un instant.");
      if (!(e instanceof ApiError)) log.warn("Erreur d'interaction", e);
      if (!i.isRepliable()) return;
      try {
        // Ticket des paris : message aux nouveaux blocs de Discord, qui n'accepte pas de texte simple
        if ((i.isButton() || i.isModalSubmit()) && isBetId(i.customId) && (i.deferred || i.replied)) {
          const p = notePanel(`⚠️ ${msg}`);
          await i.editReply({ components: p.components, flags: MessageFlags.IsComponentsV2, allowedMentions: p.allowedMentions });
        } else if (i.deferred || i.replied) await i.editReply({ content: `⚠️ ${msg}`, components: [] });
        else await i.reply({ content: `⚠️ ${msg}`, flags: MessageFlags.Ephemeral });
      } catch { /* interaction expirée */ }
    });
  });

  const nameOf = (i: Interaction) => {
    const m = i.member as { displayName?: string; nick?: string | null } | null;
    return (m?.displayName ?? m?.nick ?? i.user.globalName ?? i.user.username).slice(0, 64);
  };

  const feedback = createFeedback(client, api, log, nameOf);
  // Sondages (/sondage, /dispos) : fenêtre de saisie, boutons, menus, relève des messages
  const polls = createPolls({ client, api, log, timeZone: cfg.timeZone, nameOf, replyLang, publishRaid: publishSoon });
  const logs = createLogs({ api, replyLang });
  // Paris de la Taverne (17/12/2026) : messages du salon des paris, ticket, « Mes parts »
  const bets = createBets({ client, api, log, replyLang });
  client.on(Events.MessageCreate, m => { feedback.dm(m).catch(e => log.warn("MP d'avis non traité", (e as Error).message)); });

  async function handle(i: Interaction) {
    if (i.isAutocomplete()) {
      if (i.commandName === "sortie") return outingAutocomplete(i).catch(() => i.respond([]).catch(() => {}));
      return i.commandName === "feedback-config" ? feedback.autocomplete(i).catch(() => i.respond([]).catch(() => {})) : undefined;
    }
    // /sondage et /dispos ouvrent une fenêtre : elle doit être la première réponse (pas de réponse différée avant)
    if (i.isChatInputCommand()) return i.commandName === "sondage" || i.commandName === "dispos" ? polls.command(i) : i.commandName === "logs" ? logs.command(i) : command(i);
    if (i.isButton()) return isFeedbackId(i.customId) ? feedback.button(i) : isPollId(i.customId) ? polls.button(i) : isBetId(i.customId) ? bets.button(i) : button(i);
    if (i.isModalSubmit()) return isPollId(i.customId) ? polls.modal(i) : isBetId(i.customId) ? bets.modal(i) : feedback.modal(i);
    if (i.isStringSelectMenu()) return isPollId(i.customId) ? polls.menu(i) : menu(i);
  }

  async function command(i: ChatInputCommandInteraction) {
    const lang = replyLang(i);
    if (!i.inGuild() || !i.channelId) return i.reply({ content: tr(lang, "Commande à utiliser dans un salon de serveur."), flags: MessageFlags.Ephemeral });
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    if (i.commandName === "feedback" || i.commandName === "feedback-config") return feedback.command(i);

    if (i.commandName === "forever-lier") {
      const need = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
      if (!i.appPermissions.has(need)) {
        return i.editReply(tr(lang, "Il me manque des droits dans ce salon : Voir le salon, Envoyer des messages et Intégrer des liens."));
      }
      const channelName = i.channel && "name" in i.channel && i.channel.name ? i.channel.name : undefined;
      const bound = await api.withLang(lang).bind({ code: i.options.getString("code", true), guildId: i.guildId, channelId: i.channelId, discordUserId: i.user.id, channelName });
      const { group, kind } = bound;
      // La guilde est connue : sa langue sert désormais dans ce salon
      const g = langOf(group, lang);
      remember(group.lang, i.channelId);
      const name = `**${group.name}**`;
      if (kind === "outings") {
        await i.editReply(tr(g, "✅ Salon lié aux sorties donjon de {name}. Chaque sortie y sera annoncée avec des boutons pour s'inscrire ; son message est effacé 2 h après l'heure.", { name }));
        void outings.tick().catch(() => {});
        return;
      }
      if (kind === "polls") {
        await i.editReply(tr(g, "✅ Salon lié aux sondages de {name}. Tous les sondages de la guilde y seront posés (/sondage, /dispos et ceux du site), où que la commande soit tapée ; ceux en cours y arrivent dans quelques secondes.", { name }));
        void polls.tick().catch(() => {});
        return;
      }
      if (kind === "bets") {
        await i.editReply(tr(g, "✅ Salon lié aux paris de la Taverne de {name}. Chaque pari ouvert sur le site y aura son message, avec ses cotes et des boutons pour parier ; ceux en cours y arrivent dans quelques secondes.", { name }));
        void bets.tick().catch(() => {});
        return;
      }
      if (kind === "orders") {
        await i.editReply(tr(g, "✅ Salon lié aux commandes d'artisanat de {name}. Chaque commande y sera postée avec un bouton « Je m'en charge ».", { name }));
        void orders.tick().catch(() => {});
        return;
      }
      await i.editReply(tr(g, "✅ Salon lié à la guilde {name}. Les raids à venir y seront publiés dans quelques secondes, sauf ceux des raids récurrents qui ont leur propre salon.", { name }));
      void sync.tick().catch(() => {});
      return;
    }

    if (i.commandName === "signalements-lier") {
      const need = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
      if (!i.appPermissions.has(need)) {
        return i.editReply(tr(lang, "Il me manque des droits dans ce salon : Voir le salon, Envoyer des messages et Intégrer des liens."));
      }
      await api.bindReports({ guildId: i.guildId, channelId: i.channelId, discordUserId: i.user.id });
      const ch = i.guild?.channels.cache.get(i.channelId);
      const open = ch && "permissionsFor" in ch && i.guild ? ch.permissionsFor(i.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) : false;
      await i.editReply([
        "✅ Les signalements du site (bugs, idées, questions) arriveront ici, avec leur capture d'écran. Les réponses se font sur la page admin du site.",
        ...(open ? ["⚠️ Ce salon est visible par tout le monde : réserve-le aux admins (les signalements peuvent contenir des captures personnelles)."] : []),
        ...(i.appPermissions.has(PermissionFlagsBits.AttachFiles) ? [] : ["ℹ️ Sans le droit « Joindre des fichiers » dans ce salon, les captures restent sur le site (lien sous chaque signalement)."]),
      ].join("\n"));
      void reports.tick().catch(() => {});
      return;
    }

    if (i.commandName === "sortie") {
      const when = parseOutingTime(i.options.getString("heure", true), new Date(), cfg.timeZone, lang);
      if (!when.ok) return i.editReply(`⚠️ ${when.error}`);
      const r = await api.withLang(lang).createOuting({
        guildId: i.guildId, channelId: i.channelId, discordUserId: i.user.id, dungeon: i.options.getString("donjon", true),
        day: when.day, at: when.at?.toISOString() ?? null, note: i.options.getString("note") ?? undefined,
      });
      await outings.publish(r.view).catch(e => log.warn("Sortie non publiée", e?.message));
      const g = langOf(r.view.group, lang);
      const open = trn(g, r.open.mine, "Tu as {n} sortie ouverte sur {max}.", "Tu as {n} sorties ouvertes sur {max}.", { max: r.open.max });
      return i.editReply(`${tr(g, "Sortie publiée : **{title}**, {when}, avec **{name}** en {role}.", { title: r.view.title, when: outingWhen(r.view, g), name: r.character, role: roleWord(g, r.role) })} `
        + `${open} [${tr(g, "Voir sur le site")}](<${r.view.url}>)`);
    }

    if (i.commandName === "raid") {
      const when = parseRaidDate(i.options.getString("date", true), new Date(), cfg.timeZone, lang);
      if (!when.ok) return i.editReply(`⚠️ ${when.error}`);
      const view = await api.withLang(lang).createRaid({
        guildId: i.guildId, channelId: i.channelId, discordUserId: i.user.id,
        name: i.options.getString("nom", true), scheduledAt: when.date.toISOString(), description: i.options.getString("description") ?? undefined,
      });
      await sync.publish(view);
      return i.editReply(tr(langOf(view.group, lang), "✅ Raid **{name}** créé. Composition et détails : {url}", { name: view.raid.name, url: view.raid.url }));
    }
  }

  /** Applique une étape du parcours : inscription, ou menu à afficher. */
  async function apply(i: ButtonInteraction | StringSelectMenuInteraction, raidId: string, step: Step) {
    if (step.kind === "reply") return i.editReply({ content: step.content, components: step.components });
    const view = await api.withLang(replyLang(i, raidId)).signup(raidId, { ...step.body, discordUserId: i.user.id, discordName: nameOf(i) });
    publishSoon(view);
    return i.editReply(confirmation(raidId, step.body.status, step.label, view.placeholder ? null : view.raid.url, langOf(view.group), step.again));
  }

  /** Complétion de /sortie : le donjon (trié pour son perso, « N persos au niveau »), l'heure. */
  async function outingAutocomplete(i: AutocompleteInteraction) {
    const lang = replyLang(i);
    const focused = i.options.getFocused(true);
    if (focused.name === "heure") return i.respond(outingTimeChoices(String(focused.value), new Date(), cfg.timeZone, lang).map(x => ({ name: x, value: x })));
    if (!i.inGuild() || !i.channelId) return i.respond([]);
    const { choices } = await api.withLang(lang).dungeonChoices({ guildId: i.guildId, channelId: i.channelId, discordUserId: i.user.id, q: String(focused.value) });
    return i.respond(choices.map(c => ({ name: `${c.name} · ${c.levels} · ${trn(lang, c.count, "{n} perso au niveau", "{n} persos au niveau")}`.slice(0, 100), value: c.key })));
  }

  /** Étape du parcours d'une sortie : inscription (puis annonce mise à jour), ou menu à afficher. */
  async function applyOuting(i: ButtonInteraction | StringSelectMenuInteraction, outingId: string, step: OutingStep, guest: boolean) {
    if (step.kind === "reply") return i.editReply({ content: step.content, components: step.components });
    const { result, view } = await api.withLang(replyLang(i, outingId)).outingSignup(outingId, { ...step.body, discordUserId: i.user.id, discordName: nameOf(i) });
    publishOutingSoon(view);
    return i.editReply({ content: outingConfirmation(result, { guest, leveled: !!view.levels }, langOf(view.group)), components: [] });
  }

  async function outingButton(i: ButtonInteraction, id: NonNullable<ReturnType<typeof decodeOutingId>>) {
    const lang = replyLang(i, id.outingId);
    if (id.a === "leave") {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const { removed, view } = await api.withLang(lang).outingUnsign(id.outingId, i.user.id);
      if (removed) publishOutingSoon(view);
      const g = langOf(view.group, lang);
      return i.editReply(removed ? tr(g, "Tu n'es plus inscrit à cette sortie.") : tr(g, "Tu n'étais pas inscrit à cette sortie."));
    }
    if (id.a === "wait") {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      return i.editReply(waitChooser(id.outingId, lang));
    }
    if (id.a !== "join") return;
    // Choix du rôle de la liste d'attente : on remplace le message de choix ; sinon, nouveau message visible par lui seul
    if (id.wait) await i.deferUpdate(); else await i.deferReply({ flags: MessageFlags.Ephemeral });
    const c = await api.withLang(lang).outingChoices(id.outingId, i.user.id, id.role);
    remember(c.lang, id.outingId);
    return applyOuting(i, id.outingId, onOutingRole(id.outingId, id.role, id.wait, c, gameLangOf(i)), c.mode === "guest");
  }

  async function outingMenu(i: StringSelectMenuInteraction, id: NonNullable<ReturnType<typeof decodeOutingId>>, value: string) {
    if (id.a !== "char" && id.a !== "cls" && id.a !== "spec") return;
    await i.deferUpdate();
    const role: OutingRole = id.role;
    const lang = replyLang(i, id.outingId);
    if (id.a === "char") {
      const c = await api.withLang(lang).outingChoices(id.outingId, i.user.id, role);
      const ch = c.mode === "member" ? c.characters.find(x => x.id === value) : undefined;
      if (!ch) return i.editReply({ content: tr(langOf(c, lang), "Ce perso n'est plus proposé. Reclique sur un rôle de l'annonce."), components: [] });
      return applyOuting(i, id.outingId, { kind: "signup", body: { role, characterId: ch.id, spec: ch.spec, wait: id.wait } }, false);
    }
    if (id.a === "cls") return applyOuting(i, id.outingId, onOutingClass(id.outingId, role, id.wait, value, gameLangOf(i), lang), true);
    const pair = splitValue(value);
    if (!pair) return;
    return applyOuting(i, id.outingId, { kind: "signup", body: { role, cls: pair[0], spec: pair[1], wait: id.wait } }, true);
  }

  async function button(i: ButtonInteraction) {
    const oid = decodeOutingId(i.customId);
    if (oid) return outingButton(i, oid);
    const id = decodeId(i.customId);
    if (!id) return;
    if (id.a === "otake") {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const lang = replyLang(i, id.orderId);
      const { view } = await api.withLang(lang).takeOrder(id.orderId, i.user.id);
      if (view) void orders.publish(view).catch(e => log.warn("Commande non mise à jour", e?.message));
      const g = langOf(view?.group, lang);
      return i.editReply(view ? tr(g, "✅ C'est noté : tu t'en charges. Marque-la « Faite » sur le site une fois l'objet remis : {url}", { url: view.url })
        : tr(g, "✅ C'est noté : tu t'en charges. Marque-la « Faite » sur le site une fois l'objet remis."));
    }
    if (id.a === "ask") {
      await i.deferUpdate();
      const lang = replyLang(i, id.askId);
      const r = await api.withLang(lang).answerAsk(id.askId, i.user.id, id.yes);
      if (r.view) publishSoon(r.view);
      const prev = i.message.embeds[0]?.toJSON();
      return i.editReply(renderAskAnswered(prev && { title: prev.title, url: prev.url, description: prev.description, footer: prev.footer }, r, langOf(r.view?.group, lang)));
    }
    if (id.a === "st" || id.a === "chg") {
      if (id.a === "st") await i.deferReply({ flags: MessageFlags.Ephemeral }); else await i.deferUpdate();
      const c = await api.withLang(replyLang(i, id.raidId)).choices(id.raidId, i.user.id);
      remember(c.lang, id.raidId);
      return apply(i, id.raidId, onStatus(id.raidId, id.status, c, id.a === "chg", gameLangOf(i)));
    }
    if (id.a === "more") {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const view = await api.withLang(replyLang(i, id.raidId)).view(id.raidId);
      remember(view.group.lang, id.raidId);
      return i.editReply(renderMore(view));
    }
    if (id.a === "off") {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const view = await api.withLang(replyLang(i, id.raidId)).unsign(id.raidId, i.user.id);
      publishSoon(view);
      return i.editReply(tr(langOf(view.group), "Tu es désinscrit de ce raid."));
    }
  }

  async function menu(i: StringSelectMenuInteraction) {
    const oid = decodeOutingId(i.customId);
    if (oid && i.values[0]) return outingMenu(i, oid, i.values[0]);
    const id = decodeId(i.customId);
    const value = i.values[0];
    if (!id || !value || !("status" in id)) return;
    await i.deferUpdate();
    const a = api.withLang(replyLang(i, id.raidId));
    if (id.a === "char") return apply(i, id.raidId, onCharPicked(id.raidId, id.status, await a.choices(id.raidId, i.user.id), value, gameLangOf(i)));
    // Classes et spés du jeu du groupe
    if (id.a === "cls") {
      const c = await a.choices(id.raidId, i.user.id);
      return apply(i, id.raidId, onClassPicked(id.raidId, id.status, value, c.game, gameLangOf(i), langOf(c)));
    }
    const pair = splitValue(value);
    if (!pair) return;
    if (id.a === "pick") {
      // Libellé de l'option choisie : « Perso — Spé » (menu unique) ou « Spé » (menu en deux temps)
      const opt = i.component.options.find(o => o.value === value)?.label ?? pair[1];
      const [name, spec] = opt.includes(" — ") ? opt.split(" — ") : [null, opt];
      return apply(i, id.raidId, { kind: "signup", body: { status: id.status, characterId: pair[0], spec: pair[1] }, label: name ? `${name} (${spec})` : spec! });
    }
    if (id.a === "gspec") {
      const game = (await a.choices(id.raidId, i.user.id)).game ?? "forever";
      return apply(i, id.raidId, { kind: "signup", body: { status: id.status, cls: pair[0], spec: pair[1] }, label: guestLabel(game, gameLangOf(i), pair[0], pair[1]) });
    }
  }

  const stop = () => { client.destroy().finally(() => process.exit(0)); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    await client.login(cfg.token);
  } catch (e) {
    // Jeton refusé ou Discord injoignable : on attend avant de quitter, pour ne pas redémarrer en boucle serrée.
    log.warn("Connexion à Discord impossible (jeton du bot invalide ?). Nouvel essai dans 60 s.", (e as Error).message);
    await new Promise(r => setTimeout(r, 60_000));
    process.exit(1);
  }
}
