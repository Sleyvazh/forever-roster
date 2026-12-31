import type { FastifyRequest } from "fastify";
import type { Db } from "../db/client";
import { auditEvents } from "../db/schema";

export type AuditType =
  | "register" | "email_verified" | "login_success" | "login_failure" | "login_locked" | "logout"
  | "password_changed" | "password_reset_requested" | "password_reset"
  | "session_revoked" | "sessions_revoked_all"
  | "battlenet_login" | "battlenet_linked" | "battlenet_unlinked" | "discord_linked" | "discord_unlinked" | "account_created_battlenet"
  | "group_created" | "group_renamed" | "group_joined" | "group_left" | "group_role_changed" | "group_member_removed"
  | "invite_created" | "invite_revoked" | "raid_created" | "raid_deleted" | "group_discord_linked" | "group_discord_unlinked"
  | "raid_template_created" | "raid_template_updated" | "raid_template_deleted" | "raid_roster_published" | "raid_roster_unpublished"
  | "template_discord_linked" | "template_discord_unlinked" | "group_raid_channels"
  | "group_character_changed" | "group_loot_settings" | "group_nudge_settings" | "raid_nudged" | "raid_ask_sent" | "group_orders_linked" | "group_orders_unlinked" | "group_outings_linked" | "group_outings_unlinked" | "group_polls_linked" | "group_polls_unlinked" | "poll_end_changed" | "group_creators" | "group_lang" | "raid_council"
  | "loot_count_corrected" | "loot_history_imported" | "loot_receiver_changed"
  // Bilan rempli à la main (22/12/2026)
  // Réservations collées depuis Softres.it (28/12/2026)
  | "softres_imported" | "softres_removed"
  | "manual_loot_added" | "manual_loot_changed" | "manual_loot_removed" | "manual_presence_set" | "raid_logs_swapped"
  // Quêtes de guilde (retirées le 08/12/2026) : gardés pour les lignes déjà au journal
  | "quest_created" | "quest_updated" | "quest_cancelled" | "quest_closed" | "quest_taker_removed" | "group_quests_linked" | "group_quests_unlinked"
  | "raid_summary_posted" | "raid_summary_removed"
  | "heal_template_saved" | "heal_template_deleted"
  // Journal de raid (19/12/2026) : un officier retouche (ou rend à la base) un bloc de la tactique d'un boss
  | "tactic_edited"
  // Cartes des raids (Journal de raid) : un admin du site pose, déplace ou retire un boss sur la carte de son raid
  | "journal_place_set" | "journal_place_removed"
  // Plan de salle (Journal de raid) : modèles de positions enregistrés ou supprimés par un officier
  | "plan_template_saved" | "plan_template_deleted"
  | "device_linked" | "device_pair_denied" | "device_unlinked"
  | "battlenet_import_list" | "battlenet_import"
  | "reports_channel_linked"
  | "group_feedback_linked" | "group_feedback_unlinked"
  | "guild_linked" | "guild_unlinked" | "guild_announces" | "guild_member_linked" | "guild_member_unlinked"
  | "signup_relayed"
  | "bis_weights_group" | "item_override"
  | "banker_set" | "banker_unset"
  | "character_level_fixed" | "character_level_released"
  | "character_created_for" | "character_given"
  | "game_contributor_set" | "game_contributor_unset"
  | "poll_created" | "poll_closed" | "poll_deleted"
  // Suivi des consommables (08/12/2026) : réglage de la guilde, accord d'un membre
  | "group_consumables" | "consumables_consent"
  // Taverne (14/12/2026) : réglage de la guilde, nouvelle saison
  | "group_tavern" | "tavern_season"
  // Paris de la Taverne (16/12/2026) : pari ouvert, tranché, annulé ; bookmaker nommé ou retiré
  | "bet_open" | "bet_resolve" | "bet_cancel" | "bookmaker_set" | "bookmaker_unset"
  // Suivi JcJ de la Taverne (01/01/2027) : ouvert ou fermé pour la guilde ; activé ou arrêté par un joueur
  | "group_pvp" | "pvp_tracking"
  // Salon des paris (17/12/2026)
  | "group_bets_linked" | "group_bets_unlinked"
  // Paris en or (17/12/2026) : caissier nommé ou retiré, plafonds
  | "gold_cashier_set" | "gold_cashier_unset" | "gold_limits_set"
  // Inscrits Discord sans compte (16/12/2026) : lien, retrait, reprise par le joueur, inscriptions ✱ rattachées
  | "placeholder_linked" | "placeholder_removed" | "placeholder_claimed" | "guest_signups_adopted";

export async function audit(
  db: Db, req: FastifyRequest | null, type: AuditType,
  data: { userId?: string | null; groupId?: string | null; meta?: Record<string, unknown> } = {},
) {
  await db.insert(auditEvents).values({
    type,
    userId: data.userId ?? null,
    groupId: data.groupId ?? null,
    ip: req?.ip ?? null,
    userAgent: req ? String(req.headers["user-agent"] ?? "").slice(0, 300) : null,
    meta: data.meta ?? {},
  });
}
