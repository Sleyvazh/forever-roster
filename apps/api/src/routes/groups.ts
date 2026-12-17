import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { applyUserAbsences } from "../lib/absences";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { GEAR_SLOTS, gearStats, MAX_LEVEL, PROFESSION_SKILL_LINES, roleOf, type SignupStatus } from "@forever/game-data";
import { currentLines } from "../lib/professions";
import { auditEvents, characterRecipes, characters, craftOrders, gameGuilds, gameItems, gameRecipes, groupCharacters, groupInvites, groupMembers, groups, outings, raids, raidSignups, users } from "../db/schema";
import { assignCharacter, setMain, unassignCharacter } from "../lib/group-characters";
import { audit } from "../lib/audit";
import { cancelOpenRequests } from "../lib/bank-requests";
import { linkCode, randomToken, sha256 } from "../lib/crypto";
import { membership, outranks, requireRole } from "../lib/groups";
import { goldHeld } from "../lib/tavern-gold";
import { guildFicheMatches, levelLocks } from "../lib/fiche-levels";
import { giveFiche, givePreview } from "../lib/fiche-transfer";
import { foreverGroup } from "../lib/guild";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/http";
import { currentUser, requireAuth } from "../lib/session";
import { toApi } from "./characters";
import { itemsById, likeContains, type ItemSummary } from "./gamedata";
import { dropSignupsInGroup, retireAnnouncements } from "../lib/signups";
import { releaseRaidChannels } from "../lib/raid-channels";
import { retireOrderMessages } from "../lib/orders";
import { dropOutingSignups, mayCreate, retireOutingMessages } from "../lib/outings";
import { movePolls, pollCounts, retirePollMessages } from "../lib/polls";
import { moveBets, retireBetMessages } from "../lib/bets-discord";
import { bus, charsChanged } from "../lib/events";
import { siteForGame, siteOf } from "../lib/site";
import { feedbackSummary } from "./group-feedback";
import { reqLang } from "../lib/i18n";
import { deleteGroup, removePlaceholderAs } from "../lib/placeholders";

const MAX_GROUPS_PER_USER = 20;
const gid = z.object({ id: z.uuid() });

/** Invitation encore valable : non révoquée, pas expirée, pas épuisée. */
const liveInviteOf = (raw: string) => and(
  eq(groupInvites.tokenHash, sha256(raw)), isNull(groupInvites.revokedAt),
  gt(groupInvites.expiresAt, new Date()), lt(groupInvites.uses, groupInvites.maxUses),
);
const inviteToken = z.object({ token: z.string().min(20).max(100) });

/**
 * Aperçu d'une invitation, sans connexion (page Bienvenue) : le lien nomme la guilde avant la création du compte.
 * Le jeton (secret, dans le fragment du lien) suffit : nom de la guilde, nombre de membres, qui invite, guilde du jeu liée.
 */
export async function groupPublicRoutes(app: FastifyInstance) {
  const { db, cfg } = app.ctx;
  app.post("/invites/preview", { config: { rateLimit: { max: 30, timeWindow: "15 minutes" } } }, async (req) => {
    const { token } = parse(inviteToken, req.body);
    const [row] = await db.select({ groupId: groups.id, name: groups.name, game: groups.game, by: users.displayName,
      members: sql<number>`(select count(*)::int from group_members gm where gm.group_id = ${groups.id})` })
      .from(groupInvites).innerJoin(groups, eq(groups.id, groupInvites.groupId)).leftJoin(users, eq(users.id, groupInvites.createdBy))
      .where(liveInviteOf(token));
    if (!row) throw notFound("Cette invitation n'est plus valable.");
    const [gg] = await db.select({ faction: gameGuilds.faction, realm: gameGuilds.realm }).from(gameGuilds).where(eq(gameGuilds.groupId, row.groupId));
    const site = siteForGame(cfg, row.game);
    return {
      group: { id: row.groupId, name: row.name, members: row.members, faction: gg?.faction || null, realm: gg?.realm || null },
      by: row.by ?? null, site: { game: site.game, name: site.name, origin: site.origin },
    };
  });
}

export async function groupRoutes(app: FastifyInstance) {
  const { db, cfg } = app.ctx;
  app.addHook("preHandler", requireAuth);

  /**
   * Mes groupes, pour leurs cartes : membres, raids à venir et le prochain (avec ma réponse),
   * roster par rôle (spé principale du main de chaque joueur), salon Discord lié ou non.
   */
  app.get("/", async (req) => {
    const u = currentUser(req);
    const rows = await db.select({
      id: groups.id, name: groups.name, role: groupMembers.role, discordLinked: sql<boolean>`${groups.discordChannelId} is not null`,
      members: sql<number>`(select count(*)::int from group_members gm where gm.group_id = ${groups.id})`,
    }).from(groupMembers).innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, u.id), eq(groups.game, siteOf(cfg, req).game))).orderBy(asc(groups.name));
    const ids = rows.map(r => r.id);
    if (!ids.length) return { groups: [] };

    const upcoming = await db.select({ id: raids.id, groupId: raids.groupId, name: raids.name, scheduledAt: raids.scheduledAt }).from(raids)
      .where(and(inArray(raids.groupId, ids), gt(raids.scheduledAt, new Date(Date.now() - 3 * 3600_000))))
      .orderBy(asc(raids.scheduledAt));
    const next = new Map<string, (typeof upcoming)[number]>();
    for (const r of upcoming) if (!next.has(r.groupId)) next.set(r.groupId, r);
    const nextIds = [...next.values()].map(r => r.id);
    const signups = nextIds.length ? await db.select({ raidId: raidSignups.raidId, userId: raidSignups.userId, status: raidSignups.status })
      .from(raidSignups).where(inArray(raidSignups.raidId, nextIds)) : [];
    const COMING: SignupStatus[] = ["present", "late"];

    const specs = await db.select({ groupId: groupCharacters.groupId, spec: characters.spec1 }).from(characters)
      .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.isMain, true)))
      .where(and(inArray(groupCharacters.groupId, ids), sql`${characters.spec1} <> ''`));

    return { groups: rows.map(g => {
      const n = next.get(g.id);
      const rs = n ? signups.filter(s => s.raidId === n.id) : [];
      const roles = { tank: 0, heal: 0, dps: 0 };
      for (const s of specs) if (s.groupId === g.id) { const r = roleOf(s.spec); if (r === "Tank") roles.tank++; else if (r === "Heal") roles.heal++; else roles.dps++; }
      return {
        ...g,
        upcoming: upcoming.filter(r => r.groupId === g.id).length,
        nextRaid: n ? { id: n.id, name: n.name, scheduledAt: n.scheduledAt, coming: rs.filter(s => COMING.includes(s.status)).length, mine: rs.find(s => s.userId === u.id)?.status ?? null } : null,
        roles,
      };
    }) };
  });

  app.post("/", async (req, reply) => {
    const u = currentUser(req);
    const { name } = parse(z.object({ name: z.string().trim().min(2).max(48) }), req.body);
    const game = siteOf(cfg, req).game;
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(groupMembers).innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, u.id), eq(groups.game, game))) as [{ n: number }];
    if (n >= MAX_GROUPS_PER_USER) throw badRequest("Limite de {v} guildes atteinte.", { v: MAX_GROUPS_PER_USER });
    const g = await db.transaction(async tx => {
      // Langue du bot Discord : celle de la page où la guilde est créée (réglable dans Administration → Discord)
      const [g] = await tx.insert(groups).values({ name, game, lang: reqLang(req) }).returning();
      await tx.insert(groupMembers).values({ groupId: g!.id, userId: u.id, role: "owner" });
      return g!;
    });
    await audit(db, req, "group_created", { userId: u.id, groupId: g.id });
    await bus.membership(db, u.id);
    return reply.code(201).send({ group: { id: g.id, name: g.name, role: "owner" } });
  });

  app.get("/:id", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const role = await membership(db, id, u.id);
    const [g] = await db.select().from(groups).where(eq(groups.id, id));
    const members = await db.select({
      userId: users.id, displayName: users.displayName, battletag: users.battletag, avatarId: users.avatarId, placeholder: users.placeholder, role: groupMembers.role, banker: groupMembers.banker, bookmaker: groupMembers.bookmaker, joinedAt: groupMembers.joinedAt,
    }).from(groupMembers).innerJoin(users, eq(users.id, groupMembers.userId))
      .where(eq(groupMembers.groupId, id)).orderBy(asc(groupMembers.joinedAt));
    // game : un groupe de l'autre jeu ouvert sur cette adresse renvoie vers son site
    const site = siteForGame(cfg, g!.game);
    // Chef et officiers : avis Discord suivis par le groupe (pastille de l'onglet Administration)
    const feedback = role === "member" ? null : await feedbackSummary(db, u.id, id);
    // Salons liés : leur nom seulement (Administration → Discord), jamais leurs identifiants
    const channels = {
      discordLinked: !!g!.discordChannelId, discordChannelName: g!.discordChannelId ? g!.discordChannelName : null,
      ordersLinked: !!g!.ordersChannelId, ordersChannelName: g!.ordersChannelId ? g!.ordersChannelName : null,
      outingsLinked: !!g!.outingsChannelId, outingsChannelName: g!.outingsChannelId ? g!.outingsChannelName : null,
      pollsLinked: !!g!.pollsChannelId, pollsChannelName: g!.pollsChannelId ? g!.pollsChannelName : null,
      betsLinked: !!g!.betsChannelId, betsChannelName: g!.betsChannelId ? g!.betsChannelName : null,
    };
    // Qui crée les raids et les sorties (réglage des officiers), et si ce joueur le peut
    const creators = {
      raids: g!.raidCreators, outings: g!.outingCreators, polls: g!.pollCreators,
      canCreateRaid: mayCreate(g!.raidCreators, role), canCreateOuting: mayCreate(g!.outingCreators, role), canCreatePoll: mayCreate(g!.pollCreators, role),
    };
    // Sondages ouverts, et ceux où il n'a pas répondu (pastille de l'onglet Sondages)
    const pollsInfo = await pollCounts(db, g!.id, u.id);
    return { group: { id: g!.id, name: g!.name, game: g!.game, lang: g!.lang, site: { name: site.name, origin: site.origin }, ...channels, creators, polls: pollsInfo, tavernEnabled: g!.tavernEnabled,
      // Paris de la Taverne : je crée, ferme et tranche les paris (officier, propriétaire ou bookmaker nommé)
      canBet: g!.tavernEnabled && (role !== "member" || members.some(m => m.userId === u.id && m.bookmaker)),
      // Paris en or (17/12/2026) : le caissier (s'il est encore membre) et l'or que tient la caisse (fenêtre de suppression)
      goldCashierId: g!.goldCashierUserId && members.some(m => m.userId === g!.goldCashierUserId) ? g!.goldCashierUserId : null,
      goldHeld: role === "member" ? 0 : await goldHeld(db, g!.id) }, role, banker: members.some(m => m.userId === u.id && m.banker), members, feedback };
  });

  /** Langue du bot Discord pour la guilde (annonces, réponses, messages privés des joueurs sans langue choisie). */
  app.put("/:id/lang", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { lang } = parse(z.object({ lang: z.enum(["fr", "en"]) }), req.body);
    await db.update(groups).set({ lang }).where(eq(groups.id, id));
    await audit(db, req, "group_lang", { userId: u.id, groupId: id, meta: { lang } });
    bus.group({ t: "group", g: id });
    // Annonces déjà publiées (raids, sorties, commandes) : redessinées dans la nouvelle langue
    const now = new Date();
    await db.update(raids).set({ discordChangedAt: now }).where(eq(raids.groupId, id));
    await db.update(outings).set({ discordChangedAt: now }).where(eq(outings.groupId, id));
    await db.update(craftOrders).set({ discordChangedAt: now }).where(eq(craftOrders.groupId, id));
    return { lang };
  });

  /** Qui peut créer les raids (site et /raid), les sorties (site et /sortie) et les sondages (site, /sondage et /dispos) : les officiers, ou tous les membres. */
  app.put("/:id/creators", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const who = z.enum(["officers", "members"]);
    const body = parse(z.object({ raids: who.optional(), outings: who.optional(), polls: who.optional() }), req.body);
    const [g] = await db.update(groups).set({
      ...(body.raids && { raidCreators: body.raids }), ...(body.outings && { outingCreators: body.outings }), ...(body.polls && { pollCreators: body.polls }),
    }).where(eq(groups.id, id)).returning({ raids: groups.raidCreators, outings: groups.outingCreators, polls: groups.pollCreators });
    await audit(db, req, "group_creators", { userId: u.id, groupId: id, meta: { ...body } });
    bus.group({ t: "group", g: id });
    bus.group({ t: "outings", g: id });
    bus.group({ t: "polls", g: id });
    return { creators: g };
  });

  app.patch("/:id", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { name } = parse(z.object({ name: z.string().trim().min(2).max(48) }), req.body);
    const [before] = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, id));
    if (before && before.name !== name) {
      await db.update(groups).set({ name }).where(eq(groups.id, id));
      await audit(db, req, "group_renamed", { userId: u.id, groupId: id, meta: { from: before.name, to: name } });
    bus.group({ t: "group", g: id });
    }
    return { ok: true, name };
  });

  app.delete("/:id", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "owner");
    await retireAnnouncements(db, id, { all: true });
    await retireOrderMessages(db, id);
    await retireOutingMessages(db, id, { all: true });
    await retirePollMessages(db, id);
    await retireBetMessages(db, id);
    // Avec elle, ses comptes sans connexion qui ne sont dans aucune autre guilde (lib/placeholders.ts)
    const members = await deleteGroup(db, id);
    for (const m of members) await bus.membership(db, m);
    return { ok: true };
  });

  /** Persos que les membres font jouer dans le groupe (main de chacun marqué), en lecture, pour composer les raids. */
  app.get("/:id/characters", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await membership(db, id, u.id);
    const rows = await db.select({ c: characters, owner: users.displayName, isMain: groupCharacters.isMain }).from(characters)
      .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, id)))
      .innerJoin(groupMembers, and(eq(groupMembers.userId, characters.userId), eq(groupMembers.groupId, id)))
      .innerJoin(users, eq(users.id, characters.userId))
      .orderBy(asc(users.displayName), asc(characters.sortOrder));
    // Progression d'équipement (survol dans la compo) : niveaux d'objet des pièces équipées
    const ids = [...new Set(rows.flatMap(r => GEAR_SLOTS.map(s => r.c.gear[s]?.curId).filter((v): v is number => !!v)))];
    const levels = ids.length
      ? new Map((await db.select({ id: gameItems.id, lvl: gameItems.itemLevel }).from(gameItems).where(inArray(gameItems.id, ids))).map(x => [x.id, x.lvl]))
      : new Map<number, number>();
    // Niveau verrouillé (fiche-levels.ts) : relevé en jeu, ou fixé par un officier ; « Corriger le niveau » pour les officiers
    const locks = await levelLocks(db, rows.map(r => ({ id: r.c.id, groupId: id, levelFixedBy: r.c.levelFixedBy, levelFixedAt: r.c.levelFixedAt })));
    const [gg] = await db.select({ at: gameGuilds.rosterAt }).from(gameGuilds).where(eq(gameGuilds.groupId, id));
    return {
      characters: rows.map(r => ({ ...toApi(r.c), owner: r.owner, isMain: r.isMain, gearStats: gearStats(r.c.gear, GEAR_SLOTS, id => levels.get(id)), levelLock: locks.get(r.c.id) ?? null })),
      // Guilde liée au jeu (liste de guilde reçue) : le niveau des fiches peut y être relevé
      gameLinked: !!gg?.at,
    };
  });

  /**
   * Ajoute ou retire un perso du groupe, ou en fait le main de son joueur. Le joueur gère ses persos ;
   * un officier peut corriger le main ou retirer un perso d'un autre membre (noté au journal du groupe).
   */
  app.put("/:id/characters/:characterId", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), characterId: z.uuid() }), req.params);
    const body = parse(z.object({ assigned: z.boolean(), main: z.boolean().optional() }), req.body);
    const myRole = await membership(db, p.id, u.id);
    const [c] = await db.select({ id: characters.id, name: characters.name, userId: characters.userId }).from(characters).where(eq(characters.id, p.characterId));
    if (!c) throw notFound("Personnage introuvable.");
    const mine = c.userId === u.id;
    if (!mine) {
      // Le perso d'un autre : seulement un officier, sur un membre du groupe, et jamais pour l'ajouter
      const theirs = await membership(db, p.id, c.userId).catch(() => null);
      if (!theirs) throw notFound("Personnage introuvable.");
      if (myRole === "member") throw forbidden("Seuls les officiers modifient les persos des autres membres.");
      if (theirs === "owner" && myRole !== "owner") throw forbidden("Tu ne peux pas modifier les persos du propriétaire de la guilde.");
    }
    const [current] = await db.select().from(groupCharacters)
      .where(and(eq(groupCharacters.groupId, p.id), eq(groupCharacters.characterId, c.id)));
    if (body.assigned) {
      if (!current && !mine) throw forbidden("Seul le joueur ajoute ses persos à la guilde.");
      await db.transaction(async tx => {
        if (!current) await assignCharacter(tx, p.id, c.id, c.userId, body.main === true);
        else if (body.main === true && !current.isMain) await setMain(tx, p.id, c.id, c.userId);
      });
    } else if (current) {
      await db.transaction(tx => unassignCharacter(tx, p.id, c.id, c.userId));
    }
    if (!mine && (current || body.assigned)) {
      await audit(db, req, "group_character_changed", { userId: u.id, groupId: p.id, meta: { target: c.userId, character: c.name, change: body.assigned ? "main" : "removed" } });
    }
    bus.group({ t: "chars", g: p.id });
    return { ok: true };
  });

  /**
   * Niveau d'une fiche introuvable dans la liste du jeu (fiche-levels.ts), fixé par un officier (Forever) : le joueur ne
   * le change plus ; DELETE lui rend la main. Mêmes droits que les autres modifications des persos d'un membre ; refusé
   * quand la liste du jeu connaît le perso (son niveau suit le jeu). Noté au journal de la guilde.
   */
  const fixLevel = async (req: FastifyRequest, level: number | null) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), characterId: z.uuid() }), req.params);
    const myRole = await membership(db, p.id, u.id);
    await foreverGroup(db, p.id);
    if (myRole === "member") throw forbidden("Seuls les officiers corrigent le niveau des persos.");
    const [c] = await db.select({ c: characters }).from(characters)
      .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, p.id)))
      .where(eq(characters.id, p.characterId));
    if (!c) throw notFound("Personnage introuvable.");
    const ch = c.c;
    const theirs = await membership(db, p.id, ch.userId).catch(() => null);
    if (!theirs) throw notFound("Personnage introuvable.");
    if (theirs === "owner" && myRole !== "owner" && ch.userId !== u.id) throw forbidden("Tu ne peux pas modifier les persos du propriétaire de la guilde.");
    const m = (await guildFicheMatches(db, p.id)).matches.get(ch.id);
    if (m) throw conflict("{name} est dans la liste de guilde du jeu ({name2}) : son niveau suit le jeu.", { name: ch.name, name2: m.member.name });
    if (level === null) {
      if (!ch.levelFixedBy) return { ok: true };
      await db.update(characters).set({ levelFixedBy: null, levelFixedAt: null, updatedAt: new Date() }).where(eq(characters.id, ch.id));
      await audit(db, req, "character_level_released", { userId: u.id, groupId: p.id, meta: { target: ch.userId, character: ch.name } });
    } else {
      await db.update(characters).set({ level, levelFixedBy: u.id, levelFixedAt: new Date(), levelSyncedAt: null, updatedAt: new Date() }).where(eq(characters.id, ch.id));
      await audit(db, req, "character_level_fixed", { userId: u.id, groupId: p.id, meta: { target: ch.userId, character: ch.name, from: ch.level, to: level } });
    }
    await charsChanged(db, ch.userId);
    return { ok: true };
  };
  app.put("/:id/characters/:characterId/level", async (req) => {
    const { level } = parse(z.object({ level: z.int().min(1).max(MAX_LEVEL) }), req.body);
    return fixLevel(req, level);
  });
  app.delete("/:id/characters/:characterId/level", async (req) => fixLevel(req, null));

  /**
   * « Donner la fiche à… » (Forever, 8/11, lib/fiche-transfer.ts) : la fiche rangée dans la guilde passe sur le compte d'un
   * autre membre, par son joueur ou par un officier. GET : les inscriptions à venir qui la suivront (pour le dialogue).
   */
  app.get("/:id/characters/:characterId/give", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), characterId: z.uuid() }), req.params);
    return givePreview(db, p.id, p.characterId, u, app.ctx.now?.() ?? new Date());
  });
  app.post("/:id/characters/:characterId/give", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), characterId: z.uuid() }), req.params);
    const { to } = parse(z.object({ to: z.uuid() }), req.body);
    const r = await giveFiche(db, p.id, p.characterId, to, u, { now: app.ctx.now?.() ?? new Date(), origin: siteOf(cfg, req).origin });
    await audit(db, req, "character_given", {
      userId: u.id, groupId: p.id, meta: { character: r.character.name, from: r.from, fromName: r.fromName, target: r.to.id, targetName: r.to.displayName, moved: r.moved.length, dropped: r.dropped.length },
    });
    bus.group({ t: "chars", g: p.id });
    bus.group({ t: "guild", g: p.id });
    bus.group({ t: "outings", g: p.id });
    await charsChanged(db, r.from);
    await charsChanged(db, r.to.id);
    return { ok: true, to: r.to.displayName, moved: r.moved, dropped: r.dropped };
  });

  /** « Qui crafte quoi ? » : patrons connus et recherchés par les persos du groupe. */
  app.get("/:id/crafters", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const { q, profession } = parse(z.object({
      q: z.string().trim().max(60).optional(),
      profession: z.enum(Object.keys(PROFESSION_SKILL_LINES) as [string, ...string[]]).optional(),
    }), req.query);
    await membership(db, id, u.id);
    const filters = [
      ...(q && q.length >= 2 ? [or(ilike(gameRecipes.name, likeContains(q)), ilike(gameItems.name, likeContains(q)))] : []),
      ...(profession ? [eq(gameRecipes.skillLine, PROFESSION_SKILL_LINES[profession]!)] : []),
    ];
    const rows = await db.select({
      spellId: gameRecipes.spellId, name: gameRecipes.name, skillLine: gameRecipes.skillLine, reqSkill: gameRecipes.reqSkill,
      itemId: gameRecipes.createdItemId, itemName: gameItems.name, quality: gameItems.quality, enchant: gameRecipes.enchant,
      status: characterRecipes.status, characterId: characters.id, character: characters.name, owner: users.displayName,
      professions: characters.professions,
    }).from(characterRecipes)
      .innerJoin(characters, eq(characters.id, characterRecipes.characterId))
      .innerJoin(groupMembers, and(eq(groupMembers.userId, characters.userId), eq(groupMembers.groupId, id)))
      .innerJoin(users, eq(users.id, characters.userId))
      .innerJoin(gameRecipes, eq(gameRecipes.spellId, characterRecipes.spellId))
      .leftJoin(gameItems, eq(gameItems.id, gameRecipes.createdItemId))
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(asc(gameRecipes.name), asc(characters.name))
      .limit(2000);

    type Who = { characterId: string; name: string; owner: string };
    const byRecipe = new Map<number, { spellId: number; name: string; skillLine: number; reqSkill: number; item: ItemSummary | { id: number; name: string; quality: number } | null; enchant: string | null; known: Who[]; wanted: Who[] }>();
    for (const r of rows) {
      // Seulement les métiers actuels du perso (un patron d'un métier abandonné ne compte plus)
      if (!currentLines(r.professions).has(r.skillLine)) continue;
      let e = byRecipe.get(r.spellId);
      if (!e) {
        e = { spellId: r.spellId, name: r.name, skillLine: r.skillLine, reqSkill: r.reqSkill, enchant: r.enchant, known: [], wanted: [],
          item: r.itemId && r.itemName ? { id: r.itemId, name: r.itemName, quality: r.quality ?? 1 } : null };
        byRecipe.set(r.spellId, e);
      }
      e[r.status].push({ characterId: r.characterId, name: r.character, owner: r.owner });
    }
    const recipes = [...byRecipe.values()];
    // Infobulle complète des objets fabriqués affichés
    const page = recipes.slice(0, 150);
    const full = await itemsById(db, page.flatMap(r => (r.item ? [r.item.id] : [])));
    for (const r of page) if (r.item && full[r.item.id]) r.item = full[r.item.id]!;
    return { recipes: page, total: recipes.length };
  });

  /* ----- Discord ----- */

  /** Code à usage unique (30 min) à taper avec /forever-lier dans le salon Discord choisi. */
  app.post("/:id/discord/code", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { code, hash, expiresAt } = linkCode();
    await db.update(groups).set({ discordLinkCodeHash: hash, discordLinkCodeExpiresAt: expiresAt }).where(eq(groups.id, id));
    return { code, expiresAt };
  });

  /** Salon des commandes d'artisanat (lot F) : même principe, code à taper avec /forever-lier dans le salon voulu. */
  app.post("/:id/discord/orders-code", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { code, hash, expiresAt } = linkCode();
    await db.update(groups).set({ ordersLinkCodeHash: hash, ordersLinkCodeExpiresAt: expiresAt }).where(eq(groups.id, id));
    return { code, expiresAt };
  });

  /** Salon des sorties donjon (Forever) : même principe ; sans lui, les sorties vont dans le salon du groupe. */
  app.post("/:id/discord/outings-code", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const [g] = await db.select({ game: groups.game }).from(groups).where(eq(groups.id, id));
    if (g?.game !== "forever") throw badRequest("Les sorties donjon sont pour WoW Forever.");
    const { code, hash, expiresAt } = linkCode();
    await db.update(groups).set({ outingsLinkCodeHash: hash, outingsLinkCodeExpiresAt: expiresAt }).where(eq(groups.id, id));
    return { code, expiresAt };
  });

  app.delete("/:id/discord/outings", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    await db.update(groups).set({ outingsGuildId: null, outingsChannelId: null, outingsChannelName: null, outingsLinkCodeHash: null, outingsLinkCodeExpiresAt: null }).where(eq(groups.id, id));
    // Les annonces repartent dans le salon du groupe
    await retireOutingMessages(db, id);
    await audit(db, req, "group_outings_unlinked", { userId: u.id, groupId: id });
    bus.group({ t: "group", g: id });
    return { ok: true };
  });

  /**
   * Salon des sondages (Forever et Roster, demande de Flo du 27/11/2026) : même principe ; tous les sondages y vont. Sans
   * lui, un sondage va dans le salon où /sondage a été tapé, ou dans celui des raids s'il est posé sur le site.
   */
  app.post("/:id/discord/polls-code", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { code, hash, expiresAt } = linkCode();
    await db.update(groups).set({ pollsLinkCodeHash: hash, pollsLinkCodeExpiresAt: expiresAt }).where(eq(groups.id, id));
    return { code, expiresAt };
  });

  app.delete("/:id/discord/polls", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    await db.update(groups).set({ pollsGuildId: null, pollsChannelId: null, pollsChannelName: null, pollsLinkCodeHash: null, pollsLinkCodeExpiresAt: null }).where(eq(groups.id, id));
    // Les sondages ouverts repartent dans le salon des raids (sinon : site seulement)
    await movePolls(db, id);
    await audit(db, req, "group_polls_unlinked", { userId: u.id, groupId: id });
    bus.group({ t: "group", g: id });
    bus.group({ t: "polls", g: id });
    return { ok: true };
  });

  /** Salon des paris de la Taverne (17/12/2026) : même principe ; sans lui, les paris restent sur le site. */
  app.post("/:id/discord/bets-code", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { code, hash, expiresAt } = linkCode();
    await db.update(groups).set({ betsLinkCodeHash: hash, betsLinkCodeExpiresAt: expiresAt }).where(eq(groups.id, id));
    return { code, expiresAt };
  });

  app.delete("/:id/discord/bets", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    await db.update(groups).set({ betsGuildId: null, betsChannelId: null, betsChannelName: null, betsLinkCodeHash: null, betsLinkCodeExpiresAt: null }).where(eq(groups.id, id));
    // Les messages des paris en cours sont effacés (sans salon des paris : site seulement)
    await moveBets(db, id);
    await audit(db, req, "group_bets_unlinked", { userId: u.id, groupId: id });
    bus.group({ t: "group", g: id });
    return { ok: true };
  });

  app.delete("/:id/discord/orders", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    await db.update(groups).set({ ordersGuildId: null, ordersChannelId: null, ordersChannelName: null, ordersLinkCodeHash: null, ordersLinkCodeExpiresAt: null }).where(eq(groups.id, id));
    await retireOrderMessages(db, id);
    await audit(db, req, "group_orders_unlinked", { userId: u.id, groupId: id });
    bus.group({ t: "group", g: id });
    return { ok: true };
  });

  app.delete("/:id/discord", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    await db.update(groups).set({ discordGuildId: null, discordChannelId: null, discordChannelName: null, discordLinkCodeHash: null, discordLinkCodeExpiresAt: null }).where(eq(groups.id, id));
    // Sans #raids, plus de salon par raid : ils sont supprimés
    await releaseRaidChannels(db, { groupId: id });
    await retireAnnouncements(db, id);
    await retireOutingMessages(db, id);
    await audit(db, req, "group_discord_unlinked", { userId: u.id, groupId: id });
    bus.group({ t: "group", g: id });
    return { ok: true };
  });

  /* ----- Membres ----- */

  /** Un compte sans connexion ne peut être ni officier, ni banquier, ni bookmaker : il n'a aucun moyen d'agir sur le site. */
  async function refusePlaceholder(userId: string, what: "officier" | "banquier" | "bookmaker" | "caissier") {
    const [t] = await db.select({ placeholder: users.placeholder }).from(users).where(eq(users.id, userId));
    if (!t?.placeholder) return;
    throw badRequest(what === "officier" ? "Un joueur sans compte ne peut pas être officier."
      : what === "banquier" ? "Un joueur sans compte ne peut pas être banquier."
      : what === "caissier" ? "Un joueur sans compte ne peut pas être caissier." : "Un joueur sans compte ne peut pas être bookmaker.");
  }

  app.patch("/:id/members/:userId", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const { role } = parse(z.object({ role: z.enum(["owner", "officer", "member"]) }), req.body);
    await requireRole(db, p.id, u.id, "owner");
    if (p.userId === u.id) throw badRequest("Tu ne peux pas changer ton propre rôle.");
    const target = await membership(db, p.id, p.userId);
    if (role !== "member") await refusePlaceholder(p.userId, "officier");
    await db.transaction(async tx => {
      if (role === "owner") {
        // Transfert de propriété : l'ancien propriétaire devient officier.
        await tx.update(groupMembers).set({ role: "officer" }).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, u.id)));
      }
      await tx.update(groupMembers).set({ role }).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    });
    await audit(db, req, "group_role_changed", { userId: u.id, groupId: p.id, meta: { target: p.userId, from: target, to: role } });
    bus.group({ t: "group", g: p.id });
    return { ok: true };
  });

  /**
   * Banquier (Forever) : les officiers et le propriétaire nomment ou retirent. Un banquier traite les demandes de retrait à la
   * banque comme eux (lib/bank-requests.ts), rien d'autre. Le drapeau est relu à chaque geste : le retirer ferme l'accès tout de suite.
   */
  app.put("/:id/members/:userId/banker", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const { banker } = parse(z.object({ banker: z.boolean() }), req.body);
    await requireRole(db, p.id, u.id, "officer");
    await foreverGroup(db, p.id);
    const [target] = await db.select({ banker: groupMembers.banker, displayName: users.displayName }).from(groupMembers).innerJoin(users, eq(users.id, groupMembers.userId))
      .where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    if (!target) throw notFound("Ce joueur n'est pas dans la guilde.");
    if (banker) await refusePlaceholder(p.userId, "banquier");
    if (target.banker !== banker) {
      await db.update(groupMembers).set({ banker }).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
      await audit(db, req, banker ? "banker_set" : "banker_unset", { userId: u.id, groupId: p.id, meta: { target: p.userId, name: target.displayName } });
      bus.group({ t: "group", g: p.id });
      bus.group({ t: "guild", g: p.id });
    }
    return { ok: true, banker };
  });

  /** Bookmaker (paris de la Taverne) : les officiers et le propriétaire nomment ou retirent ; relu à chaque geste. */
  app.put("/:id/members/:userId/bookmaker", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const { bookmaker } = parse(z.object({ bookmaker: z.boolean() }), req.body);
    await requireRole(db, p.id, u.id, "officer");
    const [target] = await db.select({ bookmaker: groupMembers.bookmaker, displayName: users.displayName }).from(groupMembers).innerJoin(users, eq(users.id, groupMembers.userId))
      .where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    if (!target) throw notFound("Ce joueur n'est pas dans la guilde.");
    if (bookmaker) await refusePlaceholder(p.userId, "bookmaker");
    if (target.bookmaker !== bookmaker) {
      await db.update(groupMembers).set({ bookmaker }).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
      await audit(db, req, bookmaker ? "bookmaker_set" : "bookmaker_unset", { userId: u.id, groupId: p.id, meta: { target: p.userId, name: target.displayName } });
      bus.group({ t: "group", g: p.id });
      bus.group({ t: "tavern", g: p.id });
    }
    return { ok: true, bookmaker };
  });

  /**
   * Caissier des paris en or (17/12/2026) : un seul par guilde, nommé ou retiré par les officiers et le propriétaire. Le
   * nouveau reprend la caisse telle quelle (l'ancien lui remet l'or en jeu) ; relu à chaque geste.
   */
  app.put("/:id/members/:userId/cashier", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const { cashier } = parse(z.object({ cashier: z.boolean() }), req.body);
    await requireRole(db, p.id, u.id, "officer");
    const [target] = await db.select({ displayName: users.displayName }).from(groupMembers).innerJoin(users, eq(users.id, groupMembers.userId))
      .where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    if (!target) throw notFound("Ce joueur n'est pas dans la guilde.");
    const [g] = await db.select({ c: groups.goldCashierUserId }).from(groups).where(eq(groups.id, p.id));
    if (cashier) {
      await refusePlaceholder(p.userId, "caissier");
      if (g!.c !== p.userId) {
        await db.update(groups).set({ goldCashierUserId: p.userId }).where(eq(groups.id, p.id));
        await audit(db, req, "gold_cashier_set", { userId: u.id, groupId: p.id, meta: { target: p.userId, name: target.displayName, previous: g!.c } });
      }
    } else if (g!.c === p.userId) {
      await db.update(groups).set({ goldCashierUserId: null }).where(eq(groups.id, p.id));
      await audit(db, req, "gold_cashier_unset", { userId: u.id, groupId: p.id, meta: { target: p.userId, name: target.displayName } });
    }
    bus.group({ t: "group", g: p.id });
    bus.group({ t: "tavern", g: p.id });
    return { ok: true, cashier };
  });

  app.delete("/:id/members/:userId", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const myRole = await membership(db, p.id, u.id);
    if (p.userId === u.id) {
      if (myRole === "owner") throw conflict("Transfère la propriété de la guilde ou supprime-la avant de la quitter.");
    } else {
      const target = await membership(db, p.id, p.userId);
      if (!outranks(myRole, target)) throw forbidden("Tu ne peux retirer que des membres de rang inférieur.");
    }
    // Un compte sans connexion : ses inscriptions redeviennent ✱ au lieu de disparaître
    const [ph] = await db.select({ placeholder: users.placeholder }).from(users).where(eq(users.id, p.userId));
    if (ph?.placeholder) { await removePlaceholderAs(db, req, p.id, p.userId, u, app.ctx.now?.() ?? new Date()); return { ok: true }; }
    await db.delete(groupMembers).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    const gone = await db.delete(groupCharacters).where(and(eq(groupCharacters.groupId, p.id), eq(groupCharacters.userId, p.userId))).returning();
    // Niveaux fixés par un officier de cette guilde (fiche-levels.ts) : ils ne valent plus
    if (gone.length) {
      await db.update(characters).set({ levelFixedBy: null, levelFixedAt: null, updatedAt: new Date() })
        .where(and(inArray(characters.id, gone.map(x => x.characterId)), isNotNull(characters.levelFixedBy)));
    }
    await dropSignupsInGroup(db, p.id, p.userId);
    await dropOutingSignups(db, p.id, p.userId, siteOf(cfg, req).origin);
    await cancelOpenRequests(db, p.id, p.userId, app.ctx.now?.() ?? new Date());
    await audit(db, req, p.userId === u.id ? "group_left" : "group_member_removed", { userId: u.id, groupId: p.id, meta: { target: p.userId } });
    bus.group({ t: "group", g: p.id });
    bus.group({ t: "chars", g: p.id });
    bus.group({ t: "guild", g: p.id });
    await bus.membership(db, p.userId);
    return { ok: true };
  });

  /* ----- Invitations ----- */

  app.get("/:id/invites", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const rows = await db.select({
      id: groupInvites.id, maxUses: groupInvites.maxUses, uses: groupInvites.uses, expiresAt: groupInvites.expiresAt, createdAt: groupInvites.createdAt,
    }).from(groupInvites)
      .where(and(eq(groupInvites.groupId, id), isNull(groupInvites.revokedAt), gt(groupInvites.expiresAt, new Date())))
      .orderBy(desc(groupInvites.createdAt));
    return { invites: rows };
  });

  app.post("/:id/invites", async (req, reply) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    if (!u.emailVerifiedAt && !u.battlenetId) throw forbidden("Confirme ton adresse e-mail avant d'inviter des joueurs.");
    const body = parse(z.object({ maxUses: z.int().min(1).max(100).default(10), expiresInHours: z.int().min(1).max(24 * 30).default(72) }), req.body ?? {});
    const raw = randomToken(24);
    const [inv] = await db.insert(groupInvites).values({
      groupId: id, tokenHash: sha256(raw), createdBy: u.id, maxUses: body.maxUses,
      expiresAt: new Date(Date.now() + body.expiresInHours * 3600 * 1000),
    }).returning({ id: groupInvites.id, expiresAt: groupInvites.expiresAt });
    await audit(db, req, "invite_created", { userId: u.id, groupId: id, meta: { inviteId: inv!.id, maxUses: body.maxUses } });
    bus.group({ t: "group", g: id });
    // Le lien n'est montré qu'une fois : seul son hash est conservé. Il mène au site du jeu du groupe.
    const [grp] = await db.select({ game: groups.game }).from(groups).where(eq(groups.id, id));
    return reply.code(201).send({ invite: { ...inv, url: `${siteForGame(cfg, grp!.game).origin}/join#${raw}` } });
  });

  app.delete("/:id/invites/:inviteId", async (req) => {
    const u = currentUser(req);
    const p = parse(z.object({ id: z.uuid(), inviteId: z.uuid() }), req.params);
    await requireRole(db, p.id, u.id, "officer");
    const [row] = await db.update(groupInvites).set({ revokedAt: new Date() })
      .where(and(eq(groupInvites.id, p.inviteId), eq(groupInvites.groupId, p.id))).returning({ id: groupInvites.id });
    if (!row) throw notFound("Invitation introuvable.");
    await audit(db, req, "invite_revoked", { userId: u.id, groupId: p.id, meta: { inviteId: p.inviteId } });
    bus.group({ t: "group", g: p.id });
    return { ok: true };
  });

  const inviteBody = inviteToken;
  const liveInvite = liveInviteOf;

  app.post("/invites/accept", { config: { rateLimit: { max: 30, timeWindow: "15 minutes" } } }, async (req) => {
    const u = currentUser(req);
    const { token } = parse(inviteBody, req.body);
    const [inv] = await db.select({ groupId: groupInvites.groupId, game: groups.game }).from(groupInvites)
      .innerJoin(groups, eq(groups.id, groupInvites.groupId)).where(liveInvite(token));
    if (!inv) throw notFound("Cette invitation n'est plus valable.");
    const site = siteForGame(cfg, inv.game);
    if (site.game !== siteOf(cfg, req).game) throw conflict("Cette invitation est pour {name} : ouvre-la sur {origin}.", { name: site.name, origin: site.origin });
    const [already] = await db.select({ role: groupMembers.role }).from(groupMembers)
      .where(and(eq(groupMembers.groupId, inv.groupId), eq(groupMembers.userId, u.id)));
    if (already) return { groupId: inv.groupId }; // déjà membre : l'invitation n'est pas consommée
    const groupId = await db.transaction(async tx => {
      // Incrément atomique : deux acceptations simultanées ne peuvent pas dépasser maxUses.
      const [used] = await tx.update(groupInvites).set({ uses: sql`${groupInvites.uses} + 1` }).where(liveInvite(token))
        .returning({ groupId: groupInvites.groupId });
      if (!used) throw notFound("Cette invitation n'est plus valable.");
      await tx.insert(groupMembers).values({ groupId: used.groupId, userId: u.id, role: "member" }).onConflictDoNothing();
      return used.groupId;
    });
    await audit(db, req, "group_joined", { userId: u.id, groupId });
    await bus.membership(db, u.id);
    bus.group({ t: "group", g: groupId });
    bus.group({ t: "chars", g: groupId });
    // Absences déclarées : les raids du groupe rejoint pendant la période passent en « Absent »
    await applyUserAbsences(db, u.id);
    return { groupId };
  });

  /** Journal du groupe, réservé aux officiers. */
  app.get("/:id/audit", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const rows = await db.select({ id: auditEvents.id, type: auditEvents.type, meta: auditEvents.meta, createdAt: auditEvents.createdAt, actor: users.displayName })
      .from(auditEvents).leftJoin(users, eq(users.id, auditEvents.userId))
      .where(eq(auditEvents.groupId, id)).orderBy(desc(auditEvents.createdAt)).limit(100);
    return { events: rows };
  });
}
