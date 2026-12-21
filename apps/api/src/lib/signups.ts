import { classesOf, instanceKey, isValidSpecFor, roleOf, SIGNUP_STATUSES, type SignupStatus } from "@forever/game-data";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { characters, groupCharacters, groups, raidChannels, raids, raidSignups, users } from "../db/schema";
import { CHANNEL_OF_RAID, EFFECTIVE_CHANNEL, queueDeletions } from "./channels";
import { ensureInGroup } from "./group-characters";
import { badRequest } from "./http";
import { bus } from "./events";

/**
 * Inscriptions aux raids. Toute la logique est ici pour être partagée par le site et, plus tard,
 * par le bot Discord : mêmes règles, mêmes contrôles, quelle que soit l'origine de l'inscription.
 */

/** Signale un changement au bot Discord (l'annonce du raid sera republiée). */
export async function touchRaid(db: Pick<Db, "update">, raidId: string) {
  const [r] = await db.update(raids).set({ discordChangedAt: new Date() }).where(eq(raids.id, raidId)).returning({ g: raids.groupId });
  // Et aux pages ouvertes du site
  if (r) bus.group({ t: "raid", g: r.g, r: raidId });
}

export const signupInput = z.object({
  status: z.enum(SIGNUP_STATUSES),
  characterId: z.uuid().nullable().optional(),
  spec: z.string().trim().max(20).optional(),
  note: z.string().trim().max(100).optional(),
});
export type SignupInput = z.infer<typeof signupInput>;

/**
 * `status_at` (heure du dernier changement de statut) dans la mise à jour d'une ré-inscription : il ne bouge que si le
 * statut change (une autre spé ou une autre note ne comptent pas). Sert à l'addon (ligne FRG Y) et au relais des inscriptions faites en jeu.
 */
const statusAtOnConflict = sql`case when ${raidSignups.status} is distinct from excluded.status then now() else ${raidSignups.statusAt} end`;

/** Inscription (ou mise à jour) d'un joueur du site avec l'un de SES persos. */
export async function signUpSiteUser(db: Db, raidId: string, user: { id: string; displayName: string }, input: SignupInput) {
  let cls = "", spec = "", characterId: string | null = null;
  if (input.characterId) {
    const [ch] = await db.select({ id: characters.id, cls: characters.cls, spec1: characters.spec1, game: characters.game }).from(characters)
      .where(and(eq(characters.id, input.characterId), eq(characters.userId, user.id)));
    if (!ch) throw badRequest("Ce personnage n'est pas à toi.");
    if (!ch.cls) throw badRequest("Choisis d'abord la classe de ce personnage.");
    cls = ch.cls; characterId = ch.id;
    spec = input.spec ?? ch.spec1;
    if (spec && !isValidSpecFor(ch.game, cls, spec)) throw badRequest("La spé « {spec} » n'existe pas pour {cls}.", { spec, cls });
  } else if (input.status !== "absent") {
    throw badRequest("Choisis le personnage avec lequel tu t'inscris.");
  }
  // Le perso doit être rangé dans ce groupe ; sans groupe, il y entre (main si le joueur n'en a pas encore)
  if (characterId) {
    const [r] = await db.select({ groupId: raids.groupId }).from(raids).where(eq(raids.id, raidId));
    if (r && await ensureInGroup(db, r.groupId, characterId, user.id)) bus.group({ t: "chars", g: r.groupId });
  }
  const values = { raidId, userId: user.id, displayName: user.displayName, characterId, cls, spec, status: input.status, note: input.note ?? "", updatedAt: new Date() };
  const [row] = await db.insert(raidSignups).values(values)
    .onConflictDoUpdate({ target: [raidSignups.raidId, raidSignups.userId], set: { ...values, statusAt: statusAtOnConflict } })
    .returning();
  await touchRaid(db, raidId);
  return row!;
}

/**
 * Inscription libre depuis Discord, sans compte sur le site : on garde l'identifiant Discord,
 * le pseudo affiché, la classe et la spé choisies dans le bot.
 */
export async function signUpDiscordGuest(db: Db, raidId: string, who: { discordUserId: string; displayName: string },
  input: { status: SignupStatus; cls?: string; spec?: string }) {
  const cls = input.cls ?? "", spec = input.spec ?? "";
  if (input.status !== "absent") {
    const [g] = await db.select({ game: groups.game }).from(raids).innerJoin(groups, eq(groups.id, raids.groupId)).where(eq(raids.id, raidId));
    const game = g?.game ?? "forever";
    if (!classesOf(game).includes(cls)) throw badRequest("Choisis ta classe.");
    if (!spec || !isValidSpecFor(game, cls, spec)) throw badRequest("Choisis une spé de ta classe.");
  }
  const values = {
    raidId, userId: null, discordUserId: who.discordUserId, displayName: who.displayName.slice(0, 64) || "Joueur Discord",
    characterId: null, cls, spec, status: input.status, note: "", updatedAt: new Date(),
  };
  const [row] = await db.insert(raidSignups).values(values)
    .onConflictDoUpdate({ target: [raidSignups.raidId, raidSignups.discordUserId], set: { ...values, statusAt: statusAtOnConflict } })
    .returning();
  await touchRaid(db, raidId);
  return row!;
}

/** Dernier choix d'inscription d'un joueur (21/12/2026) : un perso et sa spé, ou classe et spé pour un inscrit sans compte. */
export interface LastChoice { characterId: string | null; cls: string; spec: string }

/**
 * Les choix passés d'un joueur dans la guilde, du raid le plus récent au plus ancien (date prévue, sinon création),
 * hors du raid donné : ses inscriptions avec un perso (compte du site), ou avec classe et spé (inscription libre,
 * par identifiant Discord). Un « Absent » sans perso n'est pas un choix. Rien n'est gardé à part : les inscriptions
 * faites sur le site ou relevées en jeu comptent aussi.
 */
export async function pastChoices(db: Db, raid: { id: string; groupId: string }, who: { userId: string } | { discordUserId: string }): Promise<(LastChoice & { raidName: string })[]> {
  const mine = "userId" in who
    ? and(eq(raidSignups.userId, who.userId), isNotNull(raidSignups.characterId))
    : and(eq(raidSignups.discordUserId, who.discordUserId), isNull(raidSignups.userId), ne(raidSignups.cls, ""), ne(raidSignups.spec, ""));
  return db.select({ characterId: raidSignups.characterId, cls: raidSignups.cls, spec: raidSignups.spec, raidName: raids.name })
    .from(raidSignups).innerJoin(raids, eq(raids.id, raidSignups.raidId))
    .where(and(eq(raids.groupId, raid.groupId), ne(raids.id, raid.id), mine))
    .orderBy(desc(sql`coalesce(${raids.scheduledAt}, ${raids.createdAt})`), desc(raidSignups.updatedAt)).limit(200);
}

/** Parmi les choix encore possibles (`ok`), celui du dernier raid du même nom, sinon le plus récent de la guilde. */
export function pickLast<T extends { raidName: string }>(rows: T[], raidName: string, ok: (r: T) => boolean): T | null {
  const valid = rows.filter(ok), key = instanceKey(raidName);
  return valid.find(r => instanceKey(r.raidName) === key) ?? valid[0] ?? null;
}

export interface SignupView {
  id: string; userId: string | null; discordUserId: string | null; displayName: string; characterId: string | null; characterName: string | null;
  /** Royaume du perso (Roster : nom en jeu « Prénom-Royaume » de l'export pour l'addon). */
  characterRealm: string | null;
  cls: string; spec: string; role: string | null; status: SignupStatus; note: string; createdAt: Date;
  /** Compte sans connexion (16/12/2026) : son pseudo Discord (étiquette « sans compte ») ; null pour un compte ou un inscrit libre. */
  placeholder: string | null;
}

/** Inscriptions d'un raid, dans l'ordre d'arrivée (comme Raid-Helper). */
export async function listSignups(db: Db, raidId: string): Promise<SignupView[]> {
  const rows = await db.select({
    id: raidSignups.id, userId: raidSignups.userId, discordUserId: raidSignups.discordUserId, displayName: raidSignups.displayName, characterId: raidSignups.characterId,
    characterName: characters.name, characterRealm: characters.realm, cls: raidSignups.cls, spec: raidSignups.spec, status: raidSignups.status, note: raidSignups.note, createdAt: raidSignups.createdAt,
    ph: users.placeholder, discordName: users.discordUsername,
  }).from(raidSignups).leftJoin(characters, eq(characters.id, raidSignups.characterId)).leftJoin(users, eq(users.id, raidSignups.userId))
    .where(eq(raidSignups.raidId, raidId)).orderBy(asc(raidSignups.createdAt));
  return rows.map(({ ph, discordName, ...r }) => ({ ...r, role: r.spec ? roleOf(r.spec) : null, placeholder: ph ? discordName || r.displayName : null }));
}

/** Nombre d'inscrits par statut pour une liste de raids, et le statut de l'utilisateur courant. */
export async function signupSummary(db: Db, raidIds: string[], userId: string) {
  type Summary = { counts: Partial<Record<SignupStatus, number>>; mine: SignupStatus | null; roles: { Tank: number; Heal: number; DPS: number } };
  if (!raidIds.length) return new Map<string, Summary>();
  const rows = await db.select({ raidId: raidSignups.raidId, status: raidSignups.status, spec: raidSignups.spec, n: sql<number>`count(*)::int`, mine: sql<boolean>`bool_or(${raidSignups.userId} = ${userId})` })
    .from(raidSignups).where(inArray(raidSignups.raidId, raidIds)).groupBy(raidSignups.raidId, raidSignups.status, raidSignups.spec);
  const out = new Map<string, Summary>();
  for (const r of rows) {
    const e = out.get(r.raidId) ?? { counts: {}, mine: null, roles: { Tank: 0, Heal: 0, DPS: 0 } };
    e.counts[r.status] = (e.counts[r.status] ?? 0) + r.n;
    if (r.mine) e.mine = r.status;
    // Rôles de ceux qui viennent (présent, en retard)
    const role = r.spec ? roleOf(r.spec) : null;
    if (role && (r.status === "present" || r.status === "late")) e.roles[role] += r.n;
    out.set(r.raidId, e);
  }
  return out;
}

/** Retire les inscriptions d'un joueur aux raids d'un groupe (il a quitté le groupe ou en a été retiré). */
export async function dropSignupsInGroup(db: Db, groupId: string, userId: string) {
  const groupRaids = db.select({ id: raids.id }).from(raids).where(eq(raids.groupId, groupId));
  await db.delete(raidSignups).where(and(eq(raidSignups.userId, userId), inArray(raidSignups.raidId, groupRaids)));
  await db.update(raids).set({ discordChangedAt: new Date() }).where(eq(raids.groupId, groupId));
  bus.group({ t: "raids", g: groupId });
}

/**
 * Met en file de suppression les annonces Discord déjà publiées pour les raids d'un groupe qui ne sont plus dans
 * leur salon effectif (salon du groupe délié ou changé), ou toutes avec `all` (groupe supprimé) : le bot les efface,
 * pour ne pas laisser de boutons morts.
 * À appeler après avoir changé le salon.
 */
export async function retireAnnouncements(db: Db, groupId: string, opts: { all?: boolean } = {}) {
  const rows = await db.select({ id: raids.id, channelId: raids.discordChannelId, messageId: raids.discordMessageId }).from(raids)
    .innerJoin(groups, eq(groups.id, raids.groupId)).leftJoin(raidChannels, CHANNEL_OF_RAID)
    .where(and(eq(raids.groupId, groupId), isNotNull(raids.discordMessageId), isNotNull(raids.discordChannelId),
      opts.all ? undefined : sql`${raids.discordChannelId} IS DISTINCT FROM ${EFFECTIVE_CHANNEL}`));
  await queueDeletions(db, rows);
}
