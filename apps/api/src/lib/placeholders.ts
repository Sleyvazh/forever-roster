import { refuseIfGold } from "./tavern-gold";
import { gameName } from "@forever/game-data";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, like, notExists, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Db, DbOrTx } from "../db/client";
import {
  characters, groupCharacters, groupMembers, groups, guildLinks, guildPlayers, outings, outingSignups, polls, pollVotes, raids, raidSignups, users, type RaidSlot,
} from "../db/schema";
import { audit } from "./audit";
import { bus, charsChanged } from "./events";
import { assignCharacter } from "./group-characters";
import { activeMember, createFicheFor, lockFiche, refuseFiche, refuseOthersChar, resolved } from "./guild-links";
import { badRequest, conflict, notFound } from "./http";
import { N } from "./i18n";
import { touchOuting } from "./outings";
import { touchRaid } from "./signups";

/**
 * Compte sans connexion (16/12/2026) : un officier lie un inscrit Discord sans compte (✱) à ses persos ; le site lui crée
 * un compte sans session. Ici : la conversion des inscriptions libres de ce Discord en inscriptions du compte (aussi
 * utilisée à la reprise, quand le joueur lie son Discord à son vrai compte).
 */

/** Action réservée aux comptes qui se connectent au site. */
export const PLACEHOLDER_REFUSED = N("Réservé aux membres qui ont un compte sur le site : crée ton compte puis lie ton Discord (Compte & sécurité).");

export interface Converted { raids: number; outings: number; votes: number }

/**
 * Rattache à ce compte tout ce que son Discord a fait « en invité » dans la guilde : inscriptions aux raids (passés
 * compris), aux sorties à venir, et votes des sondages. Une inscription prend la fiche du compte rangée dans la guilde de
 * la même classe (le main d'abord), sinon `character_id` reste nul (classe et spé gardées). Si le compte était déjà inscrit,
 * la plus récente l'emporte pour un raid ; pour une sortie, celle du compte est gardée. `db` peut être une transaction.
 * Les pages ouvertes et les annonces Discord sont prévenues après coup.
 */
export async function adoptGuestSignups(db: DbOrTx, groupId: string, user: { id: string; displayName: string }, discordUserId: string, now = new Date()): Promise<Converted> {
  const done = await db.transaction(async tx => {
    // Fiches du compte rangées dans la guilde, main d'abord
    const fiches = await tx.select({ id: characters.id, name: characters.name, cls: characters.cls }).from(groupCharacters)
      .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
      .where(and(eq(groupCharacters.groupId, groupId), eq(groupCharacters.userId, user.id)))
      .orderBy(desc(groupCharacters.isMain), asc(groupCharacters.createdAt));
    const ficheOf = (cls: string) => fiches.find(f => f.cls === cls) ?? null;

    // Raids (passés compris)
    const guestRaids = await tx.select({ s: raidSignups }).from(raidSignups)
      .innerJoin(raids, eq(raids.id, raidSignups.raidId))
      .where(and(eq(raids.groupId, groupId), eq(raidSignups.discordUserId, discordUserId), isNull(raidSignups.userId)));
    /** Par raid : inscription libre → fiche prise (null : la place de la compo sort). */
    const placed = new Map<string, Map<string, string | null>>();
    /** Par raid : fiche de l'inscription du compte remplacée par un ✱ plus récent → fiche du ✱ (null : sa place sort). */
    const moved = new Map<string, Map<string, string | null>>();
    for (const { s } of guestRaids) {
      const char = ficheOf(s.cls)?.id ?? null;
      const [mine] = await tx.select().from(raidSignups).where(and(eq(raidSignups.raidId, s.raidId), eq(raidSignups.userId, user.id)));
      let to = char;
      if (mine && mine.statusAt >= s.statusAt) {
        // Celle du compte est plus récente : le ✱ disparaît, sa place de compo passe à la fiche gardée
        await tx.delete(raidSignups).where(eq(raidSignups.id, s.id));
        to = mine.characterId;
      } else {
        if (mine) await tx.delete(raidSignups).where(eq(raidSignups.id, mine.id));
        await tx.update(raidSignups).set({ userId: user.id, displayName: user.displayName, discordUserId: null, characterId: char, updatedAt: now })
          .where(eq(raidSignups.id, s.id));
        // Le ✱ prend un autre perso que l'inscription remplacée : la place de l'ancien perso passe au sien, ou sort
        if (mine?.characterId && mine.characterId !== char) (moved.get(s.raidId) ?? moved.set(s.raidId, new Map()).get(s.raidId)!).set(mine.characterId, char);
      }
      (placed.get(s.raidId) ?? placed.set(s.raidId, new Map()).get(s.raidId)!).set(s.id, to);
    }
    // Compo : la place d'une inscription libre passe sous la fiche, ou sort faute de fiche ; celle du perso d'une inscription
    // remplacée aussi (sans doublon de fiche)
    for (const [raidId, byId] of placed) {
      const byChar = moved.get(raidId);
      const [r] = await tx.select({ slots: raids.slots }).from(raids).where(eq(raids.id, raidId));
      const seen = new Set<string>();
      const slots: RaidSlot[] = [];
      for (const sl of r?.slots ?? []) {
        // undefined : la place ne bouge pas ; null : elle sort
        const to = sl.signupId && byId.has(sl.signupId) ? byId.get(sl.signupId)
          : sl.characterId && byChar?.has(sl.characterId) ? byChar.get(sl.characterId) : undefined;
        const next: RaidSlot | null = to === undefined ? sl : to ? { group: sl.group, pos: sl.pos, characterId: to } : null;
        if (!next) continue;
        if (next.characterId) { if (seen.has(next.characterId)) continue; seen.add(next.characterId); }
        slots.push(next);
      }
      await tx.update(raids).set({ slots }).where(eq(raids.id, raidId));
    }

    // Sorties à venir
    const guestOutings = await tx.select({ s: outingSignups, o: outings }).from(outingSignups)
      .innerJoin(outings, eq(outings.id, outingSignups.outingId))
      .where(and(eq(outings.groupId, groupId), gt(outings.expiresAt, now), eq(outingSignups.discordUserId, discordUserId), isNull(outingSignups.userId)));
    const outingsTouched = new Map<string, typeof outings.$inferSelect>();
    for (const { s, o } of guestOutings) {
      const [mine] = await tx.select({ id: outingSignups.id }).from(outingSignups).where(and(eq(outingSignups.outingId, o.id), eq(outingSignups.userId, user.id)));
      if (mine) await tx.delete(outingSignups).where(eq(outingSignups.id, s.id));
      else {
        const f = ficheOf(s.cls);
        await tx.update(outingSignups).set({ userId: user.id, displayName: user.displayName, discordUserId: null, characterId: f?.id ?? null, characterName: f?.name ?? "" })
          .where(eq(outingSignups.id, s.id));
      }
      outingsTouched.set(o.id, o);
    }

    // Votes des sondages de la guilde : d:X → u:<compte> ; s'il y a déjà un vote du compte, le plus récent l'emporte
    const guildPolls = tx.select({ id: polls.id }).from(polls).where(eq(polls.groupId, groupId));
    const votes = await tx.select().from(pollVotes).where(and(eq(pollVotes.voterKey, `d:${discordUserId}`), inArray(pollVotes.pollId, guildPolls)));
    const key = `u:${user.id}`;
    let nVotes = 0;
    for (const v of votes) {
      const [mine] = await tx.select().from(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, key)));
      if (mine && mine.updatedAt >= v.updatedAt) { await tx.delete(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, v.voterKey))); }
      else {
        if (mine) await tx.delete(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, key)));
        await tx.update(pollVotes).set({ voterKey: key, userId: user.id }).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, v.voterKey)));
      }
      nVotes++;
    }
    const pollIds = [...new Set(votes.map(v => v.pollId))];
    if (pollIds.length) await tx.update(polls).set({ discordChangedAt: now }).where(inArray(polls.id, pollIds));
    return { raidIds: [...placed.keys()], n: guestRaids.length, outings: [...outingsTouched.values()], nOutings: guestOutings.length, votes: nVotes };
  });

  // Après coup : annonces Discord à refaire et pages ouvertes à recharger
  for (const id of done.raidIds) await touchRaid(db, id);
  for (const o of done.outings) await touchOuting(db, o);
  if (done.votes) bus.group({ t: "polls", g: groupId });
  return { raids: done.n, outings: done.nOutings, votes: done.votes };
}

/* ---------- Inscrits Discord sans compte : liste, lien (①, ③), rattachement à un membre ---------- */

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
type Actor = { id: string; displayName: string };

/** Persos liés d'un coup (le main et ses alts). */
export const MAX_LINKED = 10;

/**
 * Un Discord qui a une inscription libre (✱) dans la guilde : pseudo, date de sa première et de sa dernière inscription ou de
 * son dernier vote, nombre de raids. account : le compte du site qui porte ce Discord (lié par OAuth, ou compte sans connexion). D'un
 * vrai compte qui n'est pas dans la guilde, ni l'identifiant ni le pseudo du site ne sont donnés (userId nul, displayName vide) :
 * on dit seulement qu'il existe.
 */
export interface DiscordGuest {
  discordUserId: string; name: string; firstAt: string; lastAt: string; raids: number;
  account: { userId: string; displayName: string; member: boolean; placeholder: boolean }
    | { userId: null; displayName: ""; member: false; placeholder: false } | null;
}

/**
 * Inscrits Discord de la guilde (Membres › Guilde, page d'un raid) : les Discord qui ont une inscription de raid (passée
 * comprise), une inscription de sortie ou un vote de sondage libres dans la guilde ; le plus récent d'abord.
 */
export async function discordGuests(db: Tx, groupId: string): Promise<DiscordGuest[]> {
  const raidRows = await db.select({ d: raidSignups.discordUserId, name: raidSignups.displayName, at: raidSignups.updatedAt, first: raidSignups.createdAt }).from(raidSignups)
    .innerJoin(raids, eq(raids.id, raidSignups.raidId))
    .where(and(eq(raids.groupId, groupId), isNull(raidSignups.userId), isNotNull(raidSignups.discordUserId)));
  const outingRows = await db.select({ d: outingSignups.discordUserId, name: outingSignups.displayName, at: outingSignups.createdAt }).from(outingSignups)
    .innerJoin(outings, eq(outings.id, outingSignups.outingId))
    .where(and(eq(outings.groupId, groupId), isNull(outingSignups.userId), isNotNull(outingSignups.discordUserId)));
  const voteRows = await db.select({ d: pollVotes.discordUserId, name: pollVotes.name, at: pollVotes.updatedAt }).from(pollVotes)
    .innerJoin(polls, eq(polls.id, pollVotes.pollId))
    .where(and(eq(polls.groupId, groupId), isNull(pollVotes.userId), isNotNull(pollVotes.discordUserId), like(pollVotes.voterKey, "d:%")));

  const byId = new Map<string, { name: string; at: Date; first: Date; raids: number }>();
  const add = (rows: { d: string | null; name: string; at: Date; first?: Date }[], raid: boolean) => {
    for (const r of rows) {
      // created_at vient de la base, updated_at parfois de l'API, un peu avant : la première n'est jamais après la dernière
      const first = r.first && r.first < r.at ? r.first : r.at;
      const e = byId.get(r.d!) ?? { name: r.name, at: r.at, first, raids: 0 };
      if (r.at > e.at) { e.name = r.name; e.at = r.at; }
      if (first < e.first) e.first = first;
      if (raid) e.raids++;
      byId.set(r.d!, e);
    }
  };
  add(raidRows, true); add(outingRows, false); add(voteRows, false);
  if (!byId.size) return [];

  const accounts = await db.select({ id: users.id, displayName: users.displayName, placeholder: users.placeholder, discordId: users.discordId, member: groupMembers.userId })
    .from(users).leftJoin(groupMembers, and(eq(groupMembers.userId, users.id), eq(groupMembers.groupId, groupId)))
    .where(inArray(users.discordId, [...byId.keys()]));
  const accountOf = new Map(accounts.map(a => [a.discordId!, a]));
  return [...byId].sort(([, a], [, b]) => b.at.getTime() - a.at.getTime()).map(([d, e]) => {
    const a = accountOf.get(d);
    const member = !!a?.member;
    return {
      discordUserId: d, name: e.name, firstAt: e.first.toISOString(), lastAt: e.at.toISOString(), raids: e.raids,
      account: !a ? null
        : member || a.placeholder ? { userId: a.id, displayName: a.displayName, member, placeholder: a.placeholder }
        : { userId: null, displayName: "" as const, member: false as const, placeholder: false as const },
    };
  });
}

/**
 * Deux opérations sur le même Discord (lien, rattachement, retrait, liaison par OAuth et reprise) passent l'une après
 * l'autre, jusqu'à la fin de la transaction.
 */
export async function lockDiscord(db: DbOrTx, discordUserId: string) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`discord-guest:${discordUserId}`}))`);
}

/**
 * « 🔗 Lier… » (①) ou « Créer sa fiche… » pour un inscrit Discord (③), par un officier : `guids[0]` est le perso choisi (son
 * main), les autres ses alts. En une transaction :
 *  - le compte sans connexion de ce Discord est réutilisé (lié dans une autre guilde), sinon créé : prénom du perso choisi,
 *    pseudo Discord le plus récent, « créé par » l'officier ; il devient membre de la guilde ;
 *  - une fiche par perso, comme « Créer sa fiche… » (le perso choisi d'abord : il est le main) ; un compte réutilisé qui a déjà
 *    sa fiche d'un de ces persos, rangée dans aucune guilde, la retrouve rangée ici ;
 *  - le joueur sans compte du perso choisi (Membres › Guilde) prend ce compte, avec ses liens et son main ;
 *  - ses inscriptions libres de la guilde sont rattachées (adoptGuestSignups).
 * Refusé si ce Discord est celui d'un vrai compte, ou si un perso n'est plus dans la guilde, a déjà une fiche (autre que
 * celle-là), ou est à un joueur qui a un compte. `discordName` : le pseudo Discord (pour le journal).
 */
export async function linkDiscordGuest(db: DbOrTx, groupId: string, discordUserId: string, input: { guids: string[] }, actor: Actor, now = new Date()): Promise<{
  user: { id: string; displayName: string }; characters: { id: string; name: string }[]; converted: Converted; reused: boolean; discordName: string;
}> {
  const guids = input.guids;
  if (!guids.length || guids.length > MAX_LINKED || new Set(guids).size !== guids.length) throw badRequest("Choisis de 1 à {max} persos différents.", { max: MAX_LINKED });
  return db.transaction(async tx => {
    // Deux liens du même Discord : le second trouve le compte du premier. Puis les persos cochés, dans un ordre fixe pour que
    // deux liens qui se croisent ne s'attendent pas l'un l'autre
    await lockDiscord(tx, discordUserId);
    for (const g of [...guids].sort()) await lockFiche(tx, g);

    const [owner] = await tx.select({ id: users.id, displayName: users.displayName, placeholder: users.placeholder, discordName: users.discordUsername })
      .from(users).where(eq(users.discordId, discordUserId));
    const [member] = owner ? await tx.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, owner.id))) : [];
    if (owner && !owner.placeholder) {
      if (!member) throw conflict("Ce Discord a un compte sur le site : invite-le dans la guilde.");
      throw conflict("Ce Discord est celui de {name} : rattache ses inscriptions à son compte.", { name: owner.displayName });
    }
    // Un inscrit de cette guilde ; ou son compte sans connexion, déjà membre (d'autres persos)
    const guest = (await discordGuests(tx, groupId)).find(g => g.discordUserId === discordUserId);
    if (!guest && !member) throw notFound("Ce Discord n'a ni inscription ni vote dans la guilde.");

    const r = await resolved(tx, groupId);
    const list = guids.map(g => activeMember(r, g));
    // Compte réutilisé : sa propre fiche d'un de ces persos, rangée dans aucune guilde (un officier l'a retirée de la guilde,
    // ou sa guilde a été supprimée), y revient au lieu d'être refusée
    const unplaced = owner ? new Map((await tx.select({ id: characters.id, guid: characters.guid }).from(characters)
      .where(and(eq(characters.userId, owner.id), eq(characters.game, "forever"), inArray(characters.guid, guids),
        notExists(tx.select({ x: sql`1` }).from(groupCharacters).where(eq(groupCharacters.characterId, characters.id))))))
      .map(c => [c.guid!, c.id])) : new Map<string, string>();
    for (const m of list) {
      await refuseFiche(tx, r, m, unplaced.get(m.guid));
      // Le perso d'un joueur qui a un compte (même déclaré, sans fiche) : c'est à lui de créer sa fiche
      refuseOthersChar(r, m, owner?.id);
    }

    const discordName = guest?.name ?? owner?.discordName ?? "";
    let user: { id: string; displayName: string };
    if (owner) user = { id: owner.id, displayName: owner.displayName };
    else {
      const [u] = await tx.insert(users).values({
        displayName: gameName(list[0]!.name) || list[0]!.name, discordId: discordUserId, discordUsername: discordName,
        placeholder: true, placeholderBy: actor.id, placeholderByName: actor.displayName,
      }).returning({ id: users.id, displayName: users.displayName });
      user = u!;
    }
    await tx.insert(groupMembers).values({ groupId, userId: user.id, role: "member" }).onConflictDoNothing();

    const created: { id: string; name: string }[] = [];
    for (const m of list) {
      const back = unplaced.get(m.guid);
      if (back) {
        await assignCharacter(tx, groupId, back, user.id);
        const [c] = await tx.select({ id: characters.id, name: characters.name }).from(characters).where(eq(characters.id, back));
        created.push(c!);
        continue;
      }
      const { character } = await createFicheFor(tx, groupId, m.guid, { userId: user.id, name: m.name, race: "" }, actor, now);
      created.push({ id: character.id, name: character.name });
    }

    // Le joueur sans compte du perso choisi prend ce compte (ses liens et son main restent)
    const key = r.personOf.get(list[0]!.guid);
    if (key?.startsWith("p:")) await adoptPlayer(tx, groupId, key.slice(2), user.id);

    const converted = await adoptGuestSignups(tx, groupId, user, discordUserId, now);
    return { user, characters: created, converted, reused: !!owner, discordName };
  });
}

/**
 * Un joueur de la guilde (sans compte, ou celui d'un compte sans connexion repris) devient celui de ce compte ; s'il en a
 * déjà un, il y est fondu (liens, main s'il n'en a pas).
 */
export async function adoptPlayer(db: Tx, groupId: string, playerId: string, userId: string) {
  const [mine] = await db.select().from(guildPlayers).where(and(eq(guildPlayers.groupId, groupId), eq(guildPlayers.userId, userId)));
  if (!mine) { await db.update(guildPlayers).set({ userId }).where(eq(guildPlayers.id, playerId)); return; }
  if (mine.id === playerId) return;
  const [orphan] = await db.select().from(guildPlayers).where(eq(guildPlayers.id, playerId));
  await db.update(guildLinks).set({ playerId: mine.id }).where(eq(guildLinks.playerId, playerId));
  await db.update(guildPlayers).set({ mainGuid: mine.mainGuid ?? orphan?.mainGuid ?? null }).where(eq(guildPlayers.id, mine.id));
  await db.delete(guildPlayers).where(eq(guildPlayers.id, playerId));
}

/**
 * « Rattacher ses inscriptions libres à son compte » (officier) : ce Discord est celui d'un membre de la guilde (lié par
 * OAuth, ou compte sans connexion) ; ses ✱ de la guilde passent sur son compte, comme au lien.
 */
export async function adoptMemberGuest(db: DbOrTx, groupId: string, discordUserId: string, now = new Date()) {
  return db.transaction(async tx => {
    await lockDiscord(tx, discordUserId);
    const [u] = await tx.select({ id: users.id, displayName: users.displayName }).from(users)
      .innerJoin(groupMembers, and(eq(groupMembers.userId, users.id), eq(groupMembers.groupId, groupId)))
      .where(eq(users.discordId, discordUserId));
    if (!u) throw notFound("Ce Discord n'a pas de compte membre de la guilde.");
    return { user: u, converted: await adoptGuestSignups(tx, groupId, u, discordUserId, now) };
  });
}

/**
 * « Rattacher au compte de… » (① « 🔗 Lier… », officier, 16/12/2026) : un membre de la guilde a un vrai compte mais n'a pas
 * lié son Discord, et le bot l'inscrit donc en ✱. Ses ✱ de la guilde passent sur le compte choisi par l'officier, comme au
 * lien (adoptGuestSignups). Le Discord n'est pas lié à ce compte (seul le joueur peut le faire) : ses prochains clics sur
 * Discord restent ✱. Refusé si un compte (vrai ou sans connexion) porte déjà ce Discord, si ce Discord n'a ni inscription ni
 * vote libres dans la guilde, ou si la cible n'est pas un vrai compte membre de la guilde.
 */
export async function attachGuestToMember(db: DbOrTx, groupId: string, discordUserId: string, userId: string, now = new Date()): Promise<{
  user: { id: string; displayName: string }; converted: Converted;
}> {
  return db.transaction(async tx => {
    await lockDiscord(tx, discordUserId);
    const [owner] = await tx.select({ id: users.id, displayName: users.displayName, placeholder: users.placeholder }).from(users).where(eq(users.discordId, discordUserId));
    if (owner) {
      const [member] = await tx.select({ role: groupMembers.role }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, owner.id)));
      if (member) throw conflict("Ce Discord est celui de {name} : rattache ses inscriptions à son compte.", { name: owner.displayName });
      if (owner.placeholder) throw conflict("Ce Discord a déjà un compte sans connexion « {name} », créé dans une autre guilde : lie-le à son perso.", { name: owner.displayName });
      throw conflict("Ce Discord a un compte sur le site : invite-le dans la guilde.");
    }
    if (!(await discordGuests(tx, groupId)).some(g => g.discordUserId === discordUserId)) throw notFound("Ce Discord n'a ni inscription ni vote dans la guilde.");
    const [user] = await tx.select({ id: users.id, displayName: users.displayName }).from(users)
      .innerJoin(groupMembers, and(eq(groupMembers.userId, users.id), eq(groupMembers.groupId, groupId)))
      .where(and(eq(users.id, userId), eq(users.placeholder, false)));
    if (!user) throw notFound("Ce joueur n'est pas membre de la guilde du site.");
    return { user, converted: await adoptGuestSignups(tx, groupId, user, discordUserId, now) };
  });
}

/**
 * Retire un compte sans connexion d'une guilde (Membres › Guilde « Retirer », ou la route dédiée). Dans cette guilde seulement,
 * en une transaction : ses inscriptions (raids passés compris, sorties à venir) redeviennent libres (✱ de son Discord), leurs
 * places de la compo passent sous l'inscription remise (ou sortent s'il n'y en a pas), ses votes `u:` redeviennent `d:` ; puis
 * ses fiches rangées ici sont supprimées (après les inscriptions : `character_id` est « on delete set null »), il quitte la
 * guilde et son joueur (Membres › Guilde) n'a plus de compte. La ligne `users` n'est supprimée que s'il n'est plus membre d'aucune
 * guilde. 404 si ce n'est pas un compte sans connexion de la guilde.
 */
export async function removePlaceholder(db: DbOrTx, groupId: string, userId: string, _actor: Actor, now = new Date()): Promise<{ restored: number; fiches: number; deleted: boolean; name: string; discordName: string }> {
  const [peek] = await db.select({ discordId: users.discordId }).from(users).where(and(eq(users.id, userId), eq(users.placeholder, true)));
  if (!peek?.discordId) throw notFound("Ce joueur n'est pas un compte sans connexion de la guilde.");
  // Paris en or : son or à la caisse lui est d'abord rendu (17/12/2026)
  await refuseIfGold(db, groupId, userId);
  const done = await db.transaction(async tx => {
    // Même verrou que le lien : un lien et un retrait du même Discord passent l'un après l'autre
    await lockDiscord(tx, peek.discordId!);
    const [u] = await tx.select({ id: users.id, displayName: users.displayName, discordId: users.discordId, discordUsername: users.discordUsername })
      .from(users).innerJoin(groupMembers, and(eq(groupMembers.userId, users.id), eq(groupMembers.groupId, groupId)))
      .where(and(eq(users.id, userId), eq(users.placeholder, true)));
    if (!u?.discordId) throw notFound("Ce joueur n'est pas un compte sans connexion de la guilde.");
    const discordId = u.discordId;
    const label = u.discordUsername || u.displayName;
    const fiches = await tx.select({ id: groupCharacters.characterId, cls: characters.cls }).from(groupCharacters)
      .innerJoin(characters, eq(characters.id, groupCharacters.characterId))
      .where(and(eq(groupCharacters.groupId, groupId), eq(groupCharacters.userId, userId)));
    const ficheCls = new Map(fiches.map(f => [f.id, f.cls]));

    // Raids (passés compris) : inscription libre ; fiche → inscription pour la compo
    const mine = await tx.select({ s: raidSignups }).from(raidSignups).innerJoin(raids, eq(raids.id, raidSignups.raidId))
      .where(and(eq(raids.groupId, groupId), eq(raidSignups.userId, userId)));
    const byRaid = new Map<string, Map<string, string>>(); // raid → fiche → inscription remise
    for (const { s } of mine) {
      const [dup] = await tx.select({ id: raidSignups.id }).from(raidSignups).where(and(eq(raidSignups.raidId, s.raidId), eq(raidSignups.discordUserId, discordId)));
      let to = s.id;
      if (dup) { to = dup.id; await tx.delete(raidSignups).where(eq(raidSignups.id, s.id)); } // déjà un ✱ de ce Discord : on le garde
      else {
        await tx.update(raidSignups).set({
          userId: null, discordUserId: discordId, displayName: label, characterId: null,
          cls: s.cls || ficheCls.get(s.characterId ?? "") || "", updatedAt: now,
        }).where(eq(raidSignups.id, s.id));
      }
      if (s.characterId) (byRaid.get(s.raidId) ?? byRaid.set(s.raidId, new Map()).get(s.raidId)!).set(s.characterId, to);
    }
    // Compo : toute place d'une de ses fiches (inscrite ou non) passe sous l'inscription remise, ou sort
    const guildRaids = await tx.select({ id: raids.id, slots: raids.slots }).from(raids).where(eq(raids.groupId, groupId));
    for (const r of guildRaids) {
      const map = byRaid.get(r.id);
      if (!r.slots.some(sl => sl.characterId && ficheCls.has(sl.characterId))) continue;
      const slots: RaidSlot[] = [];
      for (const sl of r.slots) {
        if (!sl.characterId || !ficheCls.has(sl.characterId)) { slots.push(sl); continue; }
        const sid = map?.get(sl.characterId);
        if (sid && !slots.some(o => o.signupId === sid)) slots.push({ group: sl.group, pos: sl.pos, signupId: sid });
      }
      await tx.update(raids).set({ slots }).where(eq(raids.id, r.id));
    }

    // Sorties à venir (le perso d'une inscription sans compte est vide)
    const mineOutings = await tx.select({ s: outingSignups, o: outings }).from(outingSignups).innerJoin(outings, eq(outings.id, outingSignups.outingId))
      .where(and(eq(outings.groupId, groupId), gt(outings.expiresAt, now), eq(outingSignups.userId, userId)));
    for (const { s } of mineOutings) {
      const [dup] = await tx.select({ id: outingSignups.id }).from(outingSignups).where(and(eq(outingSignups.outingId, s.outingId), eq(outingSignups.discordUserId, discordId)));
      if (dup) await tx.delete(outingSignups).where(eq(outingSignups.id, s.id));
      else {
        await tx.update(outingSignups).set({ userId: null, discordUserId: discordId, displayName: label, characterId: null, characterName: "", cls: s.cls || ficheCls.get(s.characterId ?? "") || "" })
          .where(eq(outingSignups.id, s.id));
      }
    }

    // Votes de la guilde : u:<compte> → d:<Discord> (s'il y a déjà un vote libre, le plus récent l'emporte)
    const guildPolls = tx.select({ id: polls.id }).from(polls).where(eq(polls.groupId, groupId));
    const votes = await tx.select().from(pollVotes).where(and(eq(pollVotes.voterKey, `u:${userId}`), inArray(pollVotes.pollId, guildPolls)));
    const dkey = `d:${discordId}`;
    for (const v of votes) {
      const [free] = await tx.select().from(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, dkey)));
      if (free && free.updatedAt >= v.updatedAt) { await tx.delete(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, v.voterKey))); continue; }
      if (free) await tx.delete(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, dkey)));
      await tx.update(pollVotes).set({ voterKey: dkey, userId: null, discordUserId: discordId, name: label }).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, v.voterKey)));
    }
    const pollIds = [...new Set(votes.map(v => v.pollId))];
    if (pollIds.length) await tx.update(polls).set({ discordChangedAt: now }).where(inArray(polls.id, pollIds));

    // Fiches de la guilde (après les inscriptions), appartenance, joueur de la liste
    if (fiches.length) await tx.delete(characters).where(inArray(characters.id, fiches.map(f => f.id)));
    await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
    await tx.update(guildPlayers).set({ userId: null }).where(and(eq(guildPlayers.groupId, groupId), eq(guildPlayers.userId, userId)));
    const [other] = await tx.select({ g: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId)).limit(1);
    if (!other) await tx.delete(users).where(and(eq(users.id, userId), eq(users.placeholder, true)));
    return {
      raidIds: [...new Set(mine.map(m => m.s.raidId))], outings: mineOutings.map(m => m.o), votes: votes.length,
      restored: mine.length + mineOutings.length, fiches: fiches.length, deleted: !other, name: u.displayName, discordName: u.discordUsername ?? "",
    };
  });
  for (const id of done.raidIds) await touchRaid(db, id);
  for (const o of done.outings) await touchOuting(db, o);
  if (done.votes) bus.group({ t: "polls", g: groupId });
  bus.group({ t: "raids", g: groupId });
  if (done.outings.length) bus.group({ t: "outings", g: groupId });
  for (const e of ["group", "guild", "chars"] as const) bus.group({ t: e, g: groupId });
  return { restored: done.restored, fiches: done.fiches, deleted: done.deleted, name: done.name, discordName: done.discordName };
}

/**
 * Suppression d'une guilde du site (propriétaire), en une transaction : ses comptes sans connexion perdent leurs fiches rangées
 * dans cette guilde (tirées de sa liste du jeu), et ceux qui ne sont plus membres d'aucune autre guilde sont supprimés (sinon
 * ils resteraient, avec leur Discord et leurs fiches, sans que personne puisse les retirer). Sous le verrou du Discord de
 * chacun, comme le lien, le retrait et la reprise. Rend les membres de la guilde, pour prévenir leurs pages.
 */
export async function deleteGroup(db: DbOrTx, groupId: string): Promise<string[]> {
  return db.transaction(async tx => {
    const members = await tx.select({ id: users.id, placeholder: users.placeholder, discordId: users.discordId }).from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId)).where(eq(groupMembers.groupId, groupId));
    // Verrous dans un ordre fixe : deux suppressions de guilde qui partagent des comptes ne s'attendent pas l'une l'autre
    const phs = members.filter(m => m.placeholder && m.discordId).sort((a, b) => a.discordId!.localeCompare(b.discordId!));
    for (const p of phs) await lockDiscord(tx, p.discordId!);
    if (phs.length) {
      const ranged = tx.select({ id: groupCharacters.characterId }).from(groupCharacters)
        .where(and(eq(groupCharacters.groupId, groupId), inArray(groupCharacters.userId, phs.map(p => p.id))));
      await tx.delete(characters).where(inArray(characters.id, ranged));
    }
    await tx.delete(groups).where(eq(groups.id, groupId));
    for (const p of phs) {
      const [other] = await tx.select({ g: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, p.id)).limit(1);
      if (!other) await tx.delete(users).where(and(eq(users.id, p.id), eq(users.placeholder, true)));
    }
    return members.map(m => m.id);
  });
}

/** Pour les routes : retrait + journal « placeholder_removed » + pages ouvertes (le compte a pu disparaître, ses autres guildes sont prévenues). */
export async function removePlaceholderAs(db: Db, req: FastifyRequest, groupId: string, userId: string, actor: Actor, now = new Date()) {
  const r = await removePlaceholder(db, groupId, userId, actor, now);
  await audit(db, req, "placeholder_removed", {
    userId: actor.id, groupId, meta: { target: userId, name: r.name, discordName: r.discordName, restored: r.restored, fiches: r.fiches, deleted: r.deleted },
  });
  if (!r.deleted) await charsChanged(db, userId);
  await bus.membership(db, userId);
  return { restored: r.restored, fiches: r.fiches, deleted: r.deleted };
}
