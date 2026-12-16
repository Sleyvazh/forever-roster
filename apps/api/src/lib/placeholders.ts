import { gameName } from "@forever/game-data";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client";
import {
  characters, groupCharacters, groupMembers, guildLinks, guildPlayers, outings, outingSignups, polls, pollVotes, raids, raidSignups, users, type RaidSlot,
} from "../db/schema";
import { bus } from "./events";
import { activeMember, createFicheFor, lockFiche, refuseFiche, resolved } from "./guild-links";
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
      }
      (placed.get(s.raidId) ?? placed.set(s.raidId, new Map()).get(s.raidId)!).set(s.id, to);
    }
    // Compo : la place d'une inscription libre passe sous la fiche, ou sort faute de fiche (sans doublon de fiche)
    for (const [raidId, byId] of placed) {
      const [r] = await tx.select({ slots: raids.slots }).from(raids).where(eq(raids.id, raidId));
      const seen = new Set<string>();
      const slots: RaidSlot[] = [];
      for (const sl of r?.slots ?? []) {
        const next: RaidSlot | null = sl.signupId && byId.has(sl.signupId)
          ? (byId.get(sl.signupId) ? { group: sl.group, pos: sl.pos, characterId: byId.get(sl.signupId)! } : null)
          : sl;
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
 * Un Discord qui a une inscription libre (✱) dans la guilde : pseudo et date de sa dernière inscription ou de son dernier vote,
 * nombre de raids. account : le compte du site qui porte ce Discord (lié par OAuth, ou compte sans connexion). Le pseudo du
 * site d'un vrai compte qui n'est pas dans la guilde n'est pas donné (displayName vide) : on dit seulement qu'il existe.
 */
export interface DiscordGuest {
  discordUserId: string; name: string; lastAt: string; raids: number;
  account: { userId: string; displayName: string; member: boolean; placeholder: boolean } | null;
}

/**
 * Inscrits Discord de la guilde (Membres › Guilde, page d'un raid) : les Discord qui ont une inscription de raid (passée
 * comprise), une inscription de sortie ou un vote de sondage libres dans la guilde ; le plus récent d'abord.
 */
export async function discordGuests(db: Tx, groupId: string): Promise<DiscordGuest[]> {
  const raidRows = await db.select({ d: raidSignups.discordUserId, name: raidSignups.displayName, at: raidSignups.updatedAt }).from(raidSignups)
    .innerJoin(raids, eq(raids.id, raidSignups.raidId))
    .where(and(eq(raids.groupId, groupId), isNull(raidSignups.userId), isNotNull(raidSignups.discordUserId)));
  const outingRows = await db.select({ d: outingSignups.discordUserId, name: outingSignups.displayName, at: outingSignups.createdAt }).from(outingSignups)
    .innerJoin(outings, eq(outings.id, outingSignups.outingId))
    .where(and(eq(outings.groupId, groupId), isNull(outingSignups.userId), isNotNull(outingSignups.discordUserId)));
  const voteRows = await db.select({ d: pollVotes.discordUserId, name: pollVotes.name, at: pollVotes.updatedAt }).from(pollVotes)
    .innerJoin(polls, eq(polls.id, pollVotes.pollId))
    .where(and(eq(polls.groupId, groupId), isNull(pollVotes.userId), isNotNull(pollVotes.discordUserId), like(pollVotes.voterKey, "d:%")));

  const byId = new Map<string, { name: string; at: Date; raids: number }>();
  const add = (rows: { d: string | null; name: string; at: Date }[], raid: boolean) => {
    for (const r of rows) {
      const e = byId.get(r.d!) ?? { name: r.name, at: r.at, raids: 0 };
      if (r.at > e.at) { e.name = r.name; e.at = r.at; }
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
      discordUserId: d, name: e.name, lastAt: e.at.toISOString(), raids: e.raids,
      account: a ? { userId: a.id, displayName: member || a.placeholder ? a.displayName : "", member, placeholder: a.placeholder } : null,
    };
  });
}

/** Deux opérations sur le même Discord (lien, rattachement) passent l'une après l'autre, jusqu'à la fin de la transaction. */
async function lockDiscord(db: DbOrTx, discordUserId: string) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`discord-guest:${discordUserId}`}))`);
}

/**
 * « 🔗 Lier… » (①) ou « Créer sa fiche… » pour un inscrit Discord (③), par un officier : `guids[0]` est le perso choisi (son
 * main), les autres ses alts. En une transaction :
 *  - le compte sans connexion de ce Discord est réutilisé (lié dans une autre guilde), sinon créé : prénom du perso choisi,
 *    pseudo Discord le plus récent, « créé par » l'officier ; il devient membre de la guilde ;
 *  - une fiche par perso, comme « Créer sa fiche… » (le perso choisi d'abord : il est le main) ;
 *  - le joueur sans compte du perso choisi (Membres › Guilde) prend ce compte, avec ses liens et son main ;
 *  - ses inscriptions libres de la guilde sont rattachées (adoptGuestSignups).
 * Refusé si ce Discord est celui d'un vrai compte, ou si un perso n'est plus dans la guilde, a déjà une fiche, ou est à un
 * joueur qui a un compte. `discordName` : le pseudo Discord (pour le journal).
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
    for (const m of list) {
      await refuseFiche(tx, r, m);
      // Le perso d'un joueur qui a un compte (même déclaré, sans fiche) : c'est à lui de créer sa fiche
      const key = r.personOf.get(m.guid);
      if (key?.startsWith("u:") && key !== `u:${owner?.id}`) {
        throw conflict("{name} est à {account}, qui a un compte : il crée sa fiche lui-même.", { name: m.name, account: r.memberUser.get(key.slice(2))?.displayName ?? N("un joueur") });
      }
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

/** Un joueur sans compte de la guilde devient celui de ce compte ; s'il en a déjà un, il y est fondu (liens, main s'il n'en a pas). */
async function adoptPlayer(db: Tx, groupId: string, playerId: string, userId: string) {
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
