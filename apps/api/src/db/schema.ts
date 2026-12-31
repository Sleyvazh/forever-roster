import type { BisSource, EffectRating, Game, GameLangPref, GuildEventType, LevelAnnounce, LootCategory, LootHeld, LootHow, LootMethod, LootMode, LootResponse, LootSettings, PlanPosition, PvpResult, PvpTally, PvpUp, PollKind, PollOption, PollResults, RaidChannelError, RaidHeals, RaidPlans, RaidLogExport, RaidLogSummary, RaidPrep, RoleTargets, SeatHold, Weights } from "@forever/game-data";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn, bigint, bigserial, boolean, customType, check, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/* ---------- Comptes ---------- */

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Toujours stockée en minuscules. Null pour un compte créé uniquement via Battle.net. */
  email: text("email"),
  emailVerifiedAt: ts("email_verified_at"),
  /** Hash Argon2id (format PHC). Null si le compte n'a pas de mot de passe. */
  passwordHash: text("password_hash"),
  displayName: text("display_name").notNull(),
  battlenetId: text("battlenet_id"),
  battletag: text("battletag"),
  /** Compte Discord lié (identifiant « snowflake ») : sert aux inscriptions depuis le bot. */
  discordId: text("discord_id"),
  discordUsername: text("discord_username"),
  /** Rappel en message privé Discord la veille des raids auxquels le joueur est inscrit. */
  discordReminders: boolean("discord_reminders").notNull().default(true),
  /** Langue du site (version anglaise, 10/11/2026) : auto = celle du navigateur ; sert aussi aux e-mails et au bot. */
  lang: text("lang").$type<GameLangPref>().notNull().default("auto"),
  /** Forever : mes inscriptions faites en jeu peuvent passer par un officier qui a l'appli (relais vers le site). */
  gameRelay: boolean("game_relay").notNull().default(true),
  /** Admin du site (signalements : page admin, réponses), donné par site-admin-cli. */
  siteAdmin: boolean("site_admin").notNull().default(false),
  /** Contributeur des données du jeu : peut envoyer le cache de son client (DBCache.bin) ; nommé par un admin du site. */
  gameDataContributor: boolean("game_data_contributor").notNull().default(false),
  /** Dernière version de l'addon vue dans un export collé ou envoyé (aide aux signalements). */
  addonVersion: text("addon_version"),
  /** Image du compte (200×200, WebP ré-encodé par le serveur). */
  avatarId: uuid("avatar_id").references((): AnyPgColumn => images.id, { onDelete: "set null" }),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: ts("locked_until"),
  /** Compte sans connexion (16/12/2026) : créé par un officier pour un inscrit Discord sans compte ; ni session, ni e-mail, ni mot de passe. */
  placeholder: boolean("placeholder").notNull().default(false),
  /** Officier qui l'a créé (null si son compte a disparu) ; son nom est gardé à part pour l'affichage. */
  placeholderBy: uuid("placeholder_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  placeholderByName: text("placeholder_by_name"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("users_email_uq").on(t.email),
  uniqueIndex("users_battlenet_uq").on(t.battlenetId),
  uniqueIndex("users_discord_uq").on(t.discordId),
  check("users_login_method", sql`${t.passwordHash} IS NOT NULL OR ${t.battlenetId} IS NOT NULL OR (${t.placeholder} AND ${t.discordId} IS NOT NULL)`),
  check("users_lang", sql`${t.lang} IN ('auto', 'fr', 'en')`),
]);

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** SHA-256 du jeton envoyé dans le cookie : une fuite de la base ne donne pas de session utilisable. */
  tokenHash: text("token_hash").notNull(),
  csrfToken: text("csrf_token").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
}, t => [
  uniqueIndex("sessions_token_uq").on(t.tokenHash),
  index("sessions_user_idx").on(t.userId),
]);

/** Jetons à usage unique envoyés par e-mail (vérification d'adresse, réinitialisation du mot de passe). */
export const emailTokens = pgTable("email_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose", { enum: ["verify", "reset"] }).notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [uniqueIndex("email_tokens_hash_uq").on(t.tokenHash)]);

/** États OAuth en attente (protection CSRF du flux Battle.net). */
export const oauthStates = pgTable("oauth_states", {
  stateHash: text("state_hash").primaryKey(),
  mode: text("mode", { enum: ["login", "link", "discord_link"] }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  expiresAt: ts("expires_at").notNull(),
});

/**
 * Journal de sécurité : connexions, échecs, changements sensibles ; avec un groupe, c'est aussi le journal du groupe.
 * Purge (lib/purges.ts) : effacé après 12 mois, sauf le journal des groupes, qui ne perd que l'IP et le navigateur.
 */
export const auditEvents = pgTable("audit_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  groupId: uuid("group_id"),
  type: text("type").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("audit_user_idx").on(t.userId, t.createdAt),
  // Aussi pour la purge des lignes sans groupe (group_id IS NULL, par date)
  index("audit_group_idx").on(t.groupId, t.createdAt),
  // Purge du journal des groupes : seulement les lignes qui gardent une IP ou un navigateur, par date
  index("audit_ip_created_idx").on(t.createdAt).where(sql`${t.ip} IS NOT NULL OR ${t.userAgent} IS NOT NULL`),
]);

/* ---------- Jeu ---------- */

export interface Professions {
  prof1: { name: string; skill: number };
  prof2: { name: string; skill: number };
  cooking: number; fishing: number; firstAid: number;
}
/** curId / bisId : identifiant de l'objet dans la base du jeu (game_items), quand il a été choisi dans la recherche. */
export interface TalentNode { id: number; rank: number; max: number; x: number; y: number; spell: number; sub: number; tree: number }
export type Gear = Partial<Record<string, { cur?: string; curId?: number | null; q?: number | null; bis?: string; bisId?: number | null; bisQ?: number | null; got?: boolean }>>;
export type Legacy = Partial<Record<string, { name: string; rank: number; max: number }[]>>;

export const characters = pgTable("characters", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Jeu du perso : toujours forever (Roster, WoW Retail, retiré le 08/12/2026). */
  game: text("game").$type<Game>().notNull().default("forever"),
  name: text("name").notNull(),
  /** Royaume : vide sur Forever (servait à Roster, WoW Retail, retiré le 08/12/2026). */
  realm: text("realm").notNull().default(""),
  race: text("race").notNull().default(""),
  cls: text("cls").notNull().default(""),
  spec1: text("spec1").notNull().default(""),
  spec2: text("spec2").notNull().default(""),
  level: integer("level").notNull().default(1),
  talents: text("talents").notNull().default(""),
  talentLink: text("talent_link").notNull().default(""),
  /** Build de l'off-spec (spec2). */
  talents2: text("talents2").notNull().default(""),
  talentLink2: text("talent_link2").notNull().default(""),
  professions: jsonb("professions").$type<Professions>().notNull()
    .default({ prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 }),
  gear: jsonb("gear").$type<Gear>().notNull().default({}),
  /** Talents lus en jeu par l'addon (système de talents de Forever) : un nœud par talent. Null tant qu'aucun export. */
  talentNodes: jsonb("talent_nodes").$type<TalentNode[] | null>(),
  /** Dernière mise à jour de la fiche depuis l'addon (export collé sur le site). */
  addonSyncedAt: ts("addon_synced_at"),
  /** Lot K1 : perso du jeu lié à cette fiche (« Prénom-Royaume ») : l'import de l'addon la retrouve d'un envoi à l'autre. */
  addonKey: text("addon_key"),
  /** Lot « Guilde » : GUID du perso en jeu (en-tête FRC de l'addon 1.6.2) : le rapproche de la liste de guilde. */
  guid: text("guid"),
  /**
   * Niveau fixé par un officier de la guilde où la fiche est rangée (7/11) : fiche introuvable dans la liste du jeu, le
   * joueur ne change plus son niveau. Levé par l'officier, quand la fiche quitte la guilde, quand l'addon du joueur envoie
   * ce perso, ou quand la liste du jeu le retrouve (le jeu reprend la main).
   */
  levelFixedBy: uuid("level_fixed_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  levelFixedAt: ts("level_fixed_at"),
  /**
   * Dernier niveau lu en jeu par l'addon du joueur (import de l'identité, Ctrl+V ou Roster Companion) : un relevé de la
   * guilde plus ancien ne le baisse pas. Jamais posé par une modification faite sur le site.
   */
  levelSyncedAt: ts("level_synced_at"),
  /**
   * Fiche créée par un officier pour ce joueur (« created ») ou donnée par un autre compte (« given ») (8/11) : qui, quand.
   * Affiché en haut de la fiche jusqu'à ce que son joueur la modifie ou la synchronise avec l'addon.
   */
  originKind: text("origin_kind").$type<"created" | "given">(),
  originBy: uuid("origin_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  originByName: text("origin_by_name"),
  originAt: ts("origin_at"),
  /** Lot G : consommables demandés par les raids, comptés par l'addon à la synchro (objet → quantité) et quand. */
  consumables: jsonb("consumables").$type<Record<string, number>>().notNull().default({}),
  consumablesAt: ts("consumables_at"),
  legacy: jsonb("legacy").$type<Legacy>().notNull().default({}),
  notes: text("notes").notNull().default(""),
  /** Portrait du perso (capture de la tête en jeu, 200×200). */
  portraitId: uuid("portrait_id").references((): AnyPgColumn => images.id, { onDelete: "set null" }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  index("characters_user_idx").on(t.userId, t.sortOrder),
  uniqueIndex("characters_addon_key_uq").on(t.userId, t.game, t.addonKey),
  index("characters_guid_idx").on(t.guid).where(sql`${t.guid} IS NOT NULL`),
  check("characters_level", sql`${t.level} BETWEEN 1 AND 90`),
  check("characters_game", sql`${t.game} = 'forever'`),
]);

/** Qui peut créer : les officiers (et le chef) seulement, ou tous les membres. */
export type Creators = "officers" | "members";

export const groups = pgTable("groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Jeu du groupe (un site, deux adresses) : ses persos et ses raids sont de ce jeu. */
  game: text("game").$type<Game>().notNull().default("forever"),
  /** Salon Discord où le bot publie les raids du groupe (lié par un officier avec un code à usage unique). */
  discordGuildId: text("discord_guild_id"),
  discordChannelId: text("discord_channel_id"),
  /** Nom du salon (donné à la liaison, puis rapporté par le bot s'il change), affiché dans Administration → Discord. */
  discordChannelName: text("discord_channel_name"),
  /** Code de liaison (haché) et son expiration. */
  discordLinkCodeHash: text("discord_link_code_hash"),
  discordLinkCodeExpiresAt: ts("discord_link_code_expires_at"),
  /**
   * Un salon Discord par raid (11/12/2026, coupé d'office) : le bot crée le salon de chaque raid à côté de #raids
   * (raid_channels). Refus de Discord à la création : son code, et l'heure du prochain essai (une heure après).
   */
  oneChannelPerRaid: boolean("one_channel_per_raid").notNull().default(false),
  raidChannelError: text("raid_channel_error").$type<RaidChannelError>(),
  raidChannelRetryAt: ts("raid_channel_retry_at"),
  /** Réglages du butin (soft reserve, conseil) ; le mode se choisit raid par raid. */
  lootSettings: jsonb("loot_settings").$type<Partial<LootSettings>>().notNull().default({}),
  /**
   * Suivi des consommables par l'addon (08/12/2026) : coupé d'office. Allumé par un officier, il ne compte que les persos
   * des membres qui l'acceptent (group_members.consumables_consent).
   */
  consumablesTracking: boolean("consumables_tracking").notNull().default(false),
  /** Taverne (14/12/2026) : allumée par un officier, coupée d'office ; copie de l'état courant de tavern_toggles. */
  tavernEnabled: boolean("tavern_enabled").notNull().default(false),
  /** Suivi JcJ (01/01/2027), dans la Taverne : ouvert par un officier, coupé d'office ; chaque joueur l'active ensuite pour lui. */
  pvpEnabled: boolean("pvp_enabled").notNull().default(false),
  /** Relance en MP des membres sans réponse : 24, 48 ou 72 h avant le raid (null : pas de relance automatique). */
  nudgeHours: smallint("nudge_hours").default(48),
  /** La liste des sans-réponse est aussi envoyée en MP aux officiers, au moment de la relance automatique. */
  nudgeOfficers: boolean("nudge_officers").notNull().default(true),
  /** Salon Discord des commandes d'artisanat (lot F), lié comme celui des raids : code à usage unique + /forever-lier. */
  ordersGuildId: text("orders_guild_id"),
  ordersChannelId: text("orders_channel_id"),
  ordersChannelName: text("orders_channel_name"),
  ordersLinkCodeHash: text("orders_link_code_hash"),
  ordersLinkCodeExpiresAt: ts("orders_link_code_expires_at"),
  /** Salon Discord des sorties donjon (Forever), lié de la même façon ; sans lui, les sorties vont dans le salon du groupe. */
  outingsGuildId: text("outings_guild_id"),
  outingsChannelId: text("outings_channel_id"),
  outingsChannelName: text("outings_channel_name"),
  outingsLinkCodeHash: text("outings_link_code_hash"),
  outingsLinkCodeExpiresAt: ts("outings_link_code_expires_at"),
  /**
   * Salon Discord des sondages (/sondage, /dispos, Guilde › Sondages), lié de la même façon (demande de Flo, 27/11/2026) :
   * tous les sondages y vont. Sans lui, un sondage va dans le salon où /sondage a été tapé, ou dans celui des raids.
   */
  pollsGuildId: text("polls_guild_id"),
  pollsChannelId: text("polls_channel_id"),
  pollsChannelName: text("polls_channel_name"),
  pollsLinkCodeHash: text("polls_link_code_hash"),
  pollsLinkCodeExpiresAt: ts("polls_link_code_expires_at"),
  /** Salon des paris de la Taverne (17/12/2026) : lié par code comme celui des sondages ; sans lui, les paris restent sur le site. */
  betsGuildId: text("bets_guild_id"),
  betsChannelId: text("bets_channel_id"),
  betsChannelName: text("bets_channel_name"),
  betsLinkCodeHash: text("bets_link_code_hash"),
  betsLinkCodeExpiresAt: ts("bets_link_code_expires_at"),
  /**
   * Paris en or (17/12/2026) : le caissier unique, nommé par un officier, tient l'or en jeu ; le site fait les comptes.
   * Plafonds en pièces de cuivre : mise par joueur et par pari, solde par joueur.
   */
  goldCashierUserId: uuid("gold_cashier_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  goldMaxStake: integer("gold_max_stake").notNull().default(1_000_000),
  goldMaxBalance: integer("gold_max_balance").notNull().default(5_000_000),
  /** Qui peut créer les raids (site et /raid) et les sorties (site et /sortie) : les officiers, ou tous les membres. */
  raidCreators: text("raid_creators").$type<Creators>().notNull().default("officers"),
  outingCreators: text("outing_creators").$type<Creators>().notNull().default("members"),
  /** Qui peut créer les sondages (site, /sondage et /dispos) : les officiers par défaut (choix de Flo, 26/11/2026). */
  pollCreators: text("poll_creators").$type<Creators>().notNull().default("officers"),
  /** Course au 60 (Forever) : annonces des montées de niveau dans le salon de la guilde (rien, les 60, tous les 10 niveaux). */
  levelAnnounces: text("level_announces").$type<LevelAnnounce>().notNull().default("sixty"),
  /** Langue du bot Discord pour cette guilde (annonces, réponses ; version anglaise, lot E6). */
  lang: text("lang").$type<"fr" | "en">().notNull().default("fr"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  check("groups_level_announces_chk", sql`${t.levelAnnounces} in ('none', 'sixty', 'tens')`),
  check("groups_lang", sql`${t.lang} IN ('fr', 'en')`),
  check("groups_nudge_hours_chk", sql`${t.nudgeHours} is null or ${t.nudgeHours} in (24, 48, 72)`),
  check("groups_game", sql`${t.game} = 'forever'`),
  check("groups_raid_creators_chk", sql`${t.raidCreators} in ('officers', 'members')`),
  check("groups_outing_creators_chk", sql`${t.outingCreators} in ('officers', 'members')`),
  check("groups_poll_creators_chk", sql`${t.pollCreators} in ('officers', 'members')`),
  check("groups_raid_channel_error_chk", sql`${t.raidChannelError} is null or ${t.raidChannelError} in ('permission', 'full', 'missing', 'other')`),
  // Groupes liés à un serveur Discord (avis : seuls ceux-là sont proposés), quel que soit le nombre de groupes
  index("groups_discord_guild_idx").on(t.discordGuildId),
  index("groups_orders_guild_idx").on(t.ordersGuildId),
  index("groups_outings_guild_idx").on(t.outingsGuildId),
  index("groups_polls_guild_idx").on(t.pollsGuildId),
  index("groups_bets_guild_idx").on(t.betsGuildId),
]);

export const groupMembers = pgTable("group_members", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "officer", "member"] }).notNull(),
  /** Banquier (Forever) : nommé par un officier, il traite les demandes de retrait à la banque comme eux. */
  banker: boolean("banker").notNull().default(false),
  /** Bookmaker (paris de la Taverne) : nommé par un officier, il crée, ferme et tranche les paris comme eux. */
  bookmaker: boolean("bookmaker").notNull().default(false),
  /** Accord pour le suivi des consommables dans cette guilde : true accepte, false refuse, null pas encore répondu. */
  consumablesConsent: boolean("consumables_consent"),
  /** Suivi JcJ : heure à laquelle le joueur l'a activé (null : arrêté) ; envoyée à l'addon, une nouvelle heure lui fait tout renvoyer. */
  pvpSince: ts("pvp_since"),
  /** Suivi JcJ : ses persos sont montrés à la guilde (non d'office). */
  pvpVisible: boolean("pvp_visible").notNull().default(false),
  joinedAt: ts("joined_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.groupId, t.userId] }),
  index("group_members_user_idx").on(t.userId),
]);

/**
 * Persos qu'un joueur fait jouer dans un groupe, et son perso principal (main) dans ce groupe : exactement un main
 * par joueur qui a au moins un perso dans le groupe. Un perso est rangé dans un seul groupe, ou aucun.
 * Un perso hors du groupe n'apparaît que dans les Artisans.
 */
export const groupCharacters = pgTable("group_characters", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  /** Propriétaire du perso (copie, pour l'unicité du main par joueur). */
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  isMain: boolean("is_main").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.groupId, t.characterId] }),
  uniqueIndex("group_characters_main_uq").on(t.groupId, t.userId).where(sql`${t.isMain}`),
  /** Un perso est rangé dans un seul groupe (lot E). */
  uniqueIndex("group_characters_char_uq").on(t.characterId),
  index("group_characters_user_idx").on(t.userId),
]);

export const groupInvites = pgTable("group_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  maxUses: integer("max_uses").notNull().default(10),
  uses: integer("uses").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [uniqueIndex("group_invites_hash_uq").on(t.tokenHash)]);

/**
 * Place dans la compo : un perso du site (`characterId`) ou une inscription libre faite
 * depuis Discord, sans compte (`signupId`). Exactement l'un des deux.
 */
export interface RaidSlot { group: number; pos: number; characterId?: string; signupId?: string }

export const raids = pgTable("raids", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  scheduledAt: ts("scheduled_at"),
  slots: jsonb("slots").$type<RaidSlot[]>().notNull().default([]),
  description: text("description").notNull().default(""),
  /**
   * Annonce Discord du raid : message publié par le bot. Il est à republier quand
   * discord_changed_at > discord_synced_at (le bot confirme la version exacte qu'il a publiée).
   */
  discordChannelId: text("discord_channel_id"),
  discordMessageId: text("discord_message_id"),
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
  /** Rappel de la veille déjà envoyé (remis à zéro si la date change). */
  reminderSentAt: ts("reminder_sent_at"),
  /**
   * Relance des sans-réponse : automatique (une fois, remise à zéro si la date change), demandée par un officier
   * (« Relancer maintenant », en attente du bot) et dernière relance à la main (une par heure au plus).
   */
  nudgeAutoAt: ts("nudge_auto_at"),
  nudgeRequestedAt: ts("nudge_requested_at"),
  nudgeManualAt: ts("nudge_manual_at"),
  /** Composition validée par un officier : affichée dans l'annonce Discord. */
  rosterPublishedAt: ts("roster_published_at"),
  /** Mode de butin choisi à la création (journal, loot council, soft reserve) et visibilité des réservations. */
  lootMode: text("loot_mode").$type<LootMode>().notNull().default("journal"),
  srHidden: boolean("sr_hidden").notNull().default(false),
  /** Loot council : comptes qui forment le conseil pour ce raid (null : les officiers du groupe). */
  council: jsonb("council").$type<string[] | null>(),
  /** Lot G : préparation (consommables demandés, fiches de boss), reprise du dernier raid du même nom. */
  prep: jsonb("prep").$type<RaidPrep>().notNull().default({ instance: null, consumables: [], bosses: [] }),
  /** Plan des soins (addon 1.8.0) : plan de base et plans propres aux boss, repris avec la préparation. */
  heals: jsonb("heals").$type<RaidHeals>().notNull().default({ base: { lines: [], version: 0 }, bosses: [], updatedAt: null }),
  /** Journal de raid (addon 1.12.0) : plans de salle propres au raid, un par boss du Journal (versions plan par plan). */
  plans: jsonb("plans").$type<RaidPlans>().notNull().default({ bosses: [], updatedAt: null }),
  /** Format (10, 20 ou 40 joueurs) et rôles visés pour la compo (null : ceux du format). */
  size: smallint("size").notNull().default(40),
  /** Raid « 2 × 10 » : deux compos de `size` joueurs sur la même page d'inscription (groupes 1-2, puis 3-4). */
  comps: smallint("comps").notNull().default(1),
  /** Places libres réservées par un officier : une classe, une spé et/ou une note. Ne compte pas comme un joueur ; cachée tant que quelqu'un occupe la place. */
  holds: jsonb("holds").$type<SeatHold[]>().notNull().default([]),
  /** Réservations venues de Softres.it : quand et par qui la liste a été collée (null : réservations du site). */
  softres: jsonb("softres").$type<{ at: string; by: string }>(),
  targets: jsonb("targets").$type<RoleTargets | null>(),
  /** Raid créé automatiquement à partir d'un modèle récurrent. */
  templateId: uuid("template_id").references((): AnyPgColumn => raidTemplates.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  index("raids_group_idx").on(t.groupId),
  check("raids_size_chk", sql`${t.size} between 5 and 40`),
  check("raids_comps_chk", sql`${t.comps} = 1 or (${t.comps} = 2 and ${t.size} = 10)`),
  uniqueIndex("raids_template_occurrence_uq").on(t.templateId, t.scheduledAt),
]);

/**
 * Salon Discord d'un raid, créé par le bot (un salon par raid, 11/12/2026). La ligne n'existe que pour un salon dont le
 * bot a rapporté la création : il ne supprime que ceux-là. Sans raid (`raid_id` nul : raid supprimé, passé depuis 24 h,
 * réglage coupé, #raids délié ou changé) : salon à supprimer, avec sa ligne dans #raids (`notice_*`).
 */
export const raidChannels = pgTable("raid_channels", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  raidId: uuid("raid_id").references((): AnyPgColumn => raids.id, { onDelete: "set null" }),
  guildId: text("guild_id").notNull(),
  channelId: text("channel_id").notNull(),
  /** Nom donné par le bot (à la création, puis à chaque renommage). */
  name: text("name").notNull(),
  /** Ligne « 📅 Nouveau raid : #… » postée dans #raids. */
  noticeChannelId: text("notice_channel_id"),
  noticeMessageId: text("notice_message_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("raid_channels_raid_uq").on(t.raidId).where(sql`${t.raidId} is not null`),
  uniqueIndex("raid_channels_channel_uq").on(t.channelId),
]);

/**
 * Raid récurrent (ex. « Molten Core, mercredi 21:00 ») : le site crée chaque occurrence
 * `leadDays` jours à l'avance. `generatedUntil` = dernière occurrence déjà créée : un raid
 * supprimé à la main n'est donc jamais recréé.
 */
/** Modèles du plan des soins (addon 1.8.0) : un plan nommé, gardé d'une soirée à l'autre ; 20 au plus par groupe. */
export const healTemplates = pgTable("heal_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  heals: jsonb("heals").$type<RaidHeals>().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [uniqueIndex("heal_templates_group_name_uq").on(t.groupId, t.name)]);

/** Modèles du plan de salle (Journal de raid, addon 1.12.0) : positions nommées, sans persos, gardées d'une soirée à l'autre. */
export const planTemplates = pgTable("plan_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  positions: jsonb("positions").$type<PlanPosition[]>().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [uniqueIndex("plan_templates_group_name_uq").on(t.groupId, t.name)]);

/** Retouches de tactique du Journal : un bloc (phases, tank, soins, mêlée, distance, sorts) d'un boss, par guilde. */
export const tacticEdits = pgTable("tactic_edits", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  boss: text("boss").notNull(),
  block: text("block").notNull(),
  lines: jsonb("lines").$type<string[]>().notNull(),
  version: integer("version").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedByName: text("updated_by_name"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.groupId, t.boss, t.block] })]);

/** Place d'un boss sur la carte de son raid (page d'administration des cartes) : feuille de tuiles, x, y, cadre. */
export const journalPlaces = pgTable("journal_places", {
  boss: text("boss").primaryKey(),
  sheet: integer("sheet").notNull(),
  x: integer("x").notNull(),
  y: integer("y").notNull(),
  frame: jsonb("frame").$type<unknown | null>(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Saisons de la Taverne (jetons) : chacune repart de 1 000 jetons ; une seule est ouverte (sans ended_at) par guilde. */
export const tavernSeasons = pgTable("tavern_seasons", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  startedAt: ts("started_at").notNull().defaultNow(),
  endedAt: ts("ended_at"),
  startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
}, t => [uniqueIndex("tavern_seasons_group_number_uq").on(t.groupId, t.number)]);

/** Suivi JcJ (lib/pvp.ts) : résumé d'un perso pour une saison, tel que l'addon l'a relevé (remplacé à chaque synchro). */
export const characterPvp = pgTable("character_pvp", {
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  level: smallint("level").notNull(),
  total: integer("total").notNull(),
  /** Plafond de rang de la semaine et rang le plus haut de la saison. */
  cap: smallint("cap").notNull(),
  max: smallint("max").notNull(),
  steps: jsonb("steps").$type<number[]>().notNull(),
  ups: jsonb("ups").$type<PvpUp[]>().notNull(),
  left: integer("left_games").notNull(),
  maps: jsonb("maps").$type<Record<number, PvpTally>>().notNull(),
  names: jsonb("names").$type<Record<number, string>>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.characterId, t.season] })]);

/** Suivi JcJ : une partie par ligne, repérée par (perso, heure). Aucun nom de joueur. */
export const characterPvpGames = pgTable("character_pvp_games", {
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  /** Fin de la partie, en secondes Unix (heure donnée par l'addon). */
  at: bigint("at", { mode: "number" }).notNull(),
  season: integer("season").notNull(),
  map: integer("map").notNull(),
  result: text("result").$type<PvpResult>().notNull(),
  duration: integer("duration"),
  wait: integer("wait"),
  points: integer("points"),
  honor: integer("honor"),
  kills: integer("kills"),
  deaths: integer("deaths"),
  damage: integer("damage"),
  healing: integer("healing"),
  cap: boolean("cap").notNull().default(false),
}, t => [
  primaryKey({ columns: [t.characterId, t.at] }),
  check("character_pvp_games_result_chk", sql`${t.result} in ('w', 'l', 'd', 'q')`),
]);

/** Un changement du réglage de la Taverne (allumée ou coupée) : les versements ne tombent que pendant les périodes allumées. */
export const tavernToggles = pgTable("tavern_toggles", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull(),
  at: ts("at").notNull().defaultNow(),
  by: uuid("by").references(() => users.id, { onDelete: "set null" }),
}, t => [index("tavern_toggles_group_at_idx").on(t.groupId, t.at)]);

/**
 * Duels de la Taverne reçus (confirmés par le perdant) : `counted` entre dans les soldes de la saison, `refused` est
 * gardé avec sa raison pour l'accusé. Un duel n'est enregistré qu'une fois (group_id, duel_id).
 */
export const tavernDuels = pgTable("tavern_duels", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  seasonId: uuid("season_id").references(() => tavernSeasons.id, { onDelete: "set null" }),
  duelId: text("duel_id").notNull(),
  status: text("status", { enum: ["counted", "refused"] }).notNull(),
  reason: text("reason"),
  winnerUserId: uuid("winner_user_id").references(() => users.id, { onDelete: "set null" }),
  loserUserId: uuid("loser_user_id").references(() => users.id, { onDelete: "set null" }),
  winnerCharacterId: uuid("winner_character_id").references(() => characters.id, { onDelete: "set null" }),
  loserCharacterId: uuid("loser_character_id").references(() => characters.id, { onDelete: "set null" }),
  stake: integer("stake").notNull(),
  start: integer("start").notNull(),
  /** Les jets dans l'ordre ; null quand la liste était trop longue pour la ligne (seul roll_count est connu). */
  rolls: integer("rolls").array(),
  rollCount: integer("roll_count").notNull(),
  endedAt: ts("ended_at").notNull(),
  relayedBy: uuid("relayed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("tavern_duels_group_duel_uq").on(t.groupId, t.duelId),
  index("tavern_duels_season_idx").on(t.seasonId, t.endedAt),
  check("tavern_duels_status", sql`${t.status} IN ('counted', 'refused')`),
]);

/**
 * Paris de la Taverne (16/12/2026, premier essai) : question oui / non, parts achetées en jetons (prix LMSR, voir
 * packages/game-data/src/bets.ts). `proposed` attend un bookmaker ; un pari `open` dont closes_at est passé est fermé
 * (calculé, pas stocké). Annulé : son effet sur les soldes est nul ; tranché : chaque part gagnante rapporte 1 jeton.
 */
export const tavernBets = pgTable("tavern_bets", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  seasonId: uuid("season_id").references(() => tavernSeasons.id, { onDelete: "set null" }),
  question: text("question").notNull(),
  /** Jetons (prix LMSR) ou or (pot commun, en pièces de cuivre ; 17/12/2026). */
  currency: text("currency", { enum: ["tokens", "gold"] }).notNull().default("tokens"),
  status: text("status", { enum: ["proposed", "open", "resolved", "cancelled"] }).notNull(),
  outcome: text("outcome", { enum: ["yes", "no"] }),
  startPct: integer("start_pct").notNull().default(50),
  closesAt: ts("closes_at").notNull(),
  raidId: uuid("raid_id").references(() => raids.id, { onDelete: "set null" }),
  /** Joueurs qui ne peuvent pas parier (concernés par la question). */
  excluded: uuid("excluded").array().notNull().default(sql`'{}'::uuid[]`),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  proposedBy: uuid("proposed_by").references(() => users.id, { onDelete: "set null" }),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: ts("resolved_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** Message du pari dans le salon des paris (17/12/2026) : posé et refait par le bot quand changed > synced. */
  discordChannelId: text("discord_channel_id"),
  discordMessageId: text("discord_message_id"),
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
}, t => [
  index("tavern_bets_group_idx").on(t.groupId, t.status),
  index("tavern_bets_season_idx").on(t.seasonId),
  check("tavern_bets_status", sql`${t.status} IN ('proposed', 'open', 'resolved', 'cancelled')`),
  check("tavern_bets_outcome", sql`${t.outcome} IS NULL OR ${t.outcome} IN ('yes', 'no')`),
  check("tavern_bets_currency", sql`${t.currency} IN ('tokens', 'gold')`),
]);

/**
 * Achat (shares > 0) ou revente (shares < 0) de parts d'un pari ; cost = jetons payés (négatif : reçus). Pari en or : une
 * mise, shares = cost = la mise en pièces de cuivre (jamais de revente).
 */
export const tavernBetTrades = pgTable("tavern_bet_trades", {
  id: uuid("id").primaryKey().defaultRandom(),
  betId: uuid("bet_id").notNull().references(() => tavernBets.id, { onDelete: "cascade" }),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  side: text("side", { enum: ["yes", "no"] }).notNull(),
  shares: integer("shares").notNull(),
  cost: integer("cost").notNull(),
  at: ts("at").notNull().defaultNow(),
}, t => [
  index("tavern_bet_trades_bet_idx").on(t.betId, t.at),
  check("tavern_bet_trades_side", sql`${t.side} IN ('yes', 'no')`),
]);

/**
 * Caisse en or des paris (17/12/2026) : dépôts notés par le caissier (`done`, ou `cancelled` s'il les annule) et retraits
 * demandés par le joueur (`requested`, puis `paid` par le caissier ou `cancelled` par le joueur). Montants en cuivre.
 * Le solde de chacun se recalcule (lib/tavern-gold.ts) ; rien n'est stocké en dur.
 */
export const tavernGoldMoves = pgTable("tavern_gold_moves", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  kind: text("kind", { enum: ["deposit", "withdrawal"] }).notNull(),
  amount: integer("amount").notNull(),
  status: text("status", { enum: ["done", "requested", "paid", "cancelled"] }).notNull(),
  byUserId: uuid("by_user_id").references(() => users.id, { onDelete: "set null" }),
  at: ts("at").notNull().defaultNow(),
  settledAt: ts("settled_at"),
  settledBy: uuid("settled_by").references(() => users.id, { onDelete: "set null" }),
}, t => [
  index("tavern_gold_moves_group_at_idx").on(t.groupId, t.at),
  index("tavern_gold_moves_group_user_idx").on(t.groupId, t.userId),
  check("tavern_gold_moves_kind", sql`${t.kind} IN ('deposit', 'withdrawal')`),
  check("tavern_gold_moves_status", sql`${t.status} IN ('done', 'requested', 'paid', 'cancelled')`),
  check("tavern_gold_moves_amount", sql`${t.amount} > 0`),
]);

export const raidTemplates = pgTable("raid_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /** 1 = lundi … 7 = dimanche (ISO 8601). */
  weekday: smallint("weekday").notNull(),
  /** Heure locale (fuseau du serveur de jeu), « HH:MM ». */
  time: text("time").notNull(),
  leadDays: smallint("lead_days").notNull().default(7),
  size: smallint("size").notNull().default(40),
  comps: smallint("comps").notNull().default(1),
  lootMode: text("loot_mode").$type<LootMode>().notNull().default("journal"),
  srHidden: boolean("sr_hidden").notNull().default(false),
  active: boolean("active").notNull().default(true),
  generatedUntil: ts("generated_until"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  index("raid_templates_group_idx").on(t.groupId),
  check("raid_templates_weekday_chk", sql`${t.weekday} between 1 and 7`),
  check("raid_templates_lead_chk", sql`${t.leadDays} between 1 and 28`),
  check("raid_templates_time_chk", sql`${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
]);

/* ---------- Données du jeu (importées des tables du client via wago.tools) ---------- */

export const gameItems = pgTable("game_items", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  quality: smallint("quality").notNull(),
  itemLevel: integer("item_level").notNull(),
  reqLevel: integer("req_level").notNull(),
  classId: integer("class_id").notNull(),
  subclassId: integer("subclass_id").notNull(),
  inventoryType: integer("inventory_type").notNull(),
  /** Libellé lisible, ex. « Armure · Cuir » tel que fourni par le client. */
  kind: text("kind").notNull().default(""),
  /** « forever » (client Forever) ou « era » (absent du client Forever, complété avec Classic Era). */
  origin: text("origin", { enum: ["forever", "era"] }).notNull().default("forever"),
  /** Infobulle calculée à l'import : stats, armure, dégâts, effets, set, icône (voir gamedata/details.ts). */
  details: jsonb("details").$type<import("@forever/game-data").ItemDetails>().notNull().default({}),
}, t => [
  index("game_items_inv_idx").on(t.inventoryType),
]);

export interface Reagent { id: number; n: number }

export const gameRecipes = pgTable("game_recipes", {
  /** Identifiant du sort de fabrication. */
  spellId: integer("spell_id").primaryKey(),
  skillLine: integer("skill_line").notNull(),
  name: text("name").notNull(),
  /** Compétence requise (seuil orange). */
  reqSkill: integer("req_skill").notNull(),
  trivialLow: integer("trivial_low").notNull(),
  trivialHigh: integer("trivial_high").notNull(),
  category: text("category").notNull().default(""),
  createdItemId: integer("created_item_id"),
  createdCount: integer("created_count").notNull().default(1),
  enchant: text("enchant"),
  reagents: jsonb("reagents").$type<Reagent[]>().notNull().default([]),
  /** Objets « Patron / Plans / Recette » qui enseignent ce sort. Vide = appris chez un entraîneur. */
  taughtBy: jsonb("taught_by").$type<number[]>().notNull().default([]),
  fromItem: boolean("from_item").notNull().default(false),
}, t => [index("game_recipes_skill_idx").on(t.skillLine), index("game_recipes_created_item_idx").on(t.createdItemId)]);

/** Talents de Forever par classe (système C_Traits) : position dans l'arbre de chaque spé, rang max, sort, flèche. */
export const gameTalents = pgTable("game_talents", {
  /** Identifiant du nœud (le même que dans l'export de l'addon). */
  id: integer("id").primaryKey(),
  cls: text("cls").notNull(),
  /** Spé : 0, 1 ou 2, dans l'ordre des arbres de la classe. */
  tree: smallint("tree").notNull(),
  tier: smallint("tier").notNull(),
  col: smallint("col").notNull(),
  /** Position dans le lien du calculateur ForeverChanges (palier puis colonne). */
  linkIndex: smallint("link_index").notNull(),
  maxRank: smallint("max_rank").notNull(),
  name: text("name").notNull(),
  spellId: integer("spell_id").notNull(),
  icon: text("icon"),
  iconId: integer("icon_id"),
  prereq: integer("prereq"),
  description: text("description").notNull().default(""),
}, t => [index("game_talents_cls_idx").on(t.cls)]);

export const gameMeta = pgTable("game_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * Correctifs du serveur de Forever reçus des caches du jeu (DBCache.bin) des contributeurs : dernier état de chaque ligne
 * des tables lues par l'import (gamedata/hotfix.ts). Ils s'accumulent : une ligne vue une fois reste connue même si le
 * cache du joueur est vidé ; un correctif plus récent (numéro de diffusion plus grand) remplace le précédent.
 */
export const gameHotfixes = pgTable("game_hotfixes", {
  /** Empreinte de la table du client (ex. 0x919be54e pour ItemSparse). */
  tableHash: bigint("table_hash", { mode: "number" }).notNull(),
  rowId: integer("row_id").notNull(),
  push: integer("push").notNull(),
  /** Ligne retirée par le serveur (elle disparaît des fichiers du jeu). */
  removed: boolean("removed").notNull().default(false),
  /** Ligne brute du cache ; vide si retirée. */
  data: bytea("data").notNull(),
  /** Version du client qui a écrit la ligne (sa disposition en dépend). */
  build: integer("build").notNull(),
  contributorId: uuid("contributor_id").references(() => users.id, { onDelete: "set null" }),
  /** Arrivée de cette version de la ligne : l'import de la nuit ne tourne que s'il y a du nouveau. */
  receivedAt: ts("received_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.tableHash, t.rowId] }),
  index("game_hotfixes_received_idx").on(t.receivedAt),
]);

/** Envois de cache du jeu (page Addon ou Roster Companion) : la page des admins montre les derniers ; gardés 12 mois. */
export const gameCacheUploads = pgTable("game_cache_uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
  /** Par Roster Companion (« app ») ou depuis la page Addon (« site »). */
  via: text("via").$type<"app" | "site">().notNull().default("site"),
  build: integer("build").notNull(),
  bytes: integer("bytes").notNull(),
  sha256: text("sha256").notNull(),
  /** Lignes utiles du cache (tables lues par l'import), et celles qui étaient nouvelles pour le site. */
  rows: integer("rows").notNull(),
  newRows: integer("new_rows").notNull(),
  receivedAt: ts("received_at").notNull().defaultNow(),
}, t => [
  index("game_cache_uploads_user_idx").on(t.userId, t.receivedAt),
  index("game_cache_uploads_received_idx").on(t.receivedAt),
]);

/** Patrons connus ou recherchés par un personnage. */
export const characterRecipes = pgTable("character_recipes", {
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  spellId: integer("spell_id").notNull(),
  status: text("status").$type<"known" | "wanted">().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.characterId, t.spellId] }),
  index("character_recipes_spell_idx").on(t.spellId),
  check("character_recipes_status", sql`${t.status} IN ('known', 'wanted')`),
]);

/**
 * Commande d'artisanat (lot F) : un membre demande une fabrication dans son groupe ; un artisan la prend, puis la
 * marque faite. Recette et objet recopiés (les tables du jeu sont réimportées à chaque version).
 */
export interface OrderReagent { itemId: number; name: string; n: number; provided: boolean }
export const craftOrders = pgTable("craft_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  spellId: integer("spell_id").notNull(),
  recipeName: text("recipe_name").notNull(),
  itemId: integer("item_id"),
  itemName: text("item_name"),
  quantity: smallint("quantity").notNull().default(1),
  requesterId: uuid("requester_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Perso qui recevra l'objet (facultatif). */
  characterId: uuid("character_id").references(() => characters.id, { onDelete: "set null" }),
  /** Composants de la recette (× quantité) et ceux déjà fournis par le demandeur. */
  reagents: jsonb("reagents").$type<OrderReagent[]>().notNull().default([]),
  /** Délai, pourboire, détails : texte libre. */
  note: text("note").notNull().default(""),
  status: text("status").$type<"open" | "taken" | "done">().notNull().default("open"),
  takerId: uuid("taker_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  takenAt: ts("taken_at"),
  doneAt: ts("done_at"),
  /** Message du bot dans le salon des commandes (republié quand discord_changed_at > discord_synced_at). */
  discordChannelId: text("discord_channel_id"),
  discordMessageId: text("discord_message_id"),
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
}, t => [
  index("craft_orders_group_idx").on(t.groupId, t.status),
  check("craft_orders_status_chk", sql`${t.status} in ('open', 'taken', 'done')`),
  check("craft_orders_qty_chk", sql`${t.quantity} between 1 and 99`),
]);

/**
 * Absence déclarée (lot F) : une période (du … au …, dates de Paris incluses) ou des jours de la semaine (« jamais le
 * vendredi », jusqu'à ce que le joueur la retire). Les raids sans réponse de ces jours passent en « Absent », dans tous
 * ses groupes, y compris ceux créés ensuite. Le motif est facultatif ; le joueur choisit qui le voit.
 */
export const absences = pgTable("absences", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  startDate: date("start_date"),
  endDate: date("end_date"),
  /** 1 = lundi … 7 = dimanche (absence récurrente). */
  weekdays: jsonb("weekdays").$type<number[]>().notNull().default([]),
  reason: text("reason").notNull().default(""),
  reasonVisibility: text("reason_visibility").$type<"officers" | "group">().notNull().default("officers"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("absences_user_idx").on(t.userId),
  check("absences_kind_chk", sql`(${t.startDate} is not null and ${t.endDate} is not null and ${t.endDate} >= ${t.startDate}) or jsonb_array_length(${t.weekdays}) > 0`),
  check("absences_visibility_chk", sql`${t.reasonVisibility} in ('officers', 'group')`),
]);

/* ---------- Images envoyées par les joueurs ---------- */

/** Stockées en base (≈ 10 Ko chacune) : sauvegardées avec le reste par pg_dump. */
export const images = pgTable("images", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references((): AnyPgColumn => users.id, { onDelete: "cascade" }),
  data: bytea("data").notNull(),
  bytes: integer("bytes").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [index("images_owner_idx").on(t.ownerId)]);

/* ---------- Inscriptions aux raids ---------- */

/**
 * « Demander à X » (compo assistée) : un officier demande à un joueur de venir avec un perso précis, dans une spé.
 * Le bot l'envoie en MP avec deux boutons ; « Oui » inscrit le joueur avec ce perso. Une demande par perso et par raid.
 */
export const raidAsks = pgTable("raid_asks", {
  id: uuid("id").primaryKey().defaultRandom(),
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  /** Joueur à qui on demande (propriétaire du perso). */
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  spec: text("spec").notNull(),
  askedBy: uuid("asked_by").references(() => users.id, { onDelete: "set null" }),
  askedByName: text("asked_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** Pris en charge par le bot (MP envoyé), ou MP impossible (MP fermés, plus de serveur en commun). */
  sentAt: ts("sent_at"),
  failed: boolean("failed").notNull().default(false),
  answer: text("answer").$type<"yes" | "no">(),
  answeredAt: ts("answered_at"),
}, t => [
  uniqueIndex("raid_asks_char_uq").on(t.raidId, t.characterId),
  index("raid_asks_pending_idx").on(t.sentAt),
  check("raid_asks_answer_chk", sql`${t.answer} is null or ${t.answer} in ('yes', 'no')`),
]);

/**
 * Une inscription par joueur et par raid : un compte du site (user_id) ou, pour l'inscription libre
 * depuis Discord, un identifiant Discord seul (discord_user_id). Le perso est facultatif (absent, inscription libre).
 */
export const raidSignups = pgTable("raid_signups", {
  id: uuid("id").primaryKey().defaultRandom(),
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  discordUserId: text("discord_user_id"),
  displayName: text("display_name").notNull(),
  characterId: uuid("character_id").references(() => characters.id, { onDelete: "set null" }),
  cls: text("cls").notNull().default(""),
  spec: text("spec").notNull().default(""),
  status: text("status").$type<"present" | "late" | "tentative" | "alt" | "bench" | "absent">().notNull(),
  note: text("note").notNull().default(""),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** Heure du dernier CHANGEMENT DE STATUT (pas d'une spé ou d'une note) : sert à l'addon (ligne FRG Y) et au relais des inscriptions faites en jeu. */
  statusAt: ts("status_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("raid_signups_user_uq").on(t.raidId, t.userId),
  uniqueIndex("raid_signups_discord_uq").on(t.raidId, t.discordUserId),
  index("raid_signups_raid_idx").on(t.raidId),
  check("raid_signups_who", sql`${t.userId} IS NOT NULL OR ${t.discordUserId} IS NOT NULL`),
  check("raid_signups_status", sql`${t.status} IN ('present', 'late', 'tentative', 'alt', 'bench', 'absent')`),
]);

/**
 * Bilan d'un raid relevé par l'addon (bloc FRB collé sur le site ou envoyé par Roster Companion) : présence (qui était
 * dans le groupe de raid, de quand à quand) et butin noté pendant la soirée. Un bilan par raid (par compo pour un raid
 * « 2 × 10 ») ; un nouveau collage le remplace.
 */
export interface RaidLogAttendee { name: string; first: number; last: number; samples: number }
export type RaidLogKill = { boss: string; at: number; tries: number };
export interface RaidLogLoot {
  itemId: number; name: string; at: number; boss: string;
  /** Bilan v2 : comment l'objet a été attribué, réponse du joueur au conseil, détail (votes, jet). */
  method?: LootMethod; response?: LootResponse; detail?: string;
  /** Suivi du butin : objet gardé par le maître du butin, gagnant prévu (prénom) et donneur (prénom). */
  state?: LootHeld; want?: string; from?: string;
}
export const raidLogs = pgTable("raid_logs", {
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  /** Compo relevée (raid « 2 × 10 ») ; 1 pour les autres raids. */
  comp: smallint("comp").notNull().default(1),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  /** Perso en jeu qui a fait le relevé. */
  recorder: text("recorder").notNull().default(""),
  startedAt: ts("started_at").notNull(),
  endedAt: ts("ended_at").notNull(),
  attendees: jsonb("attendees").$type<RaidLogAttendee[]>().notNull().default([]),
  loot: jsonb("loot").$type<RaidLogLoot[]>().notNull().default([]),
  /** Lot G : dernier appel aux consommables lancé en raid (quantités de chaque joueur). */
  consumableCall: jsonb("consumable_call").$type<RaidLogExport["consumableCall"] | null>(),
  /** Lot K1 : relevé par le chef de raid (il menait le raid ou distribuait le butin). Un envoi automatique ne le remplace pas. */
  lead: boolean("lead").notNull().default(false),
  /** Journal de raid (addon 1.12.0) : boss vaincus pendant le relevé (nom du jeu, heure, essais). */
  kills: jsonb("kills").$type<RaidLogKill[]>().notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.raidId, t.comp] })]);

/* ---------- Sorties donjon (Forever) ---------- */

/**
 * Sortie donjon : un groupe de 5 (ou 10 joueurs : Upper Blackrock Spire, « Autre » au choix) pour aujourd'hui ou demain (heure de Paris), places par rôle. Ce n'est pas un raid :
 * table à part (pas de compo, de présence ni de butin, hors de la limite des raids). Elle disparaît 2 h après son
 * heure (« dès que complet » : à la fin de son jour), son message Discord avec elle. Annulée : supprimée.
 */
export const outings = pgTable("outings", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  /** Clé de FOREVER_DUNGEONS (game-data), ou « other » (quête de groupe, élite…) avec un titre libre. */
  dungeon: text("dungeon").notNull(),
  title: text("title").notNull(),
  /** Fourchette du donjon (recopiée) ; null pour « other ». */
  minLevel: smallint("min_level"),
  maxLevel: smallint("max_level"),
  /** Jour de la sortie (Paris) et heure ; sans heure : « dès que complet ». */
  day: date("day", { mode: "string" }).notNull(),
  scheduledAt: ts("scheduled_at"),
  /** Fin de vie : heure + 2 h, ou fin du jour. */
  expiresAt: ts("expires_at").notNull(),
  tanks: smallint("tanks").notNull().default(1),
  heals: smallint("heals").notNull().default(1),
  dps: smallint("dps").notNull().default(3),
  note: text("note").notNull().default(""),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** Prénom du perso du créateur (recopié : annonce, ligne X du FRG). */
  creatorName: text("creator_name").notNull(),
  /** MP déjà envoyés : sortie complète (au créateur, une fois), 15 min avant (remis à zéro si l'heure change). */
  fullNotifiedAt: ts("full_notified_at"),
  soonNotifiedAt: ts("soon_notified_at"),
  /** Message du bot (republié quand discord_changed_at > discord_synced_at, ou le lendemain : « demain » devient « ce soir »). */
  discordChannelId: text("discord_channel_id"),
  discordMessageId: text("discord_message_id"),
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
  discordRenderedOn: date("discord_rendered_on", { mode: "string" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  index("outings_group_idx").on(t.groupId, t.expiresAt),
  index("outings_expires_idx").on(t.expiresAt),
  // 5 joueurs, ou 10 (Upper Blackrock Spire, « Autre » au choix) ; quel donjon a droit à quelle taille : lib/outings.ts
  check("outings_places_chk", sql`${t.tanks} between 0 and 10 and ${t.heals} between 0 and 10 and ${t.dps} between 0 and 10 and ${t.tanks} + ${t.heals} + ${t.dps} in (5, 10)`),
  check("outings_note_chk", sql`char_length(${t.note}) <= 80`),
]);

/**
 * Inscrit à une sortie : un compte du site (user_id, avec son perso) ou, depuis Discord sans compte, un identifiant
 * Discord seul (classe et spé choisies dans le bot). Une place par rôle ; complet : liste d'attente, dans l'ordre de
 * `waiting_since` (null : a une place). La place libérée passe au premier en attente pour ce rôle.
 */
export const outingSignups = pgTable("outing_signups", {
  id: uuid("id").primaryKey().defaultRandom(),
  outingId: uuid("outing_id").notNull().references(() => outings.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  discordUserId: text("discord_user_id"),
  /** Compte : son nom sur le site ; sans compte : son pseudo Discord. */
  displayName: text("display_name").notNull(),
  characterId: uuid("character_id").references(() => characters.id, { onDelete: "set null" }),
  /** Nom du perso (recopié) ; vide pour un inscrit sans compte. */
  characterName: text("character_name").notNull().default(""),
  cls: text("cls").notNull().default(""),
  spec: text("spec").notNull().default(""),
  role: text("role").$type<"Tank" | "Heal" | "DPS">().notNull(),
  waitingSince: ts("waiting_since"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("outing_signups_user_uq").on(t.outingId, t.userId),
  uniqueIndex("outing_signups_discord_uq").on(t.outingId, t.discordUserId),
  index("outing_signups_outing_idx").on(t.outingId),
  check("outing_signups_who", sql`${t.userId} IS NOT NULL OR ${t.discordUserId} IS NOT NULL`),
  check("outing_signups_role", sql`${t.role} IN ('Tank', 'Heal', 'DPS')`),
]);

/**
 * MP du bot à propos des sorties, en file : sortie complète (au créateur), 15 min avant, heure changée, sortie annulée,
 * place libérée (au premier en attente). Le texte est rendu par le bot au moment de l'envoi ; le bot réserve chaque MP
 * une seule fois (`claimed_at`).
 */
export type OutingNoticeKind = "full" | "soon" | "moved" | "cancelled" | "promoted";
export interface OutingNoticePayload {
  outingId: string; groupName: string; title: string; levels: string; day: string; at: string | null; url: string; creator: string;
  /** Langue du bot pour la guilde (lot E6) ; absente des MP plus anciens : français. */
  lang?: "fr" | "en";
  /** Heure changée : l'ancienne. */
  oldDay?: string; oldAt?: string | null;
  /** Le destinataire est le créateur (15 min avant : « Inviter les 4 » en jeu). */
  isCreator?: boolean;
  /** Promu ou rappelé : son rôle et son perso (ou sa classe sans compte). */
  role?: string; character?: string;
  /** Inscrits (sortie complète). */
  count?: number; waiting?: number;
}
export const outingNotices = pgTable("outing_notices", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  discordUserId: text("discord_user_id").notNull(),
  kind: text("kind").$type<OutingNoticeKind>().notNull(),
  payload: jsonb("payload").$type<OutingNoticePayload>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  claimedAt: ts("claimed_at"),
}, t => [
  index("outing_notices_pending_idx").on(t.createdAt).where(sql`${t.claimedAt} IS NULL`),
  check("outing_notices_kind", sql`${t.kind} IN ('full', 'soon', 'moved', 'cancelled', 'promoted')`),
]);

/* ---------- Guilde du jeu (Forever, lot « Guilde ») ---------- */

/**
 * Guilde du jeu liée à une guilde du site (Forever) : une au plus. Le lien se fait au premier relevé (FRL) envoyé par un
 * officier du site qui n'a qu'une guilde Forever sans lien (sinon il est proposé, guild_link_proposals). « Délier » efface
 * la ligne, et avec elle la liste, le journal et l'historique des niveaux (les rattachements, eux, restent : guild_links).
 * Le relevé le plus récent (heure de la liste) l'emporte.
 */
export const gameGuilds = pgTable("game_guilds", {
  groupId: uuid("group_id").primaryKey().references(() => groups.id, { onDelete: "cascade" }),
  /** Clé de l'addon : « <guilde>-<royaume>-<faction> ». */
  key: text("key").notNull(),
  name: text("name").notNull(),
  realm: text("realm").notNull().default(""),
  faction: text("faction").notNull().default(""),
  linkedAt: ts("linked_at").notNull().defaultNow(),
  linkedBy: uuid("linked_by").references(() => users.id, { onDelete: "set null" }),
  linkedByName: text("linked_by_name").notNull(),
  /** Lien fait tout seul (premier relevé d'un officier) ; false : guilde proposée, liée dans l'Administration. */
  auto: boolean("auto").notNull().default(true),
  /** Dernière liste appliquée : heure de la liste (en-tête FRL), perso qui l'a relevée, complète ou non, membres selon le jeu. */
  rosterAt: ts("roster_at"),
  rosterBy: text("roster_by").notNull().default(""),
  rosterComplete: boolean("roster_complete").notNull().default(false),
  rosterTotal: integer("roster_total").notNull().default(0),
  /** Première liste reçue : les membres déjà là ne sont pas des « arrivées ». */
  firstRosterAt: ts("first_roster_at"),
  journalAt: ts("journal_at"),
  journalBy: text("journal_by").notNull().default(""),
  /**
   * Dernier relevé d'un membre écarté parce qu'il venait d'une autre guilde du jeu (nom, faction ou royaume différents ;
   * vu le 29/11 : le jeu ne donnait plus le royaume) : quand, par qui, et la guilde du jeu qu'il portait. Montré aux
   * officiers et aux admins quand la liste n'est plus à jour (lib/guild-health.ts).
   */
  ignoredAt: ts("ignored_at"),
  ignoredBy: text("ignored_by").notNull().default(""),
  ignoredGuild: text("ignored_guild").notNull().default(""),
  /** Alerte « liste de guilde pas à jour » ouverte (admins prévenus) : quand ; null une fois la liste de nouveau prise. */
  staleAt: ts("stale_at"),
}, t => [index("game_guilds_key_idx").on(t.key)]);

/**
 * Membres de la guilde du jeu (liste de guilde relevée par l'addon), clé GUID. Les partis restent 90 jours (purges),
 * marqués par left_at : relevé complet où ils manquent, ou départ lu dans le journal.
 */
export const guildMembers = pgTable("guild_members", {
  groupId: uuid("group_id").notNull().references(() => gameGuilds.groupId, { onDelete: "cascade" }),
  guid: text("guid").notNull(),
  /** Nom complet tel que le jeu le donne (« Prénom Nom »). */
  name: text("name").notNull(),
  cls: text("cls").notNull().default(""),
  level: smallint("level").notNull(),
  /**
   * Heure de ce que dit `level` : liste de guilde, XP (ligne P) ou montée de niveau (ligne U). La plus récente fait foi,
   * même plus basse (8/11 : un relevé retouché à la main avait mis un perso 60 ; le site gardait le plus haut niveau vu).
   */
  levelAt: ts("level_at"),
  rank: text("rank").notNull().default(""),
  rankIndex: smallint("rank_index").notNull().default(0),
  online: boolean("online").notNull().default(false),
  lastOnlineAt: ts("last_online_at"),
  note: text("note").notNull().default(""),
  /** Note d'officier : seulement d'un relevé envoyé par un officier du site, dont le rang en jeu peut la lire. */
  officerNote: text("officer_note").notNull().default(""),
  /** Dernière XP lue par l'addon du joueur (ligne P) : dans le niveau xp_level, relevée à xp_at. */
  xp: integer("xp"),
  xpMax: integer("xp_max"),
  xpLevel: smallint("xp_level"),
  xpAt: ts("xp_at"),
  /** Premier et dernier relevé où il figure ; arrivée (journal) et départ. */
  firstSeenAt: ts("first_seen_at").notNull(),
  seenAt: ts("seen_at").notNull(),
  joinedAt: ts("joined_at"),
  leftAt: ts("left_at"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.groupId, t.guid] }),
  index("guild_members_left_idx").on(t.leftAt).where(sql`${t.leftAt} IS NOT NULL`),
]);

/**
 * Journal de guilde (arrivées, départs, promotions…), dédoublonné : le jeu ne donne qu'un « il y a N heures », la date
 * n'est connue qu'à l'heure près. Effacé au bout de 12 mois (purges).
 */
export const guildEvents = pgTable("guild_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  groupId: uuid("group_id").notNull().references(() => gameGuilds.groupId, { onDelete: "cascade" }),
  type: text("type").$type<GuildEventType>().notNull(),
  player1: text("player1").notNull().default(""),
  player2: text("player2").notNull().default(""),
  rankIndex: smallint("rank_index"),
  /** Nom du rang (liste de guilde du même relevé), pour les promotions et rétrogradations. */
  rankName: text("rank_name"),
  at: ts("at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("guild_events_group_idx").on(t.groupId, t.at),
  index("guild_events_at_idx").on(t.at),
  check("guild_events_type_chk", sql`${t.type} in ('invite', 'join', 'promote', 'demote', 'remove', 'quit')`),
]);

/**
 * Historique des niveaux (Course au 60) : date exacte notée par l'addon à la montée (lignes U, « exact »), sinon date du
 * relevé qui a vu le niveau (« roster » : montée vue entre deux listes ; « seen » : premier relevé, pas une montée).
 * announced_at : annonce Discord déjà publiée (une fois par perso et par palier).
 */
export const guildLevels = pgTable("guild_levels", {
  groupId: uuid("group_id").notNull().references(() => gameGuilds.groupId, { onDelete: "cascade" }),
  guid: text("guid").notNull(),
  level: smallint("level").notNull(),
  reachedAt: ts("reached_at").notNull(),
  source: text("source").$type<"exact" | "roster" | "seen">().notNull(),
  announcedAt: ts("announced_at"),
}, t => [
  primaryKey({ columns: [t.groupId, t.guid, t.level] }),
  index("guild_levels_reached_idx").on(t.reachedAt),
  check("guild_levels_source_chk", sql`${t.source} in ('exact', 'roster', 'seen')`),
]);

/**
 * Joueur de la guilde (mains et alts) : un compte du site (user_id) ou un joueur sans compte, créé par un officier
 * (« Rattacher à… », « Nouveau joueur ») ou par une suggestion acceptée. Les persos d'un même compte (GUID sur ses
 * fiches) le rejoignent tout seuls : ils ne sont pas enregistrés ici. main_guid : main choisi (sinon le main du site,
 * sinon le plus haut niveau).
 */
export const guildPlayers = pgTable("guild_players", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  mainGuid: text("main_guid"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("guild_players_user_uq").on(t.groupId, t.userId).where(sql`${t.userId} IS NOT NULL`),
  index("guild_players_group_idx").on(t.groupId),
]);

/**
 * Rattachement d'un perso de guilde (GUID) à un joueur : lien d'officier (« Rattacher à… », qui prime), suggestion d'une
 * note acceptée par un officier (« note »), ou perso déclaré par le joueur (« declared »). Gardé si la guilde est déliée
 * puis reliée. confirmed : réponse du joueur à « Est-ce ton perso ? » (null : pas encore ; « Non » retire le lien).
 */
export const guildLinks = pgTable("guild_links", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  guid: text("guid").notNull(),
  playerId: uuid("player_id").notNull().references(() => guildPlayers.id, { onDelete: "cascade" }),
  source: text("source").$type<"note" | "officer" | "declared">().notNull(),
  confirmed: boolean("confirmed"),
  byId: uuid("by_id").references(() => users.id, { onDelete: "set null" }),
  byName: text("by_name").notNull().default(""),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.groupId, t.guid] }),
  index("guild_links_player_idx").on(t.playerId),
  check("guild_links_source_chk", sql`${t.source} in ('note', 'officer', 'declared')`),
]);

/**
 * Banque de la guilde du jeu (lignes B, T, I, X, O du relevé FRL), consultation seule. Une ligne par guilde : le relevé le
 * plus récent (heure de la ligne B) et l'or, qui suit le relevé le plus récent qui le donne. Le contenu de chaque onglet
 * est dans guild_bank_tabs (son dernier relevé lu), les mouvements dans guild_bank_log. « Délier » efface tout.
 * sent_by : compte du site qui a envoyé le relevé (traçabilité, jamais affiché).
 */
export const guildBank = pgTable("guild_bank", {
  groupId: uuid("group_id").primaryKey().references(() => gameGuilds.groupId, { onDelete: "cascade" }),
  /** Relevé le plus récent appliqué (heure de la ligne B), et le perso qui l'a fait. */
  at: ts("at").notNull(),
  by: text("by").notNull().default(""),
  /** Or en cuivre, et heure du relevé qui l'a donné (null : le jeu ne l'a jamais dit). */
  money: bigint("money", { mode: "number" }),
  moneyAt: ts("money_at"),
  /** Nombre d'onglets (au plus 8) : les onglets de 1 à tabs. */
  tabs: smallint("tabs").notNull().default(0),
  sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * Onglet de la banque : son nom (relevé le plus récent) et ses cases occupées telles que le dernier relevé qui l'a lu les a
 * vues. read_at null : jamais lu (le rang de ceux qui ont envoyé un relevé ne le voit pas, ou la banque s'est fermée trop tôt).
 */
export const guildBankTabs = pgTable("guild_bank_tabs", {
  groupId: uuid("group_id").notNull().references(() => gameGuilds.groupId, { onDelete: "cascade" }),
  tab: smallint("tab").notNull(),
  name: text("name").notNull().default(""),
  readAt: ts("read_at"),
  readBy: text("read_by").notNull().default(""),
  sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
  /** Cases occupées (1 à 98), dans l'ordre des cases. */
  slots: jsonb("slots").$type<{ slot: number; id: number; n: number }[]>().notNull().default([]),
}, t => [primaryKey({ columns: [t.groupId, t.tab] })]);

/**
 * Journaux de la banque, dédoublonnés comme le journal de guilde (le jeu ne donne qu'un « il y a N heures » : la date n'est
 * connue qu'à l'heure près). kind « item » : dépôt, retrait ou déplacement d'un objet dans un onglet (tab1 → tab2 pour un
 * déplacement) ; « money » : mouvement d'or (amount en cuivre). Effacé au bout de 12 mois (purges).
 */
export const guildBankLog = pgTable("guild_bank_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  groupId: uuid("group_id").notNull().references(() => gameGuilds.groupId, { onDelete: "cascade" }),
  kind: text("kind").$type<"item" | "money">().notNull(),
  tab: smallint("tab"),
  /** Type du jeu : deposit, withdraw, move, repair… */
  type: text("type").notNull(),
  who: text("who").notNull().default(""),
  itemId: integer("item_id"),
  count: integer("count"),
  tab1: smallint("tab1"),
  tab2: smallint("tab2"),
  amount: bigint("amount", { mode: "number" }),
  at: ts("at").notNull(),
  sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("guild_bank_log_group_idx").on(t.groupId, t.kind, t.at),
  index("guild_bank_log_at_idx").on(t.at),
  check("guild_bank_log_kind_chk", sql`${t.kind} in ('item', 'money')`),
]);

export type BankRequestRowStatus = "pending" | "prepared" | "done" | "refused" | "cancelled";
/**
 * Demande de retrait à la banque de la guilde (Forever) : un membre demande une quantité d'un objet de la banque, un officier,
 * le propriétaire ou un banquier la prépare, la remet ou la refuse. Visible par tous les membres de la guilde. Ouverte :
 * pending ou prepared ; les demandes closes (done, refused, cancelled) sont effacées 90 jours après leur clôture (purges).
 * handled_by_name : prénom du perso de celui qui a traité (« à récupérer auprès de Kaeldra »), gardé s'il quitte la guilde.
 */
export const bankRequests = pgTable("bank_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull(),
  quantity: integer("quantity").notNull(),
  note: text("note").notNull().default(""),
  status: text("status").$type<BankRequestRowStatus>().notNull().default("pending"),
  handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
  handledByName: text("handled_by_name").notNull().default(""),
  reason: text("reason").notNull().default(""),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
}, t => [
  index("bank_requests_group_status_idx").on(t.groupId, t.status),
  check("bank_requests_status_chk", sql`${t.status} IN ('pending', 'prepared', 'done', 'refused', 'cancelled')`),
  check("bank_requests_quantity_chk", sql`${t.quantity} >= 1`),
]);

/**
 * MP du bot au demandeur quand sa demande devient « préparée » ou « refusée » : le bot les prend une fois (claimed_at),
 * les envoie si le joueur a lié son Discord et gardé les messages du bot, et confirme l'envoi (sent_at). Effacés avec la demande.
 */
export const bankRequestNotices = pgTable("bank_request_notices", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  requestId: uuid("request_id").notNull().references(() => bankRequests.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"prepared" | "refused">().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  claimedAt: ts("claimed_at"),
  sentAt: ts("sent_at"),
}, t => [
  index("bank_request_notices_pending_idx").on(t.id).where(sql`${t.claimedAt} IS NULL`),
  index("bank_request_notices_request_idx").on(t.requestId),
  check("bank_request_notices_kind", sql`${t.kind} IN ('prepared', 'refused')`),
]);

/**
 * Guilde du jeu proposée (relevé d'un officier qui a plusieurs guildes Forever sans lien) : affichée dans
 * l'Administration de chacune, avec « Lier ». Le relevé est gardé pour remplir la guilde tout de suite. 30 jours (purges).
 */
export const guildLinkProposals = pgTable("guild_link_proposals", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  name: text("name").notNull(),
  realm: text("realm").notNull().default(""),
  faction: text("faction").notNull().default(""),
  members: integer("members").notNull().default(0),
  proposedBy: uuid("proposed_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  proposedByName: text("proposed_by_name").notNull(),
  text: text("text").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.groupId, t.key] }), index("guild_link_proposals_created_idx").on(t.createdAt)]);

/* ---------- Signalements (bug, idée, question) ---------- */

export type ReportKind = "bug" | "idea" | "question";
export type ReportArea = "site" | "addon" | "bot" | "companion";
export type ReportStatus = "new" | "wip" | "done" | "refused";

/**
 * Signalement d'un joueur connecté, sur l'une ou l'autre adresse. Gardé sur le site (suivi par le joueur, page admin)
 * et posté dans le salon Discord des admins (site_settings « reports_channel »). Capture d'écran ré-encodée en WebP.
 */
export const reports = pgTable("reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  /** Nom affiché au moment du signalement (le compte peut disparaître). */
  author: text("author").notNull(),
  game: text("game").$type<Game>().notNull(),
  kind: text("kind").$type<ReportKind>().notNull(),
  area: text("area").$type<ReportArea>().notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  page: text("page").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  addonVersion: text("addon_version"),
  image: bytea("image"),
  status: text("status").$type<ReportStatus>().notNull().default("new"),
  reply: text("reply").notNull().default(""),
  repliedAt: ts("replied_at"),
  repliedBy: text("replied_by"),
  /** Réponse lue par le joueur (pastille du menu tant que null après une réponse). */
  replySeenAt: ts("reply_seen_at"),
  discordChannelId: text("discord_channel_id"),
  discordMessageId: text("discord_message_id"),
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  index("reports_user_idx").on(t.userId, t.createdAt),
  index("reports_status_idx").on(t.status, t.createdAt),
  check("reports_kind", sql`${t.kind} IN ('bug', 'idea', 'question')`),
  check("reports_area", sql`${t.area} IN ('site', 'addon', 'bot', 'companion')`),
  check("reports_status", sql`${t.status} IN ('new', 'wip', 'done', 'refused')`),
]);

/** Réglages du site (une ligne par clé) : salon Discord des signalements, dernière sauvegarde réussie (« backup_status »), etc. */
export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type SiteAlertKind = "bot_down" | "bot_up" | "backup_late" | "backup_ok" | "guild_stale" | "guild_ok";
/**
 * Alertes de surveillance (lib/site-status.ts) : le bot Discord ne répond plus / répond à nouveau, la sauvegarde de nuit
 * est en retard / rétablie, la liste d'une guilde n'est plus prise / l'est de nouveau (lib/guild-health.ts). Chaque alerte part par e-mail aux admins du site (emailed_at), puis le bot la poste dans le
 * salon des signalements quand il répond (posted_at). created_at : le moment de l'événement.
 */
export const siteAlerts = pgTable("site_alerts", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  kind: text("kind").$type<SiteAlertKind>().notNull(),
  text: text("text").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  emailedAt: ts("emailed_at"),
  postedAt: ts("posted_at"),
}, t => [
  check("site_alerts_kind", sql`${t.kind} IN ('bot_down', 'bot_up', 'backup_late', 'backup_ok', 'guild_stale', 'guild_ok')`),
]);

/** Annonces Discord à supprimer (raid supprimé sur le site) : le bot les traite puis les efface. */
export const discordDeletions = pgTable("discord_deletions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  channelId: text("channel_id").notNull(),
  messageId: text("message_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/* ---------- Avis (feedback) par le bot Discord ---------- */

export type FeedbackStatus = "new" | "wip" | "done" | "refused";

/**
 * Réglages d'un serveur Discord : salon où arrivent les avis, salon du bouton « Donner mon avis ».
 * Facultatif : groupe du site qui suit les avis (Administration → Avis, chef et officiers), choisi parmi les groupes
 * déjà liés à ce serveur. Sans groupe, les avis restent seulement dans Discord.
 */
export const feedbackSettings = pgTable("feedback_settings", {
  guildId: text("guild_id").primaryKey(),
  /** Nom du serveur Discord au dernier réglage (affiché sur le site). */
  guildName: text("guild_name").notNull().default(""),
  inboxChannelId: text("inbox_channel_id").notNull(),
  panelChannelId: text("panel_channel_id"),
  panelMessageId: text("panel_message_id"),
  allowAnonymous: boolean("allow_anonymous").notNull().default(true),
  groupId: uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
  updatedBy: text("updated_by").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [index("feedback_settings_group_idx").on(t.groupId)]);

/**
 * Avis publiés. Sans groupe : seul le lien avis ↔ auteur est gardé, 30 jours (le texte reste dans Discord).
 * Suivi par un groupe : texte, statut et conversation gardés jusqu'à suppression par un officier ; l'auteur (pour la
 * réponse par le bot) est oublié 30 jours après la clôture (« Fait » ou « Refusé »). Un avis anonyme ne montre jamais
 * son auteur sur le site : authorId ne sert qu'au bot.
 */
export const feedbacks = pgTable("feedbacks", {
  id: uuid("id").primaryKey(),
  guildId: text("guild_id").notNull(),
  channelId: text("channel_id").notNull(),
  messageId: text("message_id").notNull(),
  anonymous: boolean("anonymous").notNull(),
  authorId: text("author_id"),
  groupId: uuid("group_id").references(() => groups.id, { onDelete: "set null" }),
  /** Avis suivi par un groupe : texte et nom (signé seulement). */
  text: text("text"),
  authorName: text("author_name"),
  status: text("status").$type<FeedbackStatus>().notNull().default("new"),
  closedAt: ts("closed_at"),
  /** Dernier message de l'auteur (l'avis ou une réponse) : pastille des officiers. */
  authorAt: ts("author_at").notNull().defaultNow(),
  /** Statut à reporter sur le message du salon de l'équipe. */
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  index("feedbacks_created_idx").on(t.createdAt),
  index("feedbacks_group_idx").on(t.groupId, t.authorAt),
  check("feedbacks_status", sql`${t.status} IN ('new', 'wip', 'done', 'refused')`),
]);

/** Conversation d'un avis suivi : réponses de l'équipe (Discord ou site) et de l'auteur. */
export const feedbackMessages = pgTable("feedback_messages", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  feedbackId: uuid("feedback_id").notNull().references(() => feedbacks.id, { onDelete: "cascade" }),
  from: text("from").$type<"team" | "author">().notNull(),
  /** Officier qui répond, ou auteur d'un avis signé ; null pour l'auteur d'un avis anonyme. */
  name: text("name"),
  text: text("text").notNull(),
  source: text("source").$type<"discord" | "site">().notNull(),
  /** Réponse de l'équipe : remise en MP (null : écrite sur le site, le bot ne l'a pas encore envoyée). */
  delivered: boolean("delivered"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("feedback_messages_idx").on(t.feedbackId, t.createdAt),
  index("feedback_messages_pending_idx").on(t.createdAt).where(sql`${t.source} = 'site' AND ${t.delivered} IS NULL`),
  check("feedback_messages_from", sql`${t.from} IN ('team', 'author')`),
  check("feedback_messages_source", sql`${t.source} IN ('discord', 'site')`),
]);

/** Dernière visite d'un officier dans les avis de son groupe (pastilles). */
export const feedbackSeen = pgTable("feedback_seen", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  seenAt: ts("seen_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.groupId] })]);

/** Soft reserve : objets réservés par un perso pour un raid. */
export const softReserves = pgTable("soft_reserves", {
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.raidId, t.characterId, t.itemId] }),
  index("soft_reserves_char_idx").on(t.characterId, t.itemId),
]);

/**
 * Réservations d'un raid venues de Softres.it (28/12/2026) : liste collée par un officier. Tant que `raids.softres` est posé, elle
 * remplace les réservations du site (gardées). `characterId` : perso de la guilde reconnu ou choisi ; null : joueur de passage.
 */
export const softresEntries = pgTable("softres_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").references(() => characters.id, { onDelete: "set null" }),
  /** Nom écrit sur Softres.it. */
  name: text("name").notNull(),
  cls: text("cls").notNull().default(""),
  itemId: integer("item_id").notNull(),
  /** Nom de l'objet dans la liste, au cas où notre base ne le connaît pas. */
  itemName: text("item_name").notNull().default(""),
  note: text("note").notNull().default(""),
}, t => [index("softres_entries_raid_idx").on(t.raidId), index("softres_entries_char_idx").on(t.characterId)]);

/**
 * Catalogue de butin appris par les bilans des raids (les tables de butin ne sont pas dans les fichiers du jeu) :
 * objet vu tomber, par instance et par boss, tous groupes confondus. Aucune donnée de joueur.
 */
export const lootCatalog = pgTable("loot_catalog", {
  instance: text("instance").notNull(),
  boss: text("boss").notNull().default(""),
  itemId: integer("item_id").notNull(),
  seen: integer("seen").notNull().default(1),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.instance, t.boss, t.itemId] })]);

/**
 * Compte des objets reçus (lot I) : objet d'un bilan que les officiers sortent du compte (donné par erreur, désenchanté…).
 * Repéré par l'objet, le prénom en jeu de celui qui l'a reçu et l'heure notée par l'addon : un nouveau collage du bilan le garde.
 */
export const lootExclusions = pgTable("loot_exclusions", {
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull(),
  /** Prénom en jeu, en minuscules. */
  recipient: text("recipient").notNull(),
  at: integer("at").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.raidId, t.itemId, t.recipient, t.at] })]);

/**
 * Suivi du butin : changement de receveur d'un objet du bilan, fait par un officier sur le site. Gardé à part du bilan
 * (comme les exclusions) pour l'emporter sur tout nouvel envoi. Repéré par l'objet, l'heure notée par l'addon (à 2 s près)
 * et le prénom en jeu que le bilan portait au moment du changement.
 */
export const lootReceivers = pgTable("loot_receivers", {
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull(),
  at: integer("at").notNull(),
  /** Prénom en jeu du bilan au moment du changement, en minuscules. */
  recipient: text("recipient").notNull(),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.raidId, t.itemId, t.at, t.recipient] })]);

/**
 * Bilan rempli à la main (22/12/2026) : objet noté après coup par un officier, gardé à part du bilan de l'addon et réuni à
 * lui à la lecture (lib/raid-books.ts). Sans perso : joueur de passage, l'objet ne compte pour personne.
 */
export const manualLoot = pgTable("manual_loot", {
  id: uuid("id").primaryKey().defaultRandom(),
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  itemId: integer("item_id").notNull(),
  characterId: uuid("character_id").references(() => characters.id, { onDelete: "set null" }),
  /** Nom du receveur au moment de la saisie (le seul, pour un joueur de passage). */
  name: text("name").notNull(),
  boss: text("boss").notNull().default(""),
  how: text("how").$type<LootHow>().notNull(),
  /** Compo où l'objet est tombé (raid « 2 × 10 »). */
  comp: smallint("comp").notNull().default(1),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [index("manual_loot_raid_idx").on(t.raidId)]);

/** Présence notée à la main (persos venus) ; ne sert que tant que le raid (ou la compo) n'a pas de bilan de l'addon. */
export const manualPresence = pgTable("manual_presence", {
  raidId: uuid("raid_id").notNull().references(() => raids.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  comp: smallint("comp").notNull().default(1),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.raidId, t.characterId] })]);

/** Corrections manuelles du compte (± avec motif) sur un perso du groupe ; comptées si elles tombent dans la période. */
export const lootCorrections = pgTable("loot_corrections", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  delta: smallint("delta").notNull(),
  note: text("note").notNull(),
  /** Catégorie du détail (BiS, Upgrade, jet MS) : la correction compte aussi dans celle-ci ; null : dans le total seulement. */
  kind: text("kind").$type<LootCategory>(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("loot_corrections_group_idx").on(t.groupId, t.createdAt),
  check("loot_corrections_delta_chk", sql`${t.delta} between -20 and 20 and ${t.delta} <> 0`),
  check("loot_corrections_kind_chk", sql`${t.kind} IN ('bis', 'upgrade', 'ms')`),
]);

/* ---------- Roster Companion (lot K1) ---------- */

/**
 * Appareils reliés (Roster Companion) : un jeton par appareil, haché comme les sessions, valable seulement pour la
 * synchro (/api/sync) ; révocable depuis Compte & sécurité ou depuis l'appli.
 */
export const devices = pgTable("devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  platform: text("platform").notNull().default(""),
  appVersion: text("app_version").notNull().default(""),
  tokenHash: text("token_hash").notNull(),
  lastIp: text("last_ip"),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  /** Dernier envoi ou dernière réception de données (pas un simple contrôle du jeton). */
  lastSyncAt: ts("last_sync_at"),
  revokedAt: ts("revoked_at"),
}, t => [
  uniqueIndex("devices_token_uq").on(t.tokenHash),
  index("devices_user_idx").on(t.userId),
]);

/**
 * Demandes d'appairage (façon « device flow », RFC 8628) : l'appli affiche le code, le joueur le valide sur le site,
 * l'appli récupère son jeton une seule fois. pairHash : SHA-256 de l'identifiant secret que seule l'appli connaît.
 */
export const devicePairings = pgTable("device_pairings", {
  id: uuid("id").primaryKey().defaultRandom(),
  pairHash: text("pair_hash").notNull(),
  userCode: text("user_code").notNull(),
  name: text("name").notNull(),
  platform: text("platform").notNull().default(""),
  appVersion: text("app_version").notNull().default(""),
  ip: text("ip"),
  status: text("status", { enum: ["pending", "approved", "denied", "done"] }).notNull().default("pending"),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  lastPollAt: ts("last_poll_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
}, t => [
  uniqueIndex("device_pairings_hash_uq").on(t.pairHash),
  uniqueIndex("device_pairings_code_uq").on(t.userCode),
]);

/** Persos du jeu que le joueur a choisi d'ignorer (perso de banque…) : l'appli ne les propose plus. */
export const addonIgnored = pgTable("addon_ignored", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  game: text("game").$type<Game>().notNull(),
  key: text("key").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.game, t.key] })]);

/* ---------- Module BiS (lot BiS-1, 24/11/2026) ---------- */

/**
 * Corrections d'un admin du site sur un objet : « non obtenable » (l'objet sort de toutes les BiS), faction quand le
 * jeu ne la donne pas, provenance (remplace celle de départ, BIS_SOURCE_SEED).
 */
export const itemOverrides = pgTable("item_overrides", {
  itemId: integer("item_id").primaryKey(),
  unobtainable: boolean("unobtainable").notNull().default(false),
  /** null : faction trouvée automatiquement ; "both" : les deux factions. */
  faction: text("faction", { enum: ["Alliance", "Horde", "both"] }),
  source: jsonb("source").$type<BisSource>(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Poids des caractéristiques par spé : ceux d'une guilde (officiers) ou d'un joueur pour lui. */
export const bisWeights = pgTable("bis_weights", {
  scope: text("scope", { enum: ["group", "user"] }).notNull(),
  /** Identifiant du groupe ou du joueur, selon scope. */
  scopeId: uuid("scope_id").notNull(),
  /** Clé du profil (BIS_PROFILES, ex. druid-feral-cat). */
  profile: text("profile").notNull(),
  weights: jsonb("weights").$type<Weights>().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.scope, t.scopeId, t.profile] })]);

/**
 * Avis d'un joueur sur l'effet d'un objet (24/12/2026) : 0 « Ignorer », 1 « Utile », 2 « Très utile ». Il compte dans son
 * score à lui, pour cette spé ; la guilde n'en voit que le nombre. Sans avis : pas de ligne.
 */
export const bisEffectRatings = pgTable("bis_effect_ratings", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Clé du profil (BIS_PROFILES, ex. druid-feral-cat). */
  profile: text("profile").notNull(),
  itemId: integer("item_id").notNull(),
  rating: smallint("rating").$type<EffectRating>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.userId, t.profile, t.itemId] }),
  check("bis_effect_ratings_rating_chk", sql`${t.rating} IN (0, 1, 2)`),
]);

/* ---------- Sondages (26/11/2026) ---------- */

/**
 * Sondage de la guilde, posé depuis Discord (/sondage, /dispos) ou depuis le site (Guilde › Sondages) :
 * - « choice » : une question, 2 à 10 choix, un ou plusieurs par votant, anonyme ou public, résultats en direct ou à la fin ;
 * - « dates » : 2 à 8 créneaux (date de chacun) ; chacun répond Oui ou Si besoin à chaque créneau ; jamais anonyme ;
 *   le meilleur créneau peut devenir un raid (raid_id).
 * Le message Discord est posé dans `channel_id` (salon de la commande, ou celui des raids du groupe pour un sondage du
 * site ; null : sondage du site seulement) et republié quand discord_changed_at > discord_synced_at.
 */
export const polls = pgTable("polls", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  kind: text("kind").$type<PollKind>().notNull(),
  question: text("question").notNull(),
  options: jsonb("options").$type<PollOption[]>().notNull(),
  multi: boolean("multi").notNull().default(false),
  /** Plusieurs choix : au plus ce nombre par votant (null : sans limite). */
  maxChoices: smallint("max_choices"),
  anonymous: boolean("anonymous").notNull().default(false),
  results: text("results").$type<PollResults>().notNull().default("live"),
  /** Disponibilités : nom du raid à créer sur le meilleur créneau (facultatif, repris dans « Créer le raid sur ★ »). */
  raidName: text("raid_name").notNull().default(""),
  /** Fin prévue (null : jusqu'à ce qu'il soit clos, au plus POLL_MAX_DAYS jours) ; clos le (à la main ou à la fin). */
  closesAt: ts("closes_at"),
  closedAt: ts("closed_at"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** Nom du créateur (recopié : « Posé par … »). */
  creatorName: text("creator_name").notNull(),
  raidId: uuid("raid_id").references(() => raids.id, { onDelete: "set null" }),
  /** Grand sondage : son 2e tour, une fois posé (« 2e tour avec les 5 premiers »). */
  runoffId: uuid("runoff_id").references((): AnyPgColumn => polls.id, { onDelete: "set null" }),
  channelId: text("channel_id"),
  discordChannelId: text("discord_channel_id"),
  discordMessageId: text("discord_message_id"),
  discordChangedAt: ts("discord_changed_at").notNull().defaultNow(),
  discordSyncedAt: ts("discord_synced_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, t => [
  index("polls_group_idx").on(t.groupId, t.createdAt),
  index("polls_open_idx").on(t.closedAt, t.closesAt),
  check("polls_kind_chk", sql`${t.kind} in ('choice', 'dates')`),
  check("polls_results_chk", sql`${t.results} in ('live', 'end')`),
  check("polls_question_chk", sql`char_length(${t.question}) between 1 and 200`),
  check("polls_max_choices_chk", sql`${t.maxChoices} is null or ${t.maxChoices} between 2 and 100`),
]);

/**
 * Vote : un compte du site (voter_key « u:<compte> », sur le site ou depuis Discord quand il est lié et membre) ou,
 * depuis Discord sans compte, un identifiant Discord seul (« d:<id> »). yes : choix votés (A) ou créneaux « Oui » (B) ;
 * maybe : créneaux « Si besoin » (B). name et role : perso (ou pseudo) et rôle de son main au moment du vote.
 */
export const pollVotes = pgTable("poll_votes", {
  pollId: uuid("poll_id").notNull().references(() => polls.id, { onDelete: "cascade" }),
  voterKey: text("voter_key").notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  discordUserId: text("discord_user_id"),
  name: text("name").notNull(),
  role: text("role").$type<"Tank" | "Heal" | "DPS">(),
  yes: jsonb("yes").$type<number[]>().notNull().default([]),
  maybe: jsonb("maybe").$type<number[]>().notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.pollId, t.voterKey] })]);

/**
 * Résumés de raid tirés de Warcraft Logs (podium, 30/11/2026) : posés par /logs ou par le champ du Bilan, par un officier
 * ou le créateur du raid. Un rapport par guilde (le recoller met le résumé à jour, même lien public). Page publique
 * /resume/<slug> ; retiré par un officier (removed_at), le lien ne marche plus. `summary` garde aussi les chiffres de
 * chaque joueur, pour les hauts faits à venir.
 */
export const raidSummaries = pgTable("raid_summaries", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  raidId: uuid("raid_id").references(() => raids.id, { onDelete: "set null" }),
  code: text("code").notNull(),
  slug: text("slug").notNull(),
  title: text("title").notNull().default(""),
  zone: text("zone"),
  startedAt: ts("started_at").notNull(),
  endedAt: ts("ended_at").notNull(),
  summary: jsonb("summary").$type<RaidLogSummary>().notNull(),
  postedBy: uuid("posted_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  removedAt: ts("removed_at"),
}, t => [
  uniqueIndex("raid_summaries_group_code_uq").on(t.groupId, t.code),
  uniqueIndex("raid_summaries_slug_uq").on(t.slug),
  index("raid_summaries_raid_idx").on(t.raidId),
]);
