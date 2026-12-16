/**
 * Reprise d'un compte sans connexion par le vrai compte du joueur (16/12/2026) : classement de chaque référence à `users`.
 * - move : la ligne passe telle quelle au vrai compte (`UPDATE … SET col = vrai WHERE col = ancien`) ;
 * - special : traitement propre à la table (fiches, appartenances, inscriptions, votes), écrit dans la reprise ;
 * - leave : rien à déplacer (session, jeton, appareil, auteur d'une action) ; le compte sans connexion n'a pas de ces lignes
 *   ou elles gardent leur auteur d'origine.
 * Un test lit les clés étrangères de la base : une nouvelle référence à `users` doit être classée ici, sinon il échoue.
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
  "soft_reserves.user_id": "move",
  "raid_asks.user_id": "move",
  "bank_requests.user_id": "move",
  "craft_orders.requester_id": "move",
  "audit_events.user_id": "move",
  // leave
  "addon_ignored.user_id": "leave",
  "bank_requests.handled_by": "leave",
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
  "images.owner_id": "leave",
  "item_overrides.updated_by": "leave",
  "loot_corrections.created_by": "leave",
  "loot_exclusions.created_by": "leave",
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
  "users.placeholder_by": "leave",
};
