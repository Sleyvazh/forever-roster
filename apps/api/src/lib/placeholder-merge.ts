import { type HealLine, type HealPlan, lineKey, type RaidHeals, type RaidPrep } from "@forever/game-data";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { DbOrTx, DbTx } from "../db/client";
import {
  characterRecipes, characters, craftOrders, groupCharacters, groupMembers, guildPlayers, healTemplates, lootCorrections, lootReceivers, manualLoot, outings, outingSignups, polls, pollVotes,
  raidAsks, raids, raidSignups, softReserves, softresEntries, tavernBets, tavernDuels, users, type RaidSlot,
} from "../db/schema";
import { promoteMain } from "./group-characters";
import { MAX_FICHES } from "./guild-links";
import { HttpError, notFound } from "./http";
import { charKey } from "./log-names";
import { touchOuting } from "./outings";
import { adoptPlayer, lockDiscord } from "./placeholders";
import { touchRaid } from "./signups";

/**
 * Reprise d'un compte sans connexion par le vrai compte du joueur (16/12/2026) : classement de chaque référence à `users`.
 * - move : la ligne passe telle quelle au vrai compte (`UPDATE … SET col = vrai WHERE col = ancien`) ;
 * - special : traitement propre à la table (fiches, appartenances, inscriptions, votes), écrit dans la reprise ;
 * - leave : rien à déplacer (session, jeton, appareil, auteur d'une action) ; le compte sans connexion n'a pas de ces lignes
 *   ou elles gardent leur auteur d'origine.
 * Un test lit les clés étrangères de la base : une nouvelle référence à `users` doit être classée ici, sinon il échoue.
 * Références sans clé étrangère (jsonb), invisibles de ce test et traitées à la main dans mergePlaceholder : `raids.council`
 * (comptes du conseil du butin) ; `tavern_bets.excluded` (uuid[] : joueurs exclus d'un pari, le compte sans
 * connexion y est remplacé par le vrai, sans doublon) ; `raids.slots`, `raids.heals`, `raids.prep` (fiches de boss) et `heal_templates.heals`
 * (persos, quand une fiche reprise est fondue dans la sienne). Une nouvelle colonne jsonb qui garde des identifiants
 * de comptes ou de fiches doit y être ajoutée.
 */
export type MergeRule = "move" | "special" | "leave";

export const MERGE_PLAN: Record<string, MergeRule> = {
  // special
  "characters.user_id": "special",
  "group_members.user_id": "special",
  "group_characters.user_id": "special",
  "raid_signups.user_id": "special",
  "outing_signups.user_id": "special",
  "poll_votes.user_id": "special",
  "guild_players.user_id": "special",
  // move
  "absences.user_id": "move",
  "tavern_duels.winner_user_id": "move",
  "tavern_duels.loser_user_id": "move",
  // Paris de la Taverne (16/12/2026) : les parts d'un pari suivent le joueur
  "tavern_bet_trades.user_id": "move",
  // Paris en or (17/12/2026) : ses dépôts et retraits suivent le joueur (son solde en or avec)
  "tavern_gold_moves.user_id": "move",
  "soft_reserves.user_id": "move",
  "raid_asks.user_id": "move",
  "bank_requests.user_id": "move",
  "craft_orders.requester_id": "move",
  "audit_events.user_id": "move",
  // leave
  "addon_ignored.user_id": "leave",
  "bank_requests.handled_by": "leave",
  // Avis sur les effets (24/12/2026) : donnés connecté, un compte sans connexion n'en a pas
  "bis_effect_ratings.user_id": "leave",
  "bis_weights.updated_by": "leave",
  "characters.level_fixed_by": "leave",
  "characters.origin_by": "leave",
  "craft_orders.taker_id": "leave",
  "device_pairings.user_id": "leave",
  "devices.user_id": "leave",
  "email_tokens.user_id": "leave",
  "feedback_seen.user_id": "leave",
  "game_cache_uploads.user_id": "leave",
  "game_guilds.linked_by": "leave",
  "game_hotfixes.contributor_id": "leave",
  "group_invites.created_by": "leave",
  "guild_bank.sent_by": "leave",
  "guild_bank_log.sent_by": "leave",
  "guild_bank_tabs.sent_by": "leave",
  "guild_link_proposals.proposed_by": "leave",
  "guild_links.by_id": "leave",
  "guild_players.created_by": "leave",
  "heal_templates.updated_by": "leave",
  "plan_templates.updated_by": "leave",
  "tactic_edits.updated_by": "leave",
  "images.owner_id": "leave",
  "item_overrides.updated_by": "leave",
  "journal_places.updated_by": "leave",
  "loot_corrections.created_by": "leave",
  "loot_exclusions.created_by": "leave",
  "loot_receivers.created_by": "leave",
  "manual_loot.created_by": "leave",
  "manual_presence.created_by": "leave",
  "oauth_states.user_id": "leave",
  "outings.created_by": "leave",
  "polls.created_by": "leave",
  "raid_asks.asked_by": "leave",
  "raid_logs.recorded_by": "leave",
  "raid_summaries.posted_by": "leave",
  "raid_templates.created_by": "leave",
  "raids.created_by": "leave",
  "reports.user_id": "leave",
  "sessions.user_id": "leave",
  "tavern_duels.relayed_by": "leave",
  "tavern_seasons.started_by": "leave",
  "tavern_bets.created_by": "leave",
  "tavern_bets.proposed_by": "leave",
  "tavern_bets.resolved_by": "leave",
  "tavern_toggles.by": "leave",
  // Paris en or : un compte sans connexion n'est jamais caissier, et l'auteur d'un geste de caisse le reste
  "groups.gold_cashier_user_id": "leave",
  "tavern_gold_moves.by_user_id": "leave",
  "tavern_gold_moves.settled_by": "leave",
  "users.placeholder_by": "leave",
};

/** Ce que la reprise a pris : noms des fiches, inscriptions (raids et sorties), guildes (identifiants, ordre d'adhésion). */
export interface Merged { fiches: string[]; signups: number; groups: string[] }

/**
 * Reprise (Compte & sécurité, retour OAuth de Discord) : le compte sans connexion `placeholderId` est fondu dans le vrai compte
 * `intoUserId`, puis supprimé. À appeler dans la transaction de la route, qui tient déjà `lockDiscord` (pris ici aussi).
 * Règles (MERGE_PLAN) :
 *  - fiches : elles passent sur son compte, rangées où elles l'étaient ; il garde son main dans une guilde où il en a un,
 *    sinon le main repris devient le sien. Une fiche du même perso qu'une des siennes (même GUID, ou la sienne faite à la
 *    main, sans GUID : même prénom, même classe, une seule qui réponde) y verse son historique (inscriptions, corrections du
 *    butin, réservations, « Demander à », duels, commandes, patrons, places de la compo), puis disparaît ; la sienne faite à
 *    la main prend le GUID ;
 *  - inscriptions aux raids et aux sorties, votes : sur son compte ; s'il était aussi inscrit (ou avait voté), la plus
 *    récente reste (`status_at`, `created_at`, `updated_at`), et la place de la compo de l'autre passe au perso gardé ;
 *  - joueur de la guilde fondu dans le sien, ou repris ; adhésions en « member » s'il n'y est pas déjà ;
 *  - chaque clé « move » : `UPDATE … SET col = compte WHERE col = compte sans connexion` ;
 *  - conseil du butin des raids (jsonb) : son compte remplace le compte sans connexion, une fois ;
 *  - exclus d'un pari de la Taverne (uuid[]) : idem, une fois.
 * 409 `discord_merge_full` si ses fiches dépasseraient MAX_FICHES : rien n'est fait.
 */
export async function mergePlaceholder(db: DbOrTx, placeholderId: string, intoUserId: string): Promise<Merged> {
  return db.transaction(async tx => {
    const [peek] = await tx.select({ discordId: users.discordId }).from(users).where(and(eq(users.id, placeholderId), eq(users.placeholder, true)));
    if (peek?.discordId) await lockDiscord(tx, peek.discordId);
    // Verrouillé : une fiche, une inscription ou une adhésion qui le viserait en même temps attend la fin de la reprise (et
    // échoue alors), au lieu d'être effacée avec lui
    const [ph] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, placeholderId), eq(users.placeholder, true))).for("update");
    const [into] = await tx.select({ id: users.id, displayName: users.displayName }).from(users).where(and(eq(users.id, intoUserId), eq(users.placeholder, false)));
    if (!ph || !into) throw notFound();

    const cols = { id: characters.id, name: characters.name, guid: characters.guid, addonKey: characters.addonKey, game: characters.game, cls: characters.cls };
    const theirs = await tx.select(cols).from(characters).where(eq(characters.userId, ph.id)).orderBy(asc(characters.sortOrder), asc(characters.createdAt));
    const mine = await tx.select({ ...cols, sortOrder: characters.sortOrder }).from(characters).where(eq(characters.userId, into.id));
    const mineByGuid = new Map(mine.filter(c => c.guid).map(c => [c.guid!, c]));
    // Le même perso sur son compte : même GUID ; sinon une fiche faite à la main (sans GUID) du même jeu, du même prénom et de
    // la même classe quand les deux en ont une. Si plusieurs de ses fiches répondent, on ne devine pas : les deux restent
    const byHand = new Set<string>(); // ses fiches déjà choisies (elles prennent le GUID)
    const sameChar = (c: typeof theirs[number]) => {
      if (c.guid && mineByGuid.has(c.guid)) return mineByGuid.get(c.guid)!;
      const found = mine.filter(f => !f.guid && !byHand.has(f.id) && f.game === c.game && charKey(f.game, f) === charKey(c.game, c) && (!f.cls || !c.cls || f.cls === c.cls));
      if (found.length !== 1) return null;
      byHand.add(found[0]!.id);
      return found[0]!;
    };
    const same = theirs.flatMap(c => { const to = sameChar(c); return to ? [{ from: c, to }] : []; });
    const moving = theirs.filter(c => !same.some(s => s.from === c));
    if (mine.length + moving.length > MAX_FICHES) {
      throw new HttpError(409, "Ce Discord porte un compte sans connexion dont les fiches dépasseraient la limite de {max} persos : supprime des fiches puis recommence.", { max: MAX_FICHES }, "discord_merge_full");
    }
    const groupIds = (await tx.select({ g: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, ph.id)).orderBy(asc(groupMembers.joinedAt))).map(r => r.g);
    const raidsTouched = new Set<string>();

    // 1. Le même perso qu'une de ses fiches : l'historique va sur la sienne, la fiche reprise est supprimée ; sa fiche faite à
    // la main prend le GUID (son addon et la liste de la guilde la retrouvent)
    for (const { from, to } of same) {
      await foldFiche(tx, from.id, to, raidsTouched);
      if (!to.guid && from.guid) await tx.update(characters).set({ guid: from.guid, updatedAt: new Date() }).where(eq(characters.id, to.id));
    }

    // 2. Ses fiches : rangées où elles l'étaient ; il garde son main dans une guilde où il en a un
    const mains = new Set((await tx.select({ g: groupCharacters.groupId }).from(groupCharacters)
      .where(and(eq(groupCharacters.userId, into.id), eq(groupCharacters.isMain, true)))).map(r => r.g));
    const rangedIn = [...new Set((await tx.select({ g: groupCharacters.groupId }).from(groupCharacters).where(eq(groupCharacters.userId, ph.id))).map(r => r.g))];
    const hasMain = rangedIn.filter(g => mains.has(g));
    if (hasMain.length) await tx.update(groupCharacters).set({ isMain: false }).where(and(eq(groupCharacters.userId, ph.id), inArray(groupCharacters.groupId, hasMain)));
    await tx.update(groupCharacters).set({ userId: into.id }).where(eq(groupCharacters.userId, ph.id));
    // Après les siennes dans « Mes persos » ; un lien d'addon déjà porté par une des siennes est oublié
    const top = Math.max(-1, ...mine.map(c => c.sortOrder));
    const keys = new Set(mine.map(c => c.addonKey).filter(Boolean));
    for (const [i, c] of moving.entries()) {
      await tx.update(characters).set({ userId: into.id, sortOrder: top + 1 + i, ...(c.addonKey && keys.has(c.addonKey) && { addonKey: null }), updatedAt: new Date() })
        .where(eq(characters.id, c.id));
    }
    // Un main fondu dans une de ses fiches rangée ailleurs : son premier perso de la guilde le devient
    for (const g of rangedIn) {
      const [main] = await tx.select({ id: groupCharacters.characterId }).from(groupCharacters)
        .where(and(eq(groupCharacters.groupId, g), eq(groupCharacters.userId, into.id), eq(groupCharacters.isMain, true)));
      if (!main) await promoteMain(tx, g, into.id);
    }

    // 3. Inscriptions aux raids (passés compris) : s'il était aussi inscrit, la plus récente reste
    const raidRows = await tx.select().from(raidSignups).where(eq(raidSignups.userId, ph.id));
    const slotMoves = new Map<string, Map<string, string | null>>(); // raid → perso de l'inscription retirée → perso gardé
    for (const s of raidRows) {
      const [m] = await tx.select().from(raidSignups).where(and(eq(raidSignups.raidId, s.raidId), eq(raidSignups.userId, into.id)));
      let drop: typeof s | null = null, keep = s;
      if (m && s.statusAt <= m.statusAt) { drop = s; keep = m; await tx.delete(raidSignups).where(eq(raidSignups.id, s.id)); }
      else {
        if (m) { drop = m; await tx.delete(raidSignups).where(eq(raidSignups.id, m.id)); }
        await tx.update(raidSignups).set({ userId: into.id, displayName: into.displayName }).where(eq(raidSignups.id, s.id));
      }
      if (drop?.characterId && drop.characterId !== keep.characterId) {
        (slotMoves.get(s.raidId) ?? slotMoves.set(s.raidId, new Map()).get(s.raidId)!).set(drop.characterId, keep.characterId);
      }
      raidsTouched.add(s.raidId);
    }
    for (const [raidId, map] of slotMoves) {
      const [r] = await tx.select({ slots: raids.slots }).from(raids).where(eq(raids.id, raidId));
      if (r) await tx.update(raids).set({ slots: remapSlots(r.slots, map) }).where(eq(raids.id, raidId));
    }

    // 4. Inscriptions aux sorties : la plus récente reste
    const outingRows = await tx.select({ s: outingSignups, o: outings }).from(outingSignups)
      .innerJoin(outings, eq(outings.id, outingSignups.outingId)).where(eq(outingSignups.userId, ph.id));
    for (const { s } of outingRows) {
      const [m] = await tx.select().from(outingSignups).where(and(eq(outingSignups.outingId, s.outingId), eq(outingSignups.userId, into.id)));
      if (m && s.createdAt <= m.createdAt) { await tx.delete(outingSignups).where(eq(outingSignups.id, s.id)); continue; }
      if (m) await tx.delete(outingSignups).where(eq(outingSignups.id, m.id));
      await tx.update(outingSignups).set({ userId: into.id, displayName: into.displayName }).where(eq(outingSignups.id, s.id));
    }

    // 5. Votes : u:<compte sans connexion> → u:<compte> ; s'il avait aussi voté, le plus récent reste
    const votes = await tx.select().from(pollVotes).where(eq(pollVotes.userId, ph.id));
    const key = `u:${into.id}`;
    for (const v of votes) {
      const [m] = await tx.select().from(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, key)));
      if (m && v.updatedAt <= m.updatedAt) { await tx.delete(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, v.voterKey))); continue; }
      if (m) await tx.delete(pollVotes).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, key)));
      await tx.update(pollVotes).set({ voterKey: key, userId: into.id }).where(and(eq(pollVotes.pollId, v.pollId), eq(pollVotes.voterKey, v.voterKey)));
    }
    const pollIds = [...new Set(votes.map(v => v.pollId))];
    if (pollIds.length) await tx.update(polls).set({ discordChangedAt: new Date() }).where(inArray(polls.id, pollIds));

    // 6. Joueur de la guilde (Membres › Guilde) : fondu dans le sien, ou repris
    for (const p of await tx.select({ id: guildPlayers.id, g: guildPlayers.groupId }).from(guildPlayers).where(eq(guildPlayers.userId, ph.id))) {
      await adoptPlayer(tx, p.g, p.id, into.id);
    }

    // 7. Adhésions : membre s'il ne l'est pas déjà (son rôle gardé sinon)
    for (const g of groupIds) await tx.insert(groupMembers).values({ groupId: g, userId: into.id, role: "member" }).onConflictDoNothing();
    await tx.delete(groupMembers).where(eq(groupMembers.userId, ph.id));

    // 8. Clés « move » : telles quelles
    for (const [k, rule] of Object.entries(MERGE_PLAN)) {
      if (rule !== "move") continue;
      const [table, col] = k.split(".") as [string, string];
      await tx.execute(sql`UPDATE ${sql.identifier(table)} SET ${sql.identifier(col)} = ${into.id}::uuid WHERE ${sql.identifier(col)} = ${ph.id}::uuid`);
    }

    // 9. Références en jsonb (hors MERGE_PLAN) : le conseil du butin des raids (une fois chacun)
    const inCouncil = sql`${raids.council} @> ${JSON.stringify([ph.id])}::jsonb`;
    for (const r of await tx.select({ id: raids.id, council: raids.council }).from(raids).where(inCouncil)) {
      await tx.update(raids).set({ council: [...new Set((r.council ?? []).map(id => (id === ph.id ? into.id : id)))] }).where(eq(raids.id, r.id));
    }

    // Exclus des paris de la Taverne (uuid[]) : son compte remplace le compte sans connexion, sans doublon (l'ordre est gardé)
    const inExcluded = sql`${ph.id}::uuid = ANY(${tavernBets.excluded})`;
    for (const b of await tx.select({ id: tavernBets.id, excluded: tavernBets.excluded }).from(tavernBets).where(inExcluded)) {
      await tx.update(tavernBets).set({ excluded: [...new Set(b.excluded.map(id => (id === ph.id ? into.id : id)))] }).where(eq(tavernBets.id, b.id));
    }

    // 10. Plus rien de « move » ou « special » ne doit le viser, ni un conseil du butin, ni un pari : sinon sa suppression effacerait (ou
    // laisserait pointer vers lui) une donnée oubliée, et la reprise est annulée
    for (const [k, rule] of Object.entries(MERGE_PLAN)) {
      if (rule === "leave") continue;
      const [table, col] = k.split(".") as [string, string];
      const left = await tx.execute(sql`SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(col)} = ${ph.id}::uuid LIMIT 1`);
      if (left.rows.length) throw new Error(`Reprise du compte sans connexion : ${k} le vise encore`);
    }
    if ((await tx.select({ id: raids.id }).from(raids).where(inCouncil).limit(1)).length) throw new Error("Reprise du compte sans connexion : raids.council le vise encore");
    if ((await tx.select({ id: tavernBets.id }).from(tavernBets).where(inExcluded).limit(1)).length) throw new Error("Reprise du compte sans connexion : tavern_bets.excluded le vise encore");
    await tx.delete(users).where(eq(users.id, ph.id));

    // Annonces Discord à refaire (les pages ouvertes : prévenues par la route, après l'enregistrement)
    for (const id of raidsTouched) await touchRaid(tx, id);
    for (const { o } of outingRows) await touchOuting(tx, o);
    return { fiches: theirs.map(c => c.name), signups: raidRows.length + outingRows.length, groups: groupIds };
  });
}

/**
 * Fiche reprise du même perso qu'une des siennes (même GUID, ou faite à la main) : tout ce qui la vise passe sur la sienne (une
 * réservation ou une demande en double est retirée), clés étrangères comme références en jsonb (compo, plans des soins des
 * raids et des modèles, fiches de boss) ; la sienne prend sa place dans la guilde si elle n'est rangée nulle part, puis la
 * fiche reprise est supprimée.
 */
async function foldFiche(tx: DbTx, fromId: string, to: { id: string; name: string }, raidsTouched: Set<string>) {
  const [ranged] = await tx.select({ g: groupCharacters.groupId }).from(groupCharacters).where(eq(groupCharacters.characterId, to.id));
  if (!ranged) await tx.update(groupCharacters).set({ characterId: to.id }).where(eq(groupCharacters.characterId, fromId));
  await tx.update(raidSignups).set({ characterId: to.id }).where(eq(raidSignups.characterId, fromId));
  await tx.update(outingSignups).set({ characterId: to.id, characterName: to.name }).where(eq(outingSignups.characterId, fromId));
  await tx.update(lootCorrections).set({ characterId: to.id }).where(eq(lootCorrections.characterId, fromId));
  await tx.update(lootReceivers).set({ characterId: to.id }).where(eq(lootReceivers.characterId, fromId));
  await tx.update(manualLoot).set({ characterId: to.id }).where(eq(manualLoot.characterId, fromId));
  await tx.execute(sql`INSERT INTO manual_presence (raid_id, character_id, created_by, created_by_name, created_at)
    SELECT raid_id, ${to.id}::uuid, created_by, created_by_name, created_at FROM manual_presence WHERE character_id = ${fromId}::uuid ON CONFLICT DO NOTHING`);
  await tx.execute(sql`DELETE FROM soft_reserves s WHERE s.character_id = ${fromId}::uuid
    AND EXISTS (SELECT 1 FROM soft_reserves o WHERE o.raid_id = s.raid_id AND o.item_id = s.item_id AND o.character_id = ${to.id}::uuid)`);
  await tx.update(softReserves).set({ characterId: to.id }).where(eq(softReserves.characterId, fromId));
  await tx.execute(sql`DELETE FROM softres_entries s WHERE s.character_id = ${fromId}::uuid
    AND EXISTS (SELECT 1 FROM softres_entries o WHERE o.raid_id = s.raid_id AND o.item_id = s.item_id AND o.character_id = ${to.id}::uuid)`);
  await tx.update(softresEntries).set({ characterId: to.id }).where(eq(softresEntries.characterId, fromId));
  await tx.execute(sql`DELETE FROM raid_asks a WHERE a.character_id = ${fromId}::uuid
    AND EXISTS (SELECT 1 FROM raid_asks o WHERE o.raid_id = a.raid_id AND o.character_id = ${to.id}::uuid)`);
  await tx.update(raidAsks).set({ characterId: to.id }).where(eq(raidAsks.characterId, fromId));
  await tx.update(tavernDuels).set({ winnerCharacterId: to.id }).where(eq(tavernDuels.winnerCharacterId, fromId));
  await tx.update(tavernDuels).set({ loserCharacterId: to.id }).where(eq(tavernDuels.loserCharacterId, fromId));
  await tx.update(craftOrders).set({ characterId: to.id }).where(eq(craftOrders.characterId, fromId));
  const recipes = await tx.select().from(characterRecipes).where(eq(characterRecipes.characterId, fromId));
  if (recipes.length) await tx.insert(characterRecipes).values(recipes.map(r => ({ ...r, characterId: to.id }))).onConflictDoNothing();
  // Compo : sa place passe à la sienne (sans doublon)
  const placed = await tx.select({ id: raids.id, slots: raids.slots }).from(raids)
    .where(sql`${raids.slots} @> ${JSON.stringify([{ characterId: fromId }])}::jsonb`);
  for (const r of placed) {
    await tx.update(raids).set({ slots: remapSlots(r.slots, new Map([[fromId, to.id]])) }).where(eq(raids.id, r.id));
    raidsTouched.add(r.id);
  }
  // Plans des soins et fiches de boss : ses lignes, ses tanks et ses tâches passent à la sienne. Les prénoms envoyés à l'addon
  // ne changent pas (même perso) : la version de chaque plan et de chaque fiche reste ; celle de l'ensemble du plan
  // (`updatedAt`) bouge, pour qu'une page ouverte sur l'ancien plan recharge au lieu de l'écraser
  const mentions = (col: typeof raids.heals | typeof raids.prep | typeof healTemplates.heals) => sql`position(${fromId} in ${col}::text) > 0`;
  for (const r of await tx.select({ id: raids.id, heals: raids.heals, prep: raids.prep }).from(raids).where(or(mentions(raids.heals), mentions(raids.prep)))) {
    const heals = remapHeals(r.heals, fromId, to.id);
    await tx.update(raids).set({
      heals: JSON.stringify(heals) === JSON.stringify(r.heals) ? r.heals : { ...heals, updatedAt: new Date().toISOString() },
      prep: remapPrep(r.prep, fromId, to.id),
    }).where(eq(raids.id, r.id));
    raidsTouched.add(r.id);
  }
  for (const t of await tx.select({ id: healTemplates.id, heals: healTemplates.heals }).from(healTemplates).where(mentions(healTemplates.heals))) {
    await tx.update(healTemplates).set({ heals: remapHeals(t.heals, fromId, to.id) }).where(eq(healTemplates.id, t.id));
  }
  await tx.delete(characters).where(eq(characters.id, fromId));
}

/** Plan des soins : le perso `from` devient `to` (lignes et tanks soignés) ; une ligne en double (même perso) n'est gardée qu'une fois. */
function remapHeals(h: RaidHeals, from: string, to: string): RaidHeals {
  const plan = (p: HealPlan): HealPlan => {
    const seen = new Set<string>();
    const lines: HealLine[] = [];
    for (const l of p.lines) {
      const line = { ...l, characterId: l.characterId === from ? to : l.characterId, tanks: [...new Set(l.tanks.map(t => (t === from ? to : t)))] };
      if (seen.has(lineKey(line))) continue;
      seen.add(lineKey(line));
      lines.push(line);
    }
    return { ...p, lines };
  };
  return { ...h, base: plan(h.base), bosses: h.bosses.map(b => ({ ...b, plan: plan(b.plan) })) };
}

/** Fiches de boss (préparation) : le perso `from` devient `to` dans chaque tâche, sans doublon. */
function remapPrep(p: RaidPrep, from: string, to: string): RaidPrep {
  return { ...p, bosses: p.bosses.map(b => ({ ...b, rows: b.rows.map(r => ({ ...r, characterIds: [...new Set(r.characterIds.map(id => (id === from ? to : id)))] })) })) };
}

/** Places de la compo : un perso remplacé par un autre (null : sa place sort), sans doublon de perso. */
function remapSlots(slots: RaidSlot[], map: Map<string, string | null>): RaidSlot[] {
  const seen = new Set<string>();
  const out: RaidSlot[] = [];
  for (const sl of slots) {
    let next = sl;
    if (sl.characterId && map.has(sl.characterId)) {
      const to = map.get(sl.characterId);
      if (!to) continue;
      next = { group: sl.group, pos: sl.pos, characterId: to };
    }
    if (next.characterId) { if (seen.has(next.characterId)) continue; seen.add(next.characterId); }
    out.push(next);
  }
  return out;
}
