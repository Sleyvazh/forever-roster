import { BIS_SOURCE_BY_NAME, BIS_SOURCE_SEED, buildRRG, dpsType, GEAR_SLOTS, gameName, groupAddonExport, IMPORT_PARTS, instanceMapId, outingDays, specDef, type Game, type GearSlot, type GroupExportBis, type GroupExportBisList, type GroupExportSource, type GroupExportOuting, type GroupExportPattern, type GroupExportSignup } from "@forever/game-data";
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import { characterRecipes, characters, gameItems, gameRecipes, groupCharacters, itemOverrides, groupMembers, groups, outings, raids, raidSignups, softReserves } from "../db/schema";
import { signupName, signupsOf } from "../lib/outings";
import { groupLootSettings, srBonuses } from "../lib/loot";
import { groupLootCounts } from "../lib/loot-count";
import { groupNames } from "../lib/prep";
import { bankExport } from "../lib/bank-requests";
import { questsExport } from "../lib/quests";
import { membership } from "../lib/groups";
import { notFound, parse } from "../lib/http";
import { currentLines } from "../lib/professions";
import { currentUser, requireAuth } from "../lib/session";
import { otherSite, siteOf } from "../lib/site";
import { importAddonText } from "../lib/addon-import";
import { syncSigner, type SyncSigner } from "../lib/sync-signing";
import { reqLang } from "../lib/i18n";

/** Raids envoyés à l'addon : à venir (ou commencés depuis moins de 3 h), puis ceux sans date. */
const MAX_RAIDS = 15;
const RECENT_MS = 3 * 3600_000;
const MAX_GROUPS = 10;
/** Texte de l'addon collé ou envoyé : persos, bilans et relevé de guilde (FRL, 256 Kio pour 1 000 membres). */
export const MAX_ADDON_TEXT = 900_000;
/** Corps de la requête (JSON, texte échappé) : au-delà de la limite générale de 256 Kio. */
export const UPLOAD_BODY_LIMIT = 2 * 1024 * 1024;

/**
 * Persos rangés dans le groupe par ses membres actuels (mains et alts), avec le rôle du joueur : ligne M du partage
 * entre joueurs (tous), conseil du butin par défaut (ceux du propriétaire et des officiers), conseil d'un raid.
 * Avec le perso, son main et son rang d'arrivée dans le groupe : ligne Y (prénom d'un inscrit sans perso, homonymes).
 */
const playedInGroup = (db: Db, groupId: string) => db.select({ userId: groupCharacters.userId, characterId: groupCharacters.characterId, isMain: groupCharacters.isMain, addedAt: groupCharacters.createdAt, name: characters.name, realm: characters.realm, role: groupMembers.role })
  .from(groupCharacters)
  .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
  .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupCharacters.groupId), eq(groupMembers.userId, groupCharacters.userId)))
  .where(eq(groupCharacters.groupId, groupId));

/**
 * Provenance des objets visés pour le FRG (ligne V, 1.7.8) : correction d'un admin d'abord, puis table de départ par
 * objet, puis par nom (table web). Lieu d'instance traduit en identifiant de carte quand on le connaît.
 */
export async function bisSourcesFor(db: Db, itemIds: number[]): Promise<GroupExportSource[]> {
  if (!itemIds.length) return [];
  const rows = await db.select({ id: gameItems.id, name: gameItems.name, override: itemOverrides.source }).from(gameItems)
    .leftJoin(itemOverrides, eq(itemOverrides.itemId, gameItems.id)).where(inArray(gameItems.id, itemIds));
  return rows.flatMap(r => {
    const src = r.override ?? BIS_SOURCE_SEED[r.id] ?? BIS_SOURCE_BY_NAME[r.name];
    if (!src) return [];
    return [{ itemId: r.id, kind: src.kind, where: src.where, npc: src.npc, profession: src.profession, mapId: src.where ? instanceMapId(src.where) : null }];
  }).sort((a, b) => itemIds.indexOf(a.itemId) - itemIds.indexOf(b.itemId));
}

/**
 * Données d'un groupe pour l'addon (format FRG v1, docs/addon-format.md) : raids à venir avec mon inscription,
 * patrons recherchés ou connus par les persos du groupe (indexés par l'objet « Patron » des sacs),
 * et objets BiS que ces persos n'ont pas encore. Partage entre joueurs : persos du groupe (M) et signature du site
 * (Z, avec `signer`), sauf si le bloc contient des données propres au joueur au-delà de son inscription (ci-dessous).
 * Tous les textes RRG et FRG servis passent par ici (« Copier pour le jeu », un seul groupe, Roster Companion).
 */
export async function groupExport(db: Db, groupId: string, userId: string, signer: SyncSigner | null) {
  const [g] = await db.select({ id: groups.id, name: groups.name, game: groups.game }).from(groups).where(eq(groups.id, groupId));
  if (!g) throw notFound("Guilde introuvable.");
  // Roster (WoW Retail) : format RRG de l'addon Roster
  if (g.game === "retail") return rosterGroupExport(db, g, userId, signer);

  const now = Date.now();
  const raidRows = await db.select({ id: raids.id, groupId: raids.groupId, name: raids.name, scheduledAt: raids.scheduledAt, lootMode: raids.lootMode, srHidden: raids.srHidden, prep: raids.prep, council: raids.council }).from(raids)
    .where(and(eq(raids.groupId, groupId), or(gte(raids.scheduledAt, new Date(now - RECENT_MS)), isNull(raids.scheduledAt))))
    .orderBy(asc(raids.scheduledAt), asc(raids.name)).limit(MAX_RAIDS);
  const mine = raidRows.length ? await db.select({ raidId: raidSignups.raidId, status: raidSignups.status, character: characters.name })
    .from(raidSignups).leftJoin(characters, eq(characters.id, raidSignups.characterId))
    .where(and(eq(raidSignups.userId, userId), inArray(raidSignups.raidId, raidRows.map(r => r.id)))) : [];
  const myByRaid = new Map(mine.map(m => [m.raidId, m]));

  const recipeRows = await db.select({
    status: characterRecipes.status, character: characters.name, professions: characters.professions,
    skillLine: gameRecipes.skillLine, recipe: gameRecipes.name, taughtBy: gameRecipes.taughtBy,
  }).from(characterRecipes)
    .innerJoin(characters, eq(characters.id, characterRecipes.characterId))
    .innerJoin(groupMembers, and(eq(groupMembers.userId, characters.userId), eq(groupMembers.groupId, groupId)))
    .innerJoin(gameRecipes, eq(gameRecipes.spellId, characterRecipes.spellId))
    .limit(5000);
  const byItem = new Map<number, GroupExportPattern>();
  for (const r of recipeRows) {
    // Comme l'onglet Artisans : seulement les métiers actuels du perso
    if (!currentLines(r.professions).has(r.skillLine)) continue;
    for (const itemId of r.taughtBy) {
      let p = byItem.get(itemId);
      if (!p) { p = { itemId, recipe: r.recipe, wanted: [], known: [] }; byItem.set(itemId, p); }
      p[r.status].push(r.character);
    }
  }

  // BiS : objet choisi dans la base, pas encore obtenu ni porté
  // Persos joués dans le groupe (les patrons, eux, comptent tous les persos des membres, comme les Artisans)
  const gearRows = await db.select({ name: characters.name, gear: characters.gear, spec: characters.spec1, main: groupCharacters.isMain }).from(characters)
    .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, groupId)));
  const bis = new Map<number, GroupExportBis>();
  for (const c of gearRows) {
    for (const e of Object.values(c.gear ?? {})) {
      if (!e?.bisId || e.got || e.curId === e.bisId) continue;
      let b = bis.get(e.bisId);
      if (!b) { b = { itemId: e.bisId, characters: [] }; bis.set(e.bisId, b); }
      b.characters.push(c.name);
    }
  }

  // BiS en jeu (1.7.8) : liste W de chaque perso avec un objectif, et provenance V des objets visés
  const bisLists: GroupExportBisList[] = gearRows.map(c => ({
    name: c.name, main: c.main, spec: c.spec,
    slots: GEAR_SLOTS.flatMap(slot => {
      const e = c.gear?.[slot];
      return e?.bisId ? [{ slot: slot as GearSlot, bisId: e.bisId, curId: e.curId ?? null, got: !!e.got }] : [];
    }),
  })).filter(l => l.slots.length);
  const sources = await bisSourcesFor(db, [...new Set(bisLists.flatMap(l => l.slots.map(x => x.bisId)))]);

  // Lot C2 : réservations des raids en soft reserve (avec SR+) et persos des officiers (membres du conseil en jeu)
  const settings = await groupLootSettings(db, groupId);
  const [me] = await db.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  const officer = !!me && me.role !== "member";
  const reservesOf = new Map<string, { itemId: number; by: { name: string; bonus: number }[] }[]>();
  for (const r of raidRows.filter(x => x.lootMode === "softres")) {
    // Réservations cachées : un membre ne reçoit que les siennes (comme sur le site)
    const rows = await db.select({ characterId: softReserves.characterId, itemId: softReserves.itemId, name: characters.name })
      .from(softReserves).innerJoin(characters, eq(characters.id, softReserves.characterId))
      .where(and(eq(softReserves.raidId, r.id), ...(r.srHidden && !officer ? [eq(characters.userId, userId)] : [])));
    const bonus = await srBonuses(db, r, rows, settings);
    const byItem2 = new Map<number, { name: string; bonus: number }[]>();
    for (const x of rows) byItem2.set(x.itemId, [...(byItem2.get(x.itemId) ?? []), { name: x.name, bonus: bonus.get(`${x.characterId}:${x.itemId}`) ?? 0 }]);
    reservesOf.set(r.id, [...byItem2.entries()].map(([itemId, by]) => ({ itemId, by })));
  }
  const played = await playedInGroup(db, groupId);
  const council = played.filter(c => c.role === "owner" || c.role === "officer").map(c => c.name);

  // Lot G : consommables demandés, fiches de boss (noms en jeu) et conseil choisi pour le raid (persos de ses membres)
  const { byId, byUser } = await groupNames(db, groupId);
  const withCons = raidRows.filter(r => r.prep.consumables.length).map(r => r.id);
  const coming = withCons.length ? await db.select({ raidId: raidSignups.raidId, name: characters.name, cls: raidSignups.cls, spec: raidSignups.spec })
    .from(raidSignups).innerJoin(characters, eq(characters.id, raidSignups.characterId))
    .where(and(inArray(raidSignups.raidId, withCons), inArray(raidSignups.status, ["present", "late", "tentative"]))) : [];
  // Lot I : objets reçus sur la période (colonne du conseil du butin) ; par joueur, ses persos partagent le compte
  const counts = await groupLootCounts(db, groupId, settings);
  const byPlayer = new Map<string, typeof counts.rows>();
  for (const r of counts.rows) byPlayer.set(r.userId, [...(byPlayer.get(r.userId) ?? []), r]);
  const entries = settings.countBy === "player"
    ? [...byPlayer.values()].map(rs => ({ names: rs.sort((a, b) => Number(b.isMain) - Number(a.isMain)).map(r => r.name), n: rs[0]!.player }))
    : counts.rows.map(r => ({ names: [r.name], n: r.own }));
  const listed = await raidSignupsExport(db, raidRows.map(r => r.id), played);
  const text = groupAddonExport(g, Math.floor(now / 1000),
    raidRows.map(r => {
      const m = myByRaid.get(r.id);
      return { id: r.id, name: r.name, at: r.scheduledAt ? Math.floor(r.scheduledAt.getTime() / 1000) : 0, status: m?.status ?? null, character: m?.character ?? null,
        signups: listed.get(r.id) ?? [],
        lootMode: r.lootMode, reserves: reservesOf.get(r.id),
        consumables: r.prep.consumables,
        bosses: r.prep.bosses.map(b => ({ ...b, rows: b.rows.map(row => ({ label: row.label, text: row.text, names: row.characterIds.flatMap(id => byId.get(id) ?? []) })) })),
        council: r.lootMode === "council" && r.council ? r.council.flatMap(u => byUser.get(u) ?? []) : null,
        roster: coming.filter(c => c.raidId === r.id).map(c => ({ name: c.name, role: specDef(c.cls, c.spec)?.role ?? null, dps: dpsType(c.cls, c.spec) })) };
    }),
    [...byItem.values()].sort((a, b) => a.recipe.localeCompare(b.recipe)),
    [...bis.values()].sort((a, b) => a.itemId - b.itemId),
    council,
    { short: counts.summary.short, label: counts.summary.label, entries },
    // Soft reserve cachée : chacun reçoit des réservations différentes (un membre, les siennes ; un officier, toutes),
    // qui ne doivent pas passer à d'autres joueurs. Bloc non signé : l'addon ne le partage pas (chacun colle le sien).
    { members: played.map(c => c.name), sign: signer && !raidRows.some(r => r.lootMode === "softres" && r.srHidden) ? signer.sign : undefined },
    await outingsExport(db, groupId, new Date(now)),
    // Demandes de retrait à la banque (Q) et banquiers (H), addon 1.6.4 : les mêmes pour tous les membres, signées
    await bankExport(db, groupId, new Date(now)),
    // BiS et quêtes de guilde en jeu (1.7.8) : W, V, J et K, les mêmes pour tous les membres, signées
    { bisLists, sources, quests: await questsExport(db, groupId, new Date(now)) });
  return { text, name: g.name, raids: raidRows.length, patterns: byItem.size, bis: bis.size };
}

/**
 * Liste des inscrits de chaque raid pour la ligne Y du FRG (même liste pour tous les joueurs : rien de personnel, le bloc
 * reste signé) : les inscrits avec un compte du site, dans l'ordre d'arrivée (les invités Discord n'y sont pas). Prénom : celui
 * du perso de l'inscription ; sans perso (absent), le main du joueur dans la guilde, sinon son premier perso rangé dans la
 * guilde ; aucun perso : omis. `at` : heure du dernier changement de statut. `dup` : le prénom est porté par des persos de
 * deux joueurs différents, parmi ceux rangés dans la guilde (`played`) et ceux des inscriptions (un perso retiré de la
 * guilde garde son inscription) ; l'addon ne le prend alors jamais pour le sien. Ordre d'arrivée départagé par l'id :
 * même liste à chaque appel (bloc signé, ETag).
 */
async function raidSignupsExport(db: Db, raidIds: string[], played: Awaited<ReturnType<typeof playedInGroup>>) {
  const out = new Map<string, GroupExportSignup[]>();
  if (!raidIds.length) return out;
  const rows = await db.select({ raidId: raidSignups.raidId, userId: raidSignups.userId, status: raidSignups.status, statusAt: raidSignups.statusAt, character: characters.name })
    .from(raidSignups).leftJoin(characters, eq(characters.id, raidSignups.characterId))
    .where(and(inArray(raidSignups.raidId, raidIds), isNotNull(raidSignups.userId))).orderBy(asc(raidSignups.createdAt), asc(raidSignups.id));
  const key = (name: string) => gameName(name).normalize("NFC").toLocaleLowerCase("fr");
  // Joueurs qui portent chaque prénom : tous les persos rangés dans la guilde (comme la ligne M), et le perso de chaque
  // inscription (couple prénom, joueur), même s'il n'est plus rangé dans la guilde
  const bearers = new Map<string, Set<string>>();
  const bear = (name: string, userId: string) => bearers.set(key(name), (bearers.get(key(name)) ?? new Set()).add(userId));
  for (const c of played) bear(c.name, c.userId);
  for (const r of rows) if (r.character) bear(r.character, r.userId!);
  // Perso « par défaut » de chaque joueur : son main, sinon le premier rangé dans la guilde
  const fallback = new Map<string, string>();
  for (const c of [...played].sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.addedAt.getTime() - b.addedAt.getTime() || a.name.localeCompare(b.name))) {
    if (!fallback.has(c.userId)) fallback.set(c.userId, c.name);
  }
  for (const r of rows) {
    const name = r.character ?? fallback.get(r.userId!);
    if (!name || !gameName(name)) continue;
    out.set(r.raidId, [...(out.get(r.raidId) ?? []), {
      name, status: r.status, at: Math.floor(r.statusAt.getTime() / 1000), ...((bearers.get(key(name))?.size ?? 0) >= 2 && { dup: true }),
    }]);
  }
  return out;
}

/**
 * Sorties donjon du jour et de demain (heure de Paris) encore en vie, pour la ligne X du FRG (addon 1.6.1) : la plus
 * proche d'abord (« dès que complet » en tête de son jour, comme sur le site).
 */
async function outingsExport(db: Db, groupId: string, now: Date): Promise<GroupExportOuting[]> {
  const { today, tomorrow } = outingDays(now);
  const rows = await db.select().from(outings)
    .where(and(eq(outings.groupId, groupId), gt(outings.expiresAt, now), inArray(outings.day, [today, tomorrow])))
    .orderBy(asc(outings.day), sql`${outings.scheduledAt} asc nulls first`, asc(outings.createdAt));
  const sign = await signupsOf(db, rows.map(o => o.id));
  return rows.map(o => {
    const { placed, waiting } = sign.get(o.id)!;
    const one = (s: (typeof placed)[number]) => ({ name: signupName(s), guest: !s.userId });
    return {
      id: o.id, at: o.scheduledAt ? Math.floor(o.scheduledAt.getTime() / 1000) : 0, dungeon: o.dungeon, title: o.title, min: o.minLevel, max: o.maxLevel,
      creator: o.creatorName, places: { tank: o.tanks, heal: o.heals, dps: o.dps },
      tanks: placed.filter(s => s.role === "Tank").map(one), heals: placed.filter(s => s.role === "Heal").map(one), dps: placed.filter(s => s.role === "DPS").map(one),
      waiting: waiting.map(s => ({ ...one(s), role: s.role })), note: o.note,
    };
  });
}

/**
 * Données d'un groupe de Roster pour l'addon Roster (format RRG v1, docs/addon-format.md) : raids à venir (mêmes raids
 * que FRG) avec leur difficulté et leur effectif, mon inscription et mon perso (« Prénom-Royaume ») ; lot R3b : conseil du
 * butin par défaut (O, persos du propriétaire et des officiers), conseil choisi pour un raid en conseil (L), objets reçus (N)
 * et leur détail (D : BiS, Upgrade, jets MS ; addon 0.3).
 */
async function rosterGroupExport(db: Db, g: { id: string; name: string }, userId: string, signer: SyncSigner | null) {
  const now = Date.now();
  const raidRows = await db.select({ id: raids.id, name: raids.name, scheduledAt: raids.scheduledAt, difficulty: raids.difficulty, size: raids.size, lootMode: raids.lootMode, council: raids.council }).from(raids)
    .where(and(eq(raids.groupId, g.id), or(gte(raids.scheduledAt, new Date(now - RECENT_MS)), isNull(raids.scheduledAt))))
    .orderBy(asc(raids.scheduledAt), asc(raids.name)).limit(MAX_RAIDS);
  const mine = raidRows.length ? await db.select({ raidId: raidSignups.raidId, status: raidSignups.status, name: characters.name, realm: characters.realm })
    .from(raidSignups).leftJoin(characters, eq(characters.id, raidSignups.characterId))
    .where(and(eq(raidSignups.userId, userId), inArray(raidSignups.raidId, raidRows.map(r => r.id)))) : [];
  const myByRaid = new Map(mine.map(m => [m.raidId, m]));

  // Persos joués dans le groupe, par compte, avec le rôle du joueur : conseil par défaut (O), conseil d'un raid (L), persos du groupe (M)
  const played = await playedInGroup(db, g.id);
  const byUser = new Map<string, { name: string; realm: string }[]>();
  for (const c of played) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), { name: c.name, realm: c.realm }]);
  const council = played.filter(c => c.role !== "member").map(c => ({ name: c.name, realm: c.realm }));

  // Objets reçus sur la période (colonne « Reçus » du conseil) ; par joueur, ses persos partagent le compte (main d'abord).
  // Détail (ligne D) : BiS, Upgrade, jets MS du compte retenu (par joueur ou par perso, comme le total)
  const settings = await groupLootSettings(db, g.id);
  const counts = await groupLootCounts(db, g.id, settings);
  const byPlayer = new Map<string, typeof counts.rows>();
  for (const r of counts.rows) byPlayer.set(r.userId, [...(byPlayer.get(r.userId) ?? []), r]);
  const detail = (r: (typeof counts.rows)[number]) => ({ bis: r.bis, upgrade: r.upgrade, ms: r.ms });
  const entries = settings.countBy === "player"
    ? [...byPlayer.values()].map(rs => ({ names: rs.sort((a, b) => Number(b.isMain) - Number(a.isMain)).map(r => ({ name: r.name, realm: r.realm })), n: rs[0]!.player, ...detail(rs[0]!) }))
    : counts.rows.map(r => ({ names: [{ name: r.name, realm: r.realm }], n: r.own, ...detail(r) }));

  const text = buildRRG(g, Math.floor(now / 1000), raidRows.map(r => {
    const m = myByRaid.get(r.id);
    return { id: r.id, name: r.name, at: r.scheduledAt ? Math.floor(r.scheduledAt.getTime() / 1000) : 0, difficulty: r.difficulty, size: r.size,
      status: m?.status ?? null, character: m?.name ? { name: m.name, realm: m.realm } : null, lootMode: r.lootMode,
      council: r.lootMode === "council" && r.council ? r.council.flatMap(u => byUser.get(u) ?? []) : null };
  }), { council, counts: { short: counts.summary.short, label: counts.summary.label, entries }, members: played.map(c => ({ name: c.name, realm: c.realm })) },
  signer?.sign);
  return { text, name: g.name, raids: raidRows.length, patterns: 0, bis: 0 };
}

export async function addonRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  app.get("/groups/:id/addon-export", async (req) => {
    const u = currentUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await membership(db, id, u.id);
    const { text, raids: r, patterns, bis } = await groupExport(db, id, u.id, syncSigner(app.ctx.cfg));
    return { text, raids: r, patterns, bis };
  });

  /** Tous mes groupes d'un coup (« Copier pour le jeu ») : un bloc FRG par groupe, RRG sur Roster. */
  app.get("/addon/export", async (req) => {
    const u = currentUser(req);
    return allGroupsExport(db, u.id, siteOf(app.ctx.cfg, req).game, syncSigner(app.ctx.cfg));
  });

  /**
   * Export de l'addon collé sur le site (Ctrl+V n'importe où, lot K1 : appliqué côté serveur) : persos (FRC) sur la fiche
   * choisie pour chacun, puis bilans de raid (FRB), puis relevés de la guilde du jeu (FRL, lot « Guilde »). Les choix de fiche sont retenus (clé du perso) pour les prochaines fois.
   */
  app.post("/addon/import", { bodyLimit: UPLOAD_BODY_LIMIT }, async (req) => {
    const u = currentUser(req);
    const body = parse(z.object({
      text: z.string().max(MAX_ADDON_TEXT),
      parts: z.array(z.enum(IMPORT_PARTS)).max(IMPORT_PARTS.length).optional(),
      targets: z.record(z.string().max(100), z.union([z.uuid(), z.literal("new"), z.literal("skip")])).refine(r => Object.keys(r).length <= 60).optional(),
      skipLogs: z.array(z.uuid()).max(10).optional(),
      /** Lot « Guilde » : ne pas reprendre le relevé de guilde (FRL) du texte collé. */
      skipGuild: z.boolean().optional(),
    }), req.body);
    const site = siteOf(app.ctx.cfg, req);
    return importAddonText(db, u, body.text, {
      game: site.game, parts: body.parts ? new Set(body.parts) : undefined, targets: body.targets,
      skipLogs: new Set(body.skipLogs ?? []), unknown: "create", otherHost: otherSite(app.ctx.cfg, site)?.host, skipGuild: body.skipGuild, now: app.ctx.now?.(), lang: reqLang(req),
    });
  });
}

/**
 * Tous les groupes du joueur dans ce jeu, un bloc FRG chacun (RRG pour Roster) : « Copier pour le jeu », Roster Companion.
 * Blocs signés avec `signer` (partage entre joueurs), sauf exception de groupExport.
 */
export async function allGroupsExport(db: Db, userId: string, game: Game, signer: SyncSigner | null) {
  const mine = await db.select({ id: groupMembers.groupId }).from(groupMembers).innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(and(eq(groupMembers.userId, userId), eq(groups.game, game))).limit(MAX_GROUPS);
  const parts = [];
  for (const g of mine) parts.push(await groupExport(db, g.id, userId, signer));
  parts.sort((a, b) => a.name.localeCompare(b.name));
  return {
    text: parts.map(p => p.text).join("\n"),
    groups: parts.map(p => ({ name: p.name, raids: p.raids, patterns: p.patterns, bis: p.bis })),
  };
}
