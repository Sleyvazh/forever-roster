import { logsRoutes } from "./internal-logs";
import { RAID_GROUPS, roleOf, SIGNUP_STATUSES, specLabel, specsOf } from "@forever/game-data";
import { and, asc, count, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, or, sql, type AnyColumn } from "drizzle-orm";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "./app";
import { characters, craftOrders, discordDeletions, groupCharacters, groupMembers, groups, raidAsks, raidSignups, raids, raidTemplates, reports, users } from "./db/schema";
import { feedbackRoutes } from "./internal-feedback";
import { audit } from "./lib/audit";
import { safeEqual, sha256 } from "./lib/crypto";
import { HttpError, badRequest, forbidden, notFound, parse } from "./lib/http";
import { errorText, reqLang, tr } from "./lib/i18n";
import { MAX_RAIDS_PER_GROUP } from "./lib/recurring";
import { channelNames, EFFECTIVE_CHANNEL, KEEP_AFTER_MS, LINKED_KINDS, retirePastTemplateAnnouncements, TEMPLATE_OF_RAID, type LinkedKind } from "./lib/channels";
import { bus } from "./lib/events";
import { canDm, NUDGE_GRACE_MS, pendingMembers } from "./lib/reach";
import { applyAbsencesToRaid } from "./lib/absences";
import { inheritPrep } from "./lib/prep";
import { orderDiscordView, retireOrderMessages } from "./lib/orders";
import { mayCreate, retireOutingMessages } from "./lib/outings";
import { movePolls } from "./lib/polls";
import { outingRoutes } from "./internal-outings";
import { pollRoutes } from "./internal-polls";
import { questRoutes } from "./internal-quests";
import { moveQuests } from "./lib/quests";
import { bankNoticeRoutes } from "./internal-bank";
import { guildAnnounceRoutes } from "./internal-guild";
import { fullNames } from "./lib/guild";
import { bindReportsChannel, REPORT_DISCORD_FOLLOW_MS, reportDiscordView, reportsChannel } from "./lib/reports";
import { markSiteAlertPosted, noteBotSeen, pendingSiteAlerts } from "./lib/site-status";
import { listSignups, retireAnnouncements, signUpDiscordGuest, signUpSiteUser, touchRaid } from "./lib/signups";
import { siteForGame } from "./lib/site";
import { formatFor } from "./routes/raids";

/**
 * API interne utilisée par le bot Discord.
 * - écoute sur un port à part (3001), jamais relayé par Caddy : joignable uniquement depuis le réseau Docker ;
 * - chaque requête porte le secret partagé (Authorization: Bearer …), comparé en temps constant ;
 * - le bot n'a aucun accès à la base : il passe par ces routes, qui appliquent les mêmes règles que le site.
 */

const snowflake = z.string().regex(/^\d{5,25}$/);
const raidParam = z.object({ raidId: z.uuid() });
const RANK = { member: 0, officer: 1, owner: 2 } as const;

export async function buildInternalApp(ctx: AppContext, logger: boolean | object = false) {
  const app = Fastify({ logger, bodyLimit: 64 * 1024 });
  const { db, cfg } = ctx;

  app.addHook("onRequest", async req => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!cfg.INTERNAL_API_SECRET || !token || !safeEqual(token, cfg.INTERNAL_API_SECRET)) throw new HttpError(401, "Non autorisé.");
    // Tout appel authentifié vient du bot, qui interroge l'API toutes les quelques secondes : c'est son signe de vie (surveillance)
    noteBotSeen(ctx.now?.() ?? new Date());
  });
  // Messages d'erreur dans la langue de la guilde : le bot l'envoie dans l'en-tête X-Lang (version anglaise, lot E6)
  app.setErrorHandler((err, req, reply) => {
    const lang = reqLang(req);
    if (err instanceof HttpError) return reply.code(err.status).send({ error: errorText(lang, err.key, err.vars) });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: tr(lang, "Requête invalide.") });
    req.log.error({ err }, "Erreur interne (API du bot)");
    return reply.code(500).send({ error: tr(lang, "Erreur interne.") });
  });

  /** Compte du site lié à ce Discord, et son rôle dans le groupe (null si non membre). */
  async function linkedMember(discordUserId: string, groupId: string) {
    const [u] = await db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.discordId, discordUserId));
    if (!u) return { user: null, role: null };
    const [m] = await db.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, u.id)));
    return { user: u, role: m?.role ?? null };
  }

  /** Groupe lié à ce salon : son salon des raids, des sorties, des sondages ou des quêtes, ou le salon à part de l'un de ses raids récurrents. */
  async function groupForChannel(guildId: string, channelId: string) {
    const [g] = await db.select().from(groups).where(or(
      and(eq(groups.discordGuildId, guildId), eq(groups.discordChannelId, channelId)),
      and(eq(groups.outingsGuildId, guildId), eq(groups.outingsChannelId, channelId)),
      and(eq(groups.pollsGuildId, guildId), eq(groups.pollsChannelId, channelId)),
      and(eq(groups.questsGuildId, guildId), eq(groups.questsChannelId, channelId)),
    )).limit(1);
    if (g) return g;
    const [t] = await db.select({ group: groups }).from(raidTemplates).innerJoin(groups, eq(groups.id, raidTemplates.groupId))
      .where(and(eq(raidTemplates.discordGuildId, guildId), eq(raidTemplates.discordChannelId, channelId)));
    if (!t) throw notFound("Ce salon n'est lié à aucune guilde (Forever Roster ou Roster). Un officier peut le lier avec /forever-lier ou /roster-lier.");
    return t.group;
  }

  /** Raid, son groupe et son salon effectif (celui de son raid récurrent, sinon celui du groupe). */
  async function loadRaid(raidId: string) {
    const [r] = await db.select({ raid: raids, group: groups, channelId: EFFECTIVE_CHANNEL }).from(raids)
      .innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidTemplates, TEMPLATE_OF_RAID).where(eq(raids.id, raidId));
    if (!r || !r.channelId) throw notFound("Raid introuvable.");
    return { raid: r.raid, group: r.group, channelId: r.channelId };
  }

  /** Raid récurrent (de n'importe quel groupe) qui a déjà ce salon. */
  async function templateOnChannel(channelId: string) {
    const [t] = await db.select({ id: raidTemplates.id, name: raidTemplates.name, groupId: raidTemplates.groupId }).from(raidTemplates)
      .where(eq(raidTemplates.discordChannelId, channelId));
    return t ?? null;
  }
  /** Refus de lier au groupe (raids, commandes ou sorties) un salon déjà pris par un raid récurrent. */
  async function refuseTemplateChannel(channelId: string, groupId: string, what: string) {
    const t = await templateOnChannel(channelId);
    if (t) {
      if (t.groupId === groupId) throw badRequest("Ce salon est déjà celui du raid récurrent « {name} » : choisis un autre salon pour {what}.", { name: t.name, what });
      throw badRequest("Ce salon est déjà celui d'un raid récurrent d'une autre guilde : choisis un autre salon pour {what}.", { what });
    }
  }

  /** Persos placés dans la compo (dont le joueur est toujours membre du groupe). */
  async function placed(raid: typeof raids.$inferSelect) {
    const ids = raid.slots.flatMap(s => (s.characterId ? [s.characterId] : []));
    if (!ids.length) return new Map<string, { id: string; name: string; cls: string; spec1: string; guid: string | null }>();
    const rows = await db.select({ id: characters.id, name: characters.name, cls: characters.cls, spec1: characters.spec1, guid: characters.guid }).from(characters)
      .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, raid.groupId)))
      .where(inArray(characters.id, ids));
    return new Map(rows.map(r => [r.id, r]));
  }

  /** Tout ce qu'il faut au bot pour dessiner l'annonce, et le groupe de chaque inscrit placé. */
  async function layout(raidId: string) {
    const { raid, group, channelId } = await loadRaid(raidId);
    const signups = await listSignups(db, raid.id);
    const chars = await placed(raid);
    // Nom complet des persos quand la liste de guilde le donne (Forever)
    const full = await fullNames(db, group.id);
    const bySignup = new Map(signups.map(s => [s.id, s]));
    const byChar = new Map(signups.filter(s => s.characterId).map(s => [s.characterId!, s]));
    // Place → membre affiché : perso du site, ou inscrit sans compte (classe et spé choisies sur Discord)
    const member = (slot: (typeof raid.slots)[number]) => {
      if (slot.signupId) {
        const g = bySignup.get(slot.signupId);
        return g && !g.userId ? { signupId: g.id, name: g.displayName, cls: g.cls, spec: g.spec } : null;
      }
      const c = chars.get(slot.characterId!);
      if (!c) return null;
      const su = byChar.get(c.id);
      return { signupId: su?.id ?? null, name: full(c.name, c.guid), cls: c.cls, spec: su?.spec || c.spec1 || "" };
    };
    const live = raid.slots.flatMap(slot => { const m = member(slot); return m ? [{ slot, m }] : []; });
    const groupOfSignup = new Map(live.filter(x => x.m.signupId).map(x => [x.m.signupId!, x.slot.group]));
    // Composition validée par un officier : groupes 1 à 8, dans l'ordre des places
    const roster = raid.rosterPublishedAt ? {
      groups: Array.from({ length: RAID_GROUPS }, (_, i) => i + 1).map(g => ({
        group: g,
        members: live.filter(x => x.slot.group === g).sort((a, b) => a.slot.pos - b.slot.pos)
          .map(({ m }) => ({ name: m.name, cls: m.cls, spec: m.spec, role: m.spec ? roleOf(m.spec) : null })),
      })).filter(g => g.members.length),
    } : null;
    const view = {
      raid: {
        id: raid.id, name: raid.name, description: raid.description, scheduledAt: raid.scheduledAt,
        url: `${siteForGame(cfg, group.game).origin}/groups/${group.id}/raids/${raid.id}`, changedAt: raid.discordChangedAt, size: raid.size,
        difficulty: raid.difficulty,
      },
      group: { id: group.id, name: group.name, game: group.game, lang: group.lang },
      channelId,
      // Message déjà publié dans le salon effectif du raid (sinon : à publier)
      messageId: raid.discordChannelId === channelId ? raid.discordMessageId : null,
      signups: signups.map(s => ({
        displayName: s.displayName, characterName: s.characterName ? full(s.characterName, s.characterId ? chars.get(s.characterId)?.guid : null) : s.characterName, cls: s.cls, spec: s.spec, role: s.role,
        status: s.status, note: s.note, guest: !s.userId, group: groupOfSignup.get(s.id) ?? null,
      })),
      roster,
    };
    return { view, groupOfSignup, full };
  }

  const view = async (raidId: string) => (await layout(raidId)).view;


  /* ----- Liaison d'un salon à un groupe (raids, commandes) ou à un raid récurrent ----- */

  /** Le code ne suffit pas : il faut aussi être officier du groupe, avec son Discord lié au site. */
  async function officer(discordUserId: string, groupId: string) {
    const { user, role } = await linkedMember(discordUserId, groupId);
    if (!user) throw forbidden("Lie d'abord ton compte Discord au site (Compte & sécurité).");
    if (!role || RANK[role] < RANK.officer) throw forbidden("Réservé aux officiers de la guilde.");
    return user;
  }

  app.post("/internal/discord/bind", async (req: FastifyRequest) => {
    const body = parse(z.object({
      code: z.string().trim().min(6).max(32), guildId: snowflake, channelId: snowflake, discordUserId: snowflake,
      // Nom actuel du salon (affiché sur le site : salon du groupe, des commandes ou d'un raid récurrent)
      channelName: z.string().trim().min(1).max(100).optional(),
    }), req.body);
    const hash = sha256(body.code.toUpperCase());
    const now = new Date();
    const [g] = await db.select().from(groups).where(and(eq(groups.discordLinkCodeHash, hash), gt(groups.discordLinkCodeExpiresAt, now)));
    if (g) {
      const user = await officer(body.discordUserId, g.id);
      await refuseTemplateChannel(body.channelId, g.id, "la guilde");
      await db.update(groups).set({
        discordGuildId: body.guildId, discordChannelId: body.channelId, discordChannelName: body.channelName ?? null, discordLinkCodeHash: null, discordLinkCodeExpiresAt: null,
      }).where(eq(groups.id, g.id));
      // Les annonces restées dans l'ancien salon sont effacées (celles des raids récurrents qui ont leur salon restent),
      // et celles des sorties si elles n'ont pas leur salon
      await retireAnnouncements(db, g.id);
      await retireOutingMessages(db, g.id);
      // Les raids à venir seront (re)publiés dans ce salon
      await db.update(raids).set({ discordChangedAt: new Date() }).where(eq(raids.groupId, g.id));
      await audit(db, req, "group_discord_linked", { userId: user.id, groupId: g.id, meta: { guildId: body.guildId, channelId: body.channelId } });
      bus.group({ t: "group", g: g.id });
      return { group: { id: g.id, name: g.name, lang: g.lang }, kind: "raids" as const };
    }
    // Code du salon des commandes d'artisanat (lot F)
    const [o] = await db.select().from(groups).where(and(eq(groups.ordersLinkCodeHash, hash), gt(groups.ordersLinkCodeExpiresAt, now)));
    if (o) {
      const user = await officer(body.discordUserId, o.id);
      await refuseTemplateChannel(body.channelId, o.id, "les commandes");
      if (o.pollsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sondages : choisis un autre salon pour les commandes.");
      if (o.questsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des quêtes : choisis un autre salon pour les commandes.");
      await db.update(groups).set({
        ordersGuildId: body.guildId, ordersChannelId: body.channelId, ordersChannelName: body.channelName ?? null, ordersLinkCodeHash: null, ordersLinkCodeExpiresAt: null,
      }).where(eq(groups.id, o.id));
      await retireOrderMessages(db, o.id, body.channelId);
      // Les commandes en cours seront (re)publiées dans ce salon
      await db.update(craftOrders).set({ discordChangedAt: new Date() }).where(and(eq(craftOrders.groupId, o.id), ne(craftOrders.status, "done")));
      await audit(db, req, "group_orders_linked", { userId: user.id, groupId: o.id, meta: { guildId: body.guildId, channelId: body.channelId } });
      bus.group({ t: "group", g: o.id });
      return { group: { id: o.id, name: o.name, lang: o.lang }, kind: "orders" as const };
    }
    // Code du salon des sorties donjon (Forever)
    const [so] = await db.select().from(groups).where(and(eq(groups.outingsLinkCodeHash, hash), gt(groups.outingsLinkCodeExpiresAt, now)));
    if (so) {
      const user = await officer(body.discordUserId, so.id);
      await refuseTemplateChannel(body.channelId, so.id, "les sorties");
      if (so.discordChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des raids de la guilde : sans salon à part, les sorties y vont déjà. Choisis un autre salon pour les sorties.");
      if (so.ordersChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des commandes d'artisanat : choisis un autre salon pour les sorties.");
      if (so.pollsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sondages : choisis un autre salon pour les sorties.");
      if (so.questsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des quêtes : choisis un autre salon pour les sorties.");
      await db.update(groups).set({
        outingsGuildId: body.guildId, outingsChannelId: body.channelId, outingsChannelName: body.channelName ?? null, outingsLinkCodeHash: null, outingsLinkCodeExpiresAt: null,
      }).where(eq(groups.id, so.id));
      // Les annonces restées dans l'ancien salon sont effacées, puis republiées ici
      await retireOutingMessages(db, so.id);
      await audit(db, req, "group_outings_linked", { userId: user.id, groupId: so.id, meta: { guildId: body.guildId, channelId: body.channelId } });
      bus.group({ t: "group", g: so.id });
      return { group: { id: so.id, name: so.name, lang: so.lang }, kind: "outings" as const };
    }
    // Code du salon des sondages (Forever et Roster) : tous les sondages de la guilde y vont
    const [sp] = await db.select().from(groups).where(and(eq(groups.pollsLinkCodeHash, hash), gt(groups.pollsLinkCodeExpiresAt, now)));
    if (sp) {
      const user = await officer(body.discordUserId, sp.id);
      await refuseTemplateChannel(body.channelId, sp.id, "les sondages");
      if (sp.discordChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des raids de la guilde : choisis un autre salon pour les sondages (sans salon à part, ceux posés sur le site y vont déjà).");
      if (sp.ordersChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des commandes d'artisanat : choisis un autre salon pour les sondages.");
      if (sp.outingsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sorties : choisis un autre salon pour les sondages.");
      if (sp.questsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des quêtes : choisis un autre salon pour les sondages.");
      // Deux guildes du même serveur Discord : un salon des sondages chacune (sinon /sondage ne saurait pas laquelle)
      const [taken] = await db.select({ id: groups.id }).from(groups)
        .where(and(ne(groups.id, sp.id), or(eq(groups.discordChannelId, body.channelId), eq(groups.ordersChannelId, body.channelId),
          eq(groups.outingsChannelId, body.channelId), eq(groups.pollsChannelId, body.channelId), eq(groups.questsChannelId, body.channelId)))).limit(1);
      if (taken) throw badRequest("Ce salon sert déjà à une autre guilde : choisis un autre salon pour les sondages.");
      await db.update(groups).set({
        pollsGuildId: body.guildId, pollsChannelId: body.channelId, pollsChannelName: body.channelName ?? null, pollsLinkCodeHash: null, pollsLinkCodeExpiresAt: null,
      }).where(eq(groups.id, sp.id));
      // Les sondages ouverts quittent leur ancien salon (message effacé) et sont reposés ici
      await movePolls(db, sp.id);
      await audit(db, req, "group_polls_linked", { userId: user.id, groupId: sp.id, meta: { guildId: body.guildId, channelId: body.channelId } });
      bus.group({ t: "group", g: sp.id });
      bus.group({ t: "polls", g: sp.id });
      return { group: { id: sp.id, name: sp.name, lang: sp.lang }, kind: "polls" as const };
    }
    // Code du salon des quêtes de guilde (Forever) : toutes les quêtes de la guilde y sont annoncées
    const [sq] = await db.select().from(groups).where(and(eq(groups.questsLinkCodeHash, hash), gt(groups.questsLinkCodeExpiresAt, now)));
    if (sq) {
      const user = await officer(body.discordUserId, sq.id);
      await refuseTemplateChannel(body.channelId, sq.id, "les quêtes");
      if (sq.discordChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des raids de la guilde : sans salon à part, les quêtes y vont déjà. Choisis un autre salon pour les quêtes.");
      if (sq.ordersChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des commandes d'artisanat : choisis un autre salon pour les quêtes.");
      if (sq.outingsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sorties : choisis un autre salon pour les quêtes.");
      if (sq.pollsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sondages : choisis un autre salon pour les quêtes.");
      const [taken] = await db.select({ id: groups.id }).from(groups)
        .where(and(ne(groups.id, sq.id), or(eq(groups.discordChannelId, body.channelId), eq(groups.ordersChannelId, body.channelId),
          eq(groups.outingsChannelId, body.channelId), eq(groups.pollsChannelId, body.channelId), eq(groups.questsChannelId, body.channelId)))).limit(1);
      if (taken) throw badRequest("Ce salon sert déjà à une autre guilde : choisis un autre salon pour les quêtes.");
      await db.update(groups).set({
        questsGuildId: body.guildId, questsChannelId: body.channelId, questsChannelName: body.channelName ?? null, questsLinkCodeHash: null, questsLinkCodeExpiresAt: null,
      }).where(eq(groups.id, sq.id));
      // Les quêtes en cours quittent leur ancien salon (message effacé) et sont reposées ici
      await moveQuests(db, sq.id);
      await audit(db, req, "group_quests_linked", { userId: user.id, groupId: sq.id, meta: { guildId: body.guildId, channelId: body.channelId } });
      bus.group({ t: "group", g: sq.id });
      return { group: { id: sq.id, name: sq.name, lang: sq.lang }, kind: "quests" as const };
    }
    // Code du salon à part d'un raid récurrent
    const [t] = await db.select({ template: raidTemplates, group: groups }).from(raidTemplates).innerJoin(groups, eq(groups.id, raidTemplates.groupId))
      .where(and(eq(raidTemplates.discordLinkCodeHash, hash), gt(raidTemplates.discordLinkCodeExpiresAt, now)));
    if (!t) throw badRequest("Code invalide ou expiré. Génère un nouveau code sur la page de la guilde.");
    const { template, group } = t;
    const user = await officer(body.discordUserId, group.id);
    const what = "pour ce raid récurrent";
    if (group.discordChannelId === body.channelId) throw badRequest("Ce salon est déjà celui de la guilde : choisis un autre salon {what}.", { what });
    if (group.ordersChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des commandes d'artisanat : choisis un autre salon {what}.", { what });
    if (group.outingsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sorties : choisis un autre salon {what}.", { what });
    if (group.pollsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des sondages : choisis un autre salon {what}.", { what });
    if (group.questsChannelId === body.channelId) throw badRequest("Ce salon est déjà celui des quêtes : choisis un autre salon {what}.", { what });
    const other = await templateOnChannel(body.channelId);
    if (other && other.id !== template.id) {
      if (other.groupId === group.id) throw badRequest("Ce salon est déjà celui du raid récurrent « {name} » : choisis un autre salon {what}.", { name: other.name, what });
      throw badRequest("Ce salon est déjà celui d'un raid récurrent d'une autre guilde : choisis un autre salon {what}.", { what });
    }
    const [taken] = await db.select({ id: groups.id }).from(groups)
      .where(and(ne(groups.id, group.id), or(eq(groups.discordChannelId, body.channelId), eq(groups.ordersChannelId, body.channelId), eq(groups.outingsChannelId, body.channelId),
        eq(groups.pollsChannelId, body.channelId), eq(groups.questsChannelId, body.channelId)))).limit(1);
    if (taken) throw badRequest("Ce salon sert déjà à une autre guilde : choisis un autre salon {what}.", { what });
    try {
      await db.update(raidTemplates).set({
        discordGuildId: body.guildId, discordChannelId: body.channelId, discordLinkCodeHash: null, discordLinkCodeExpiresAt: null,
        discordChannelName: body.channelName ?? null, discordRenameError: null,
      }).where(eq(raidTemplates.id, template.id));
    } catch (e) {
      // Deux liaisons simultanées du même salon : l'index unique tranche
      if ((e as { cause?: { code?: string }; code?: string }).cause?.code === "23505" || (e as { code?: string }).code === "23505") {
        throw badRequest("Ce salon est déjà celui d'un autre raid récurrent : choisis un autre salon {what}.", { what });
      }
      throw e;
    }
    // Les annonces de ce raid récurrent restées dans un autre salon sont effacées, ses raids à venir (re)publiés ici
    await retireAnnouncements(db, group.id);
    await db.update(raids).set({ discordChangedAt: new Date() }).where(and(eq(raids.templateId, template.id),
      or(isNull(raids.scheduledAt), gt(raids.scheduledAt, new Date(Date.now() - KEEP_AFTER_MS)))));
    await audit(db, req, "template_discord_linked", { userId: user.id, groupId: group.id, meta: { templateId: template.id, name: template.name } });
    bus.group({ t: "raids", g: group.id });
    const [next] = template.discordRename ? await channelNames(db, { templateId: template.id }) : [];
    return {
      group: { id: group.id, name: group.name, lang: group.lang }, kind: "template" as const,
      template: { id: template.id, name: template.name, rename: template.discordRename, next: next?.name ?? null },
    };
  });

  /* ----- Nom des salons des raids récurrents ----- */

  /** Salons à renommer avec la date du raid courant (raid récurrent actif, renommage activé). */
  app.get("/internal/discord/channel-names", async () => channelNames(db));

  /** Le bot rapporte le nom actuel du salon et l'éventuelle erreur de renommage (affichés sur le site). */
  app.post("/internal/discord/templates/:id/channel", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({
      channelId: snowflake.optional(), name: z.string().trim().min(1).max(100).nullable(), error: z.string().trim().min(1).max(300).nullable(),
    }), req.body);
    // Seulement pour le salon encore lié (un rapport tardif sur l'ancien salon est ignoré)
    const [cur] = await db.select({ groupId: raidTemplates.groupId, name: raidTemplates.discordChannelName, error: raidTemplates.discordRenameError }).from(raidTemplates)
      .where(and(eq(raidTemplates.id, id), isNotNull(raidTemplates.discordChannelId), body.channelId ? eq(raidTemplates.discordChannelId, body.channelId) : undefined));
    if (!cur) return { ok: false };
    // Nom inconnu (salon introuvable) : on garde le dernier nom connu
    const name = body.name ?? cur.name;
    if (name !== cur.name || body.error !== cur.error) {
      await db.update(raidTemplates).set({ discordChannelName: name, discordRenameError: body.error }).where(eq(raidTemplates.id, id));
      bus.group({ t: "raids", g: cur.groupId });
    }
    return { ok: true };
  });

  /**
   * Tous les salons liés (salon du groupe, des commandes, de chaque raid récurrent, des sorties, des sondages) avec le nom connu : le bot compare
   * au nom réel et rapporte ceux qui ont changé (renommés à la main sur Discord, ou liés avant que le site garde le nom).
   */
  app.get("/internal/discord/linked-channels", async () => {
    const g = await db.select({ id: groups.id, guildId: groups.discordGuildId, channelId: groups.discordChannelId, name: groups.discordChannelName })
      .from(groups).where(isNotNull(groups.discordChannelId));
    const o = await db.select({ id: groups.id, guildId: groups.ordersGuildId, channelId: groups.ordersChannelId, name: groups.ordersChannelName })
      .from(groups).where(isNotNull(groups.ordersChannelId));
    const t = await db.select({ id: raidTemplates.id, guildId: raidTemplates.discordGuildId, channelId: raidTemplates.discordChannelId, name: raidTemplates.discordChannelName })
      .from(raidTemplates).where(isNotNull(raidTemplates.discordChannelId));
    const so = await db.select({ id: groups.id, guildId: groups.outingsGuildId, channelId: groups.outingsChannelId, name: groups.outingsChannelName })
      .from(groups).where(isNotNull(groups.outingsChannelId));
    const sp = await db.select({ id: groups.id, guildId: groups.pollsGuildId, channelId: groups.pollsChannelId, name: groups.pollsChannelName })
      .from(groups).where(isNotNull(groups.pollsChannelId));
    const of = (kind: LinkedKind) => (r: { id: string; guildId: string | null; channelId: string | null; name: string | null }) =>
      ({ kind, id: r.id, guildId: r.guildId, channelId: r.channelId!, name: r.name });
    const sq = await db.select({ id: groups.id, guildId: groups.questsGuildId, channelId: groups.questsChannelId, name: groups.questsChannelName })
      .from(groups).where(isNotNull(groups.questsChannelId));
    return [...g.map(of("group")), ...o.map(of("orders")), ...t.map(of("template")), ...so.map(of("outings")), ...sp.map(of("polls")), ...sq.map(of("quests"))];
  });

  /** Le bot rapporte le nom actuel d'un salon lié (seulement s'il est toujours lié : un rapport tardif est ignoré). */
  app.post("/internal/discord/channel-name", async (req: FastifyRequest) => {
    const body = parse(z.object({
      kind: z.enum(LINKED_KINDS), id: z.uuid(), channelId: snowflake, name: z.string().trim().min(1).max(100),
    }), req.body);
    // Rien à écrire si le nom est déjà le bon (le bot rapporte à chaque passage un salon dont le nom diffère du sien)
    const differs = (col: AnyColumn) => or(isNull(col), ne(col, body.name));
    const [row] = await (body.kind === "group"
      ? db.update(groups).set({ discordChannelName: body.name })
        .where(and(eq(groups.id, body.id), eq(groups.discordChannelId, body.channelId), differs(groups.discordChannelName))).returning({ groupId: groups.id })
      : body.kind === "orders"
        ? db.update(groups).set({ ordersChannelName: body.name })
          .where(and(eq(groups.id, body.id), eq(groups.ordersChannelId, body.channelId), differs(groups.ordersChannelName))).returning({ groupId: groups.id })
        : body.kind === "outings"
        ? db.update(groups).set({ outingsChannelName: body.name })
          .where(and(eq(groups.id, body.id), eq(groups.outingsChannelId, body.channelId), differs(groups.outingsChannelName))).returning({ groupId: groups.id })
        : body.kind === "polls"
        ? db.update(groups).set({ pollsChannelName: body.name })
          .where(and(eq(groups.id, body.id), eq(groups.pollsChannelId, body.channelId), differs(groups.pollsChannelName))).returning({ groupId: groups.id })
        : body.kind === "quests"
        ? db.update(groups).set({ questsChannelName: body.name })
          .where(and(eq(groups.id, body.id), eq(groups.questsChannelId, body.channelId), differs(groups.questsChannelName))).returning({ groupId: groups.id })
        // Raid récurrent : seulement le nom (l'erreur de renommage reste celle rapportée par le renommage)
        : db.update(raidTemplates).set({ discordChannelName: body.name })
          .where(and(eq(raidTemplates.id, body.id), eq(raidTemplates.discordChannelId, body.channelId), differs(raidTemplates.discordChannelName)))
          .returning({ groupId: raidTemplates.groupId }));
    const groupId = row?.groupId;
    if (groupId) bus.group({ t: body.kind === "template" ? "raids" : "group", g: groupId });
    return { ok: true, changed: !!groupId };
  });

  /* ----- Création d'un raid depuis Discord (/raid) ----- */

  app.post("/internal/discord/raids", async (req: FastifyRequest) => {
    const body = parse(z.object({
      guildId: snowflake, channelId: snowflake, discordUserId: snowflake,
      name: z.string().trim().min(2).max(60), scheduledAt: z.iso.datetime({ offset: true }), description: z.string().trim().max(1000).optional(),
    }), req.body);
    const g = await groupForChannel(body.guildId, body.channelId);
    const { user, role } = await linkedMember(body.discordUserId, g.id);
    if (!user) throw forbidden("Lie d'abord ton compte Discord au site (Compte & sécurité).");
    if (!role) throw forbidden("Tu n'es pas membre de cette guilde.");
    // Qui crée les raids : réglage du groupe (officiers par défaut, ou tous les membres)
    if (!mayCreate(g.raidCreators, role)) throw forbidden("Seuls les officiers de la guilde peuvent créer un raid.");
    // Un raid créé ici est ponctuel : il est annoncé dans le salon du groupe, même tapé dans celui d'un raid récurrent
    if (!g.discordChannelId) throw badRequest("La guilde n'a pas de salon Discord pour ses raids ponctuels : lie-en un sur le site (Administration → Discord et relances).");
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(raids).where(eq(raids.groupId, g.id));
    if (n >= MAX_RAIDS_PER_GROUP) throw badRequest("Limite de {v} raids atteinte.", { v: MAX_RAIDS_PER_GROUP });
    const [r] = await db.insert(raids).values({
      groupId: g.id, name: body.name, scheduledAt: new Date(body.scheduledAt), description: body.description ?? "", createdBy: user.id,
      // Format par défaut du jeu du groupe (Roster : Normal, 20 joueurs ; Forever : 40)
      ...formatFor(g.game, body.name),
    }).returning({ id: raids.id });
    await audit(db, req, "raid_created", { userId: user.id, groupId: g.id, meta: { raidId: r!.id, name: body.name, via: "discord" } });
    await inheritPrep(db, [r!.id]);
    await applyAbsencesToRaid(db, r!.id);
    bus.group({ t: "raids", g: g.id });
    return view(r!.id);
  });

  /* ----- Annonces à publier / supprimer ----- */

  app.get("/internal/discord/outbox", async () => {
    // Même seuil pour les deux : une annonce effacée de son salon de raid récurrent n'est jamais republiée
    const cutoff = new Date(Date.now() - KEEP_AFTER_MS);
    await retirePastTemplateAnnouncements(db, cutoff);
    const rows = await db.select({ id: raids.id }).from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidTemplates, TEMPLATE_OF_RAID)
      .where(and(
        isNotNull(EFFECTIVE_CHANNEL),
        // Comparaison à la milliseconde : la date confirmée par le bot passe par JavaScript (ms), la base garde les µs
        or(isNull(raids.discordSyncedAt), sql`${raids.discordSyncedAt} < date_trunc('milliseconds', ${raids.discordChangedAt})`, sql`${raids.discordChannelId} IS DISTINCT FROM ${EFFECTIVE_CHANNEL}`),
        or(isNull(raids.scheduledAt), gt(raids.scheduledAt, cutoff)),
      ))
      .orderBy(asc(raids.discordChangedAt)).limit(20);
    const deletions = await db.select().from(discordDeletions).orderBy(asc(discordDeletions.id)).limit(20);
    return { raids: await Promise.all(rows.map(r => view(r.id))), deletions };
  });

  /** Le bot confirme avoir publié la version « changedAt » : si un changement est arrivé entre-temps, le raid reste à republier. */
  app.post("/internal/discord/raids/:raidId/published", async (req: FastifyRequest) => {
    const { raidId } = parse(raidParam, req.params);
    const body = parse(z.object({ channelId: snowflake, messageId: snowflake, changedAt: z.iso.datetime({ offset: true }) }), req.body);
    await db.update(raids).set({ discordChannelId: body.channelId, discordMessageId: body.messageId, discordSyncedAt: new Date(body.changedAt) })
      .where(eq(raids.id, raidId));
    return { ok: true };
  });

  app.delete("/internal/discord/deletions/:id", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.coerce.number().int().positive() }), req.params);
    await db.delete(discordDeletions).where(eq(discordDeletions.id, id));
    return { ok: true };
  });

  /* ----- Rappels de la veille ----- */

  /**
   * Réserve les raids dont le rappel est dû (entre 24 h et 1 h avant, salon lié) et renvoie les destinataires.
   * La réservation est atomique : un rappel n'est jamais envoyé deux fois, même si deux bots tournaient.
   */
  app.post("/internal/discord/reminders/claim", async () => {
    const now = Date.now();
    const due = await db.select({ id: raids.id }).from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidTemplates, TEMPLATE_OF_RAID)
      .where(and(
        isNotNull(EFFECTIVE_CHANNEL), isNull(raids.reminderSentAt),
        gt(raids.scheduledAt, new Date(now + 3600e3)), lte(raids.scheduledAt, new Date(now + 24 * 3600e3)),
      )).limit(10);
    if (!due.length) return { reminders: [] };
    const claimed = await db.update(raids).set({ reminderSentAt: new Date() })
      .where(and(inArray(raids.id, due.map(d => d.id)), isNull(raids.reminderSentAt))).returning({ id: raids.id });
    const reminders = [];
    for (const { id } of claimed) {
      const { view: v, groupOfSignup, full } = await layout(id);
      // Inscrits qui viennent (ou peut-être) : compte lié avec rappels activés, ou inscription libre
      const rows = await db.select({
        id: raidSignups.id, status: raidSignups.status, displayName: raidSignups.displayName, spec: raidSignups.spec, cls: raidSignups.cls,
        characterName: characters.name, guestId: raidSignups.discordUserId, linkedId: users.discordId, wants: users.discordReminders,
      }).from(raidSignups)
        .leftJoin(users, eq(users.id, raidSignups.userId))
        .leftJoin(characters, eq(characters.id, raidSignups.characterId))
        .where(and(eq(raidSignups.raidId, id), ne(raidSignups.status, "absent")));
      const recipients = rows.flatMap(r => {
        const discordUserId = r.guestId ?? (r.wants ? r.linkedId : null);
        if (!discordUserId) return [];
        return [{
          discordUserId, status: r.status, name: r.characterName ? full(r.characterName) : r.displayName, cls: r.cls, spec: r.spec, guest: !!r.guestId,
          group: v.roster ? groupOfSignup.get(r.id) ?? null : null,
        }];
      });
      reminders.push({ view: v, recipients });
    }
    return { reminders };
  });

  /* ----- Relance des sans-réponse (lot D2) ----- */

  /**
   * Réserve les relances dues : automatiques (dans le délai du groupe, une fois par raid, pas pour un raid tout juste
   * créé) et demandées par un officier (« Relancer maintenant »). Renvoie qui relancer, qui n'est pas joignable, et
   * les officiers à prévenir (relance automatique seulement).
   */
  app.post("/internal/discord/nudges/claim", async () => {
    const now = Date.now();
    const linked = and(isNotNull(EFFECTIVE_CHANNEL), gt(raids.scheduledAt, new Date(now + 3600e3)));
    const autoDue = await db.select({ id: raids.id }).from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidTemplates, TEMPLATE_OF_RAID)
      .where(and(linked, isNotNull(groups.nudgeHours), isNull(raids.nudgeAutoAt), lt(raids.createdAt, new Date(now - NUDGE_GRACE_MS)),
        sql`${raids.scheduledAt} <= now() + make_interval(hours => ${groups.nudgeHours}::int)`)).limit(10);
    const manualDue = await db.select({ id: raids.id }).from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidTemplates, TEMPLATE_OF_RAID)
      .where(and(linked, isNotNull(raids.nudgeRequestedAt))).limit(10);
    const auto = autoDue.length ? await db.update(raids).set({ nudgeAutoAt: new Date() })
      .where(and(inArray(raids.id, autoDue.map(d => d.id)), isNull(raids.nudgeAutoAt))).returning({ id: raids.id }) : [];
    const manual = manualDue.length ? await db.update(raids).set({ nudgeRequestedAt: null })
      .where(and(inArray(raids.id, manualDue.map(d => d.id)), isNotNull(raids.nudgeRequestedAt))).returning({ id: raids.id }) : [];
    const autoIds = new Set(auto.map(a => a.id));
    const nudges = [];
    for (const id of new Set([...autoIds, ...manual.map(m => m.id)])) {
      const v = await view(id);
      const [g] = await db.select({ officers: groups.nudgeOfficers }).from(groups).where(eq(groups.id, v.group.id));
      const pending = await pendingMembers(db, v.group.id, id);
      if (!pending.length) continue;
      const label = (m: (typeof pending)[number]) => (m.main && m.main.name !== m.displayName ? `${m.displayName} (${m.main.name})` : m.displayName);
      const officers = autoIds.has(id) && g?.officers
        ? (await db.select({ discordId: users.discordId, reminders: users.discordReminders }).from(groupMembers).innerJoin(users, eq(users.id, groupMembers.userId))
          .where(and(eq(groupMembers.groupId, v.group.id), ne(groupMembers.role, "member")))).filter(canDm).map(o => o.discordId!)
        : [];
      nudges.push({
        view: v, auto: autoIds.has(id),
        recipients: pending.filter(canDm).map(m => ({ discordUserId: m.discordId!, name: label(m) })),
        unreachable: pending.filter(m => !canDm(m)).map(m => ({ name: label(m), why: m.discordId ? "dm-off" : "no-discord" })),
        officers,
      });
    }
    return { nudges };
  });

  /* ----- « Demander à X » (lot D2) ----- */

  /** Réserve les demandes à envoyer (raid à venir, salon lié) : chacune n'est envoyée qu'une fois. */
  app.post("/internal/discord/asks/claim", async () => {
    const due = await db.select({ id: raidAsks.id }).from(raidAsks)
      .innerJoin(raids, eq(raids.id, raidAsks.raidId)).innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidTemplates, TEMPLATE_OF_RAID)
      .where(and(isNull(raidAsks.sentAt), isNotNull(EFFECTIVE_CHANNEL), gt(raids.scheduledAt, new Date()))).limit(20);
    if (!due.length) return { asks: [] };
    const claimed = await db.update(raidAsks).set({ sentAt: new Date() })
      .where(and(inArray(raidAsks.id, due.map(d => d.id)), isNull(raidAsks.sentAt))).returning({ id: raidAsks.id });
    const asks = [];
    for (const { id } of claimed) {
      const [a] = await db.select({
        id: raidAsks.id, raidId: raidAsks.raidId, userId: raidAsks.userId, spec: raidAsks.spec, askedByName: raidAsks.askedByName,
        discordUserId: users.discordId, reminders: users.discordReminders, name: characters.name, cls: characters.cls, guid: characters.guid,
      }).from(raidAsks).innerJoin(users, eq(users.id, raidAsks.userId)).innerJoin(characters, eq(characters.id, raidAsks.characterId))
        .where(eq(raidAsks.id, id));
      if (!a) continue;
      if (!canDm({ discordId: a.discordUserId, reminders: a.reminders })) { await askFailed(id); continue; }
      const v = await view(a.raidId);
      const full = await fullNames(db, v.group.id);
      const [cur] = await db.select({ status: raidSignups.status, characterName: characters.name }).from(raidSignups)
        .leftJoin(characters, eq(characters.id, raidSignups.characterId))
        .where(and(eq(raidSignups.raidId, a.raidId), eq(raidSignups.userId, a.userId)));
      asks.push({
        id: a.id, discordUserId: a.discordUserId!, character: { name: full(a.name, a.guid), cls: a.cls }, spec: a.spec, role: roleOf(a.spec), askedBy: a.askedByName,
        current: cur ? { ...cur, characterName: cur.characterName ? full(cur.characterName) : null } : null, raid: { id: v.raid.id, name: v.raid.name, scheduledAt: v.raid.scheduledAt, url: v.raid.url }, group: v.group,
      });
    }
    return { asks };
  });

  async function askFailed(id: string) {
    const [a] = await db.update(raidAsks).set({ failed: true }).where(eq(raidAsks.id, id)).returning({ raidId: raidAsks.raidId });
    if (a) await notifyRaid(a.raidId);
  }
  /** Prévient les pages ouvertes du site (sans republier l'annonce Discord). */
  async function notifyRaid(raidId: string) {
    const [r] = await db.select({ g: raids.groupId }).from(raids).where(eq(raids.id, raidId));
    if (r) bus.group({ t: "raid", g: r.g, r: raidId });
  }

  /** Le MP n'a pas pu être envoyé (MP fermés, plus de serveur en commun) : l'officier le verra sur le site. */
  app.post("/internal/discord/asks/:id/failed", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await askFailed(id);
    return { ok: true };
  });

  /** Réponse du joueur (bouton du MP). « Oui » l'inscrit présent avec ce perso, dans cette spé. */
  app.post("/internal/discord/asks/:id/answer", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({ discordUserId: snowflake, yes: z.boolean() }), req.body);
    const [a] = await db.select({ ask: raidAsks, discordId: users.discordId, displayName: users.displayName, name: characters.name, cls: characters.cls })
      .from(raidAsks).innerJoin(users, eq(users.id, raidAsks.userId)).innerJoin(characters, eq(characters.id, raidAsks.characterId))
      .where(eq(raidAsks.id, id));
    // Demande annulée, ou bouton cliqué par quelqu'un d'autre (custom_id forgé) : même réponse, rien n'est révélé
    if (!a || a.discordId !== body.discordUserId) throw notFound("Cette demande n'existe plus : l'officier l'a peut-être annulée.");
    const { raid, group } = await loadRaid(a.ask.raidId);
    if (a.ask.answer) return { answer: a.ask.answer, character: a.name, spec: specLabel(group.game, a.cls, a.ask.spec, "fr"), url: `${siteForGame(cfg, group.game).origin}/groups/${group.id}/raids/${raid.id}`, view: null, already: true };
    if (!raid.scheduledAt || raid.scheduledAt.getTime() < Date.now()) throw badRequest("Ce raid est déjà passé.");
    const [m] = await db.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, a.ask.userId)));
    if (!m) throw forbidden("Tu ne fais plus partie de cette guilde.");
    if (body.yes) await signUpSiteUser(db, raid.id, { id: a.ask.userId, displayName: a.displayName }, { status: "present", characterId: a.ask.characterId, spec: a.ask.spec });
    await db.update(raidAsks).set({ answer: body.yes ? "yes" : "no", answeredAt: new Date() }).where(eq(raidAsks.id, id));
    await notifyRaid(raid.id);
    return { answer: body.yes ? "yes" as const : "no" as const, character: a.name, spec: specLabel(group.game, a.cls, a.ask.spec, "fr"), url: `${siteForGame(cfg, group.game).origin}/groups/${group.id}/raids/${raid.id}`, view: body.yes ? await view(raid.id) : null, already: false };
  });

  /* ----- Signalements (bug, idée, question) dans le salon des admins ----- */

  /** /signalements-lier : un admin du site (Discord lié) choisit le salon où arrivent les signalements. */
  app.post("/internal/discord/reports/bind", async (req: FastifyRequest) => {
    const body = parse(z.object({ guildId: snowflake, channelId: snowflake, discordUserId: snowflake }), req.body);
    const [u] = await db.select({ id: users.id, siteAdmin: users.siteAdmin }).from(users).where(eq(users.discordId, body.discordUserId));
    if (!u) throw forbidden("Lie d'abord ton compte Discord au site (Compte & sécurité).");
    if (!u.siteAdmin) throw forbidden("Réservé aux admins du site.");
    await bindReportsChannel(db, { guildId: body.guildId, channelId: body.channelId });
    await audit(db, req, "reports_channel_linked", { userId: u.id, meta: { guildId: body.guildId, channelId: body.channelId } });
    return { ok: true };
  });

  /** Signalements à publier ou à mettre à jour (statut, réponse) : ceux des 30 derniers jours. */
  app.get("/internal/discord/reports/outbox", async () => {
    const ch = await reportsChannel(db);
    if (!ch) return { reports: [] };
    const rows = await db.select().from(reports).where(and(
      gt(reports.createdAt, new Date(Date.now() - REPORT_DISCORD_FOLLOW_MS)),
      // La capture arrive juste après l'envoi : on lui laisse 30 s pour partir avec le premier message
      or(isNotNull(reports.image), lt(reports.createdAt, new Date(Date.now() - 30e3))),
      or(isNull(reports.discordSyncedAt), sql`${reports.discordSyncedAt} < date_trunc('milliseconds', ${reports.discordChangedAt})`,
        sql`${reports.discordChannelId} IS DISTINCT FROM ${ch.channelId}`),
    )).orderBy(asc(reports.discordChangedAt)).limit(20);
    return { reports: rows.map(r => reportDiscordView(r, ch.channelId, g => siteForGame(cfg, g).origin)) };
  });

  /** Capture jointe au message du salon des admins. */
  app.get("/internal/discord/reports/:id/image", async (req: FastifyRequest, reply) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [r] = await db.select({ image: reports.image }).from(reports).where(eq(reports.id, id));
    if (!r?.image) throw notFound("Image introuvable.");
    return reply.type("image/webp").send(r.image);
  });

  app.post("/internal/discord/reports/:id/published", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({ channelId: snowflake, messageId: snowflake, changedAt: z.iso.datetime({ offset: true }) }), req.body);
    await db.update(reports).set({ discordChannelId: body.channelId, discordMessageId: body.messageId, discordSyncedAt: new Date(body.changedAt) }).where(eq(reports.id, id));
    return { ok: true };
  });

  /* ----- Alertes de surveillance (bot tombé, sauvegarde en retard) dans le salon des admins ----- */

  /** Alertes pas encore postées, la plus ancienne d'abord : le bot les poste dans le salon des signalements quand il répond. */
  app.get("/internal/discord/site-alerts/outbox", async () => {
    const ch = await reportsChannel(db);
    return { alerts: ch ? await pendingSiteAlerts(db, ch.channelId) : [] };
  });

  app.post("/internal/discord/site-alerts/:id/posted", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.coerce.number().int().positive() }), req.params);
    await markSiteAlertPosted(db, id, ctx.now?.() ?? new Date());
    return { ok: true };
  });

  /* ----- Commandes d'artisanat dans leur salon (lot F) ----- */

  /** Commandes à publier ou mettre à jour (en cours, ou faites depuis moins de 2 jours). */
  app.get("/internal/discord/orders/outbox", async () => {
    const rows = await db.select({ id: craftOrders.id }).from(craftOrders).innerJoin(groups, eq(groups.id, craftOrders.groupId))
      .where(and(
        isNotNull(groups.ordersChannelId),
        or(isNull(craftOrders.discordSyncedAt), sql`${craftOrders.discordSyncedAt} < date_trunc('milliseconds', ${craftOrders.discordChangedAt})`, sql`${craftOrders.discordChannelId} IS DISTINCT FROM ${groups.ordersChannelId}`),
        or(ne(craftOrders.status, "done"), gt(craftOrders.doneAt, new Date(Date.now() - 2 * 86400e3))),
      )).orderBy(asc(craftOrders.discordChangedAt)).limit(20);
    const orders = [];
    for (const r of rows) { const v = await orderDiscordView(db, g => siteForGame(cfg, g).origin, r.id); if (v) orders.push(v); }
    return { orders };
  });

  app.post("/internal/discord/orders/:id/published", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({ channelId: snowflake, messageId: snowflake, changedAt: z.iso.datetime({ offset: true }) }), req.body);
    await db.update(craftOrders).set({ discordChannelId: body.channelId, discordMessageId: body.messageId, discordSyncedAt: new Date(body.changedAt) }).where(eq(craftOrders.id, id));
    return { ok: true };
  });

  /** « Je m'en charge » depuis Discord : un membre du groupe avec son compte lié. */
  app.post("/internal/discord/orders/:id/take", async (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({ discordUserId: snowflake }), req.body);
    const [o] = await db.select().from(craftOrders).where(eq(craftOrders.id, id));
    if (!o) throw notFound("Cette commande n'existe plus.");
    const { user, role } = await linkedMember(body.discordUserId, o.groupId);
    if (!user) throw forbidden("Lie d'abord ton compte Discord au site (Compte & sécurité) pour prendre une commande.");
    if (!role) throw forbidden("Tu n'es pas membre de cette guilde.");
    if (o.requesterId === user.id) throw badRequest("C'est ta propre commande.");
    if (o.status !== "open") throw badRequest(o.status === "taken" ? "Quelqu'un s'en charge déjà." : "Cette commande est déjà faite.");
    await db.update(craftOrders).set({ status: "taken", takerId: user.id, takenAt: new Date(), discordChangedAt: new Date() })
      .where(and(eq(craftOrders.id, id), eq(craftOrders.status, "open")));
    bus.group({ t: "group", g: o.groupId });
    return { view: await orderDiscordView(db, g => siteForGame(cfg, g).origin, id) };
  });

  /* ----- Inscription depuis un bouton ----- */

  app.get("/internal/discord/raids/:raidId/view", async (req: FastifyRequest) => view(parse(raidParam, req.params).raidId));

  /** Ce que le joueur peut choisir : ses persos (compte lié et membre) ou classe + spé (inscription libre). */
  app.get("/internal/discord/raids/:raidId/choices", async (req: FastifyRequest) => {
    const { raidId } = parse(raidParam, req.params);
    const { discordUserId } = parse(z.object({ discordUserId: snowflake }), req.query);
    const { group } = await loadRaid(raidId);
    const { user, role } = await linkedMember(discordUserId, group.id);
    const [current] = await db.select({ status: raidSignups.status, characterId: raidSignups.characterId, cls: raidSignups.cls, spec: raidSignups.spec }).from(raidSignups)
      .where(and(eq(raidSignups.raidId, raidId), user && role ? eq(raidSignups.userId, user.id) : eq(raidSignups.discordUserId, discordUserId)));
    if (!user || !role) return { mode: "guest" as const, linked: !!user, current: current ?? null, game: group.game, lang: group.lang };
    // Persos rangés dans ce groupe (main en tête), puis ceux sans groupe (s'inscrire les y range) ; pas ceux d'un autre groupe
    // Persos du jeu du groupe seulement (un compte peut avoir des persos de Forever et de Retail)
    const all = await db.select({ id: characters.id, name: characters.name, cls: characters.cls, spec1: characters.spec1, spec2: characters.spec2, isMain: groupCharacters.isMain, groupId: groupCharacters.groupId })
      .from(characters)
      .leftJoin(groupCharacters, eq(groupCharacters.characterId, characters.id))
      .where(and(eq(characters.userId, user.id), eq(characters.game, group.game))).orderBy(asc(characters.sortOrder));
    const here = all.filter(c => c.groupId === group.id).sort((a, b) => Number(!!b.isMain) - Number(!!a.isMain));
    const chars = [...here, ...all.filter(c => !c.groupId)].map(({ isMain: _, groupId: __, ...c }) => c);
    return {
      mode: "member" as const, linked: true, current: current ?? null, game: group.game, lang: group.lang,
      characters: chars.filter(c => c.cls).map(c => ({
        ...c, specs: specsOf(group.game, c.cls).map(name => ({ name, role: roleOf(name) ?? "DPS" })),
      })),
    };
  });

  app.post("/internal/discord/raids/:raidId/signup", async (req: FastifyRequest) => {
    const { raidId } = parse(raidParam, req.params);
    const body = parse(z.object({
      discordUserId: snowflake, discordName: z.string().trim().min(1).max(64),
      status: z.enum(SIGNUP_STATUSES), characterId: z.uuid().nullable().optional(), cls: z.string().max(20).optional(), spec: z.string().max(20).optional(),
    }), req.body);
    const { raid, group } = await loadRaid(raidId);
    if (raid.scheduledAt && raid.scheduledAt.getTime() < Date.now() - KEEP_AFTER_MS) throw badRequest("Les inscriptions de ce raid sont closes.");
    const { user, role } = await linkedMember(body.discordUserId, group.id);
    if (user && role) {
      await signUpSiteUser(db, raidId, user, { status: body.status, characterId: body.characterId ?? null, spec: body.spec });
      // Une éventuelle inscription libre faite avant la liaison du compte est remplacée
      await db.delete(raidSignups).where(and(eq(raidSignups.raidId, raidId), eq(raidSignups.discordUserId, body.discordUserId), isNull(raidSignups.userId)));
    } else {
      await signUpDiscordGuest(db, raidId, { discordUserId: body.discordUserId, displayName: body.discordName }, { status: body.status, cls: body.cls, spec: body.spec });
    }
    return view(raidId);
  });

  app.delete("/internal/discord/raids/:raidId/signup/:discordUserId", async (req: FastifyRequest) => {
    const { raidId, discordUserId } = parse(raidParam.extend({ discordUserId: snowflake }), req.params);
    const { group } = await loadRaid(raidId);
    const { user, role } = await linkedMember(discordUserId, group.id);
    await db.delete(raidSignups).where(and(eq(raidSignups.raidId, raidId),
      user && role ? eq(raidSignups.userId, user.id) : and(eq(raidSignups.discordUserId, discordUserId), isNull(raidSignups.userId))));
    await touchRaid(db, raidId);
    return view(raidId);
  });

  feedbackRoutes(app, db, cfg);
  outingRoutes(app, db, cfg, { linkedMember, groupForChannel });
  pollRoutes(app, db, cfg, { linkedMember, groupForChannel, raidView: view });
  questRoutes(app, db, cfg, { linkedMember, groupForChannel });
  logsRoutes(app, db, cfg, { linkedMember, groupForChannel }, ctx);
  guildAnnounceRoutes(app, ctx);
  bankNoticeRoutes(app, ctx);
  return app;
}

export type InternalApp = FastifyInstance;
