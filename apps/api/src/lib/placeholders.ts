import { and, asc, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, outings, outingSignups, polls, pollVotes, raids, raidSignups, type RaidSlot } from "../db/schema";
import { bus } from "./events";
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
export async function adoptGuestSignups(db: Db, groupId: string, user: { id: string; displayName: string }, discordUserId: string, now = new Date()): Promise<Converted> {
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
