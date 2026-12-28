import type { Game, LootMode, RaidChannelError, RaidLogSummary, Role, SignupStatus } from "@forever/game-data";
import { tr, type Lang } from "./i18n";

/** Client de l'API interne du site (réseau Docker uniquement, secret partagé). */

export interface ViewSignup {
  displayName: string; characterName: string | null; cls: string; spec: string; role: Role | null;
  status: SignupStatus; note: string; guest: boolean;
  /** Groupe dans la compo (null : pas placé). */
  group: number | null;
}
export interface RosterMember { name: string; cls: string; spec: string; role: Role | null }
export interface RaidView {
  raid: {
    id: string; name: string; description: string; scheduledAt: string | null; url: string; changedAt: string; size?: number;
    /** 2 : raid « 2 × 10 », deux compos (groupes 1-2, puis 3-4). Absent : API d'avant, une seule. */
    comps?: number;
    /** Organisateur (créateur du raid) et mode de butin, affichés dans l'en-tête de l'annonce (absents : API d'avant). */
    leader?: string | null; lootMode?: LootMode;
  };
  /** Jeu du groupe (absent : Forever). Langue du bot pour la guilde (absente : français). */
  group: { id: string; name: string; game?: Game; lang?: Lang };
  channelId: string;
  messageId: string | null;
  signups: ViewSignup[];
  /** Compo validée par un officier (null tant qu'elle n'est pas publiée). */
  roster: { groups: { group: number; members: RosterMember[] }[] } | null;
}
export interface Recipient { discordUserId: string; status: SignupStatus; name: string; cls: string; spec: string; guest: boolean; group: number | null }
export interface Reminder { view: RaidView; recipients: Recipient[] }
/** Relance des sans-réponse : à qui écrire, qui n'est pas joignable, officiers à prévenir (relance automatique). */
export interface Nudge {
  view: RaidView; auto: boolean;
  recipients: { discordUserId: string; name: string }[];
  unreachable: { name: string; why: "no-discord" | "dm-off" | "no-account" }[];
  officers: string[];
}
/** « Demander à X » : un officier demande à un joueur de venir avec un perso précis. */
export interface Ask {
  id: string; discordUserId: string; character: { name: string; cls: string }; spec: string; role: Role | null; askedBy: string;
  current: { status: SignupStatus; characterName: string | null } | null;
  raid: { id: string; name: string; scheduledAt: string | null; url: string }; group: { id: string; name: string; game?: Game; lang?: Lang };
}
export interface AskAnswer { answer: "yes" | "no"; character: string; spec: string; url: string; view: RaidView | null; already: boolean }
/** Commande d'artisanat dans son salon Discord (lot F). */
export interface OrderView {
  id: string; group: { id: string; name: string; lang?: Lang }; channelId: string; messageId: string | null; changedAt: string; url: string;
  item: { id: number; name: string; quality: number } | null; recipeName: string; quantity: number; requester: string; character: string | null;
  crafters: string[]; status: "open" | "taken" | "done"; taker: string | null; reagents: { name: string; n: number; provided: boolean }[]; note: string;
}
/** Signalement (bug, idée, question) dans le salon des admins du site. */
export interface ReportView {
  id: string; channelId: string; messageId: string | null; changedAt: string; createdAt: string; url: string;
  kind: "bug" | "idea" | "question"; area: "site" | "addon" | "bot" | "companion"; title: string; body: string; author: string;
  site: string; page: string; browser: string; addonVersion: string | null; hasImage: boolean; status: "new" | "wip" | "done" | "refused"; reply: string; repliedBy: string | null;
}
/** Alerte de surveillance (bot tombé ou de retour, sauvegarde en retard ou rétablie), à poster dans le salon des signalements. */
export interface SiteAlertView {
  id: number; kind: "bot_down" | "bot_up" | "backup_late" | "backup_ok" | "guild_stale" | "guild_ok"; text: string; channelId: string;
  /** Moment de l'événement (ISO). */
  at: string;
}
/* ---------- Sorties donjon (Forever) ---------- */

export type OutingRole = "Tank" | "Heal" | "DPS";
export interface OutingMember { role: OutingRole; name: string; cls: string; spec: string; guest: boolean }
/** Sortie dans son salon Discord : de quoi dessiner l'annonce compacte. */
export interface OutingView {
  id: string; group: { id: string; name: string; lang?: Lang }; channelId: string; messageId: string | null; changedAt: string;
  /** Jour (Paris) au moment de la vue : renvoyé à la publication (le lendemain, « demain » devient « ce soir »). */
  today: string; url: string;
  dungeon: string; title: string; levels: string; day: string; at: string | null; note: string; creator: string;
  places: { tank: number; heal: number; dps: number };
  signups: OutingMember[]; waiting: OutingMember[];
}
export interface OutingCurrent { role: OutingRole; waiting: boolean; characterId: string | null; cls: string; spec: string }
export type OutingChoices =
  | { mode: "member"; linked: true; current: OutingCurrent | null; creator: boolean; levels: string; anyAtLevel: boolean; characters: { id: string; name: string; cls: string; level: number; spec: string }[]; lang?: Lang }
  | { mode: "guest"; linked: boolean; current: OutingCurrent | null; levels: string; lang?: Lang };
export interface OutingJoin { state: "in" | "waiting"; role: OutingRole; name: string; position: number | null }
export interface OutingSignupBody { role: OutingRole; characterId?: string | null; cls?: string; spec?: string; wait?: boolean }
export type OutingNoticeKind = "full" | "soon" | "moved" | "cancelled" | "promoted";
/** MP à envoyer (le texte est rendu par le bot). */
export interface OutingNotice {
  id: number; discordUserId: string; kind: OutingNoticeKind;
  payload: {
    outingId: string; groupName: string; title: string; levels: string; day: string; at: string | null; url: string; creator: string;
    oldDay?: string; oldAt?: string | null; isCreator?: boolean; role?: string; character?: string; count?: number; waiting?: number;
    /** Langue du bot pour la guilde (absente des MP plus anciens : français). */
    lang?: Lang;
  };
}
/**
 * Demandes de retrait à la banque (Forever) : MP à envoyer au demandeur quand sa demande est préparée ou refusée (le texte est rendu par le bot).
 * by : prénom de celui qui l'a traitée ; reason : motif du refus (vide : aucun).
 */
export interface BankNotice {
  id: number; discordUserId: string; kind: "prepared" | "refused";
  item: string; quantity: number; by: string; reason: string; groupName: string; url: string; lang?: Lang;
}
/** Montée de niveau (Forever) à annoncer dans le salon de la guilde (une seule fois, remise par le site). */
export interface LevelAnnounce {
  id: string; channelId: string; group: { id: string; name: string; lang?: Lang }; url: string;
  /** Nom complet du perso. */
  name: string; cls: string; level: number;
  /** Rang dans la guilde pour ce palier, date (ISO) exacte ou approximative, et en clair (« samedi 14/11 à 16:52 », « vers le 14/11 »). */
  rank: number; at: string; exact: boolean; when: string;
  /** Arrivé dans la guilde déjà à ce niveau : « rejoint la guilde, déjà niveau 60 », sans rang (site d'avant le 29/11 : absent). */
  joined?: boolean;
}
export interface DungeonChoice { key: string; name: string; levels: string; count: number; fits: boolean }
/* ---------- Sondages (/sondage, /dispos) ---------- */

export type PollKind = "choice" | "dates";
export type PollRole = "Tank" | "Heal" | "DPS";
export interface PollOptionView {
  id: number; label: string; at: string | null;
  /** null : résultats cachés jusqu'à la fin. */
  yes: number | null; maybe: number | null; no: number | null; roles: Record<PollRole, number> | null;
}
/** Sondage dans son salon Discord (même vue que le site). */
export interface PollView {
  id: string; kind: PollKind; question: string; multi: boolean; maxChoices: number | null; anonymous: boolean; results: "live" | "end"; hidden: boolean;
  options: PollOptionView[]; voters: number; best: number | null; leaders: number[];
  /** Grand sondage clos : qualifiés pour le 2e tour ; son 2e tour une fois posé. */
  qualifiers: number[]; runoffId: string | null;
  closesAt: string | null; deadline: string; closedAt: string | null; createdAt: string;
  creator: string; createdBy: string | null; raidName: string;
  raid: { id: string; name: string; scheduledAt: string | null; url: string } | null;
  group: { id: string; name: string; lang?: Lang };
  channelId: string | null; messageId: string | null; changedAt: string; url: string;
}
/* ----- Quêtes de guilde (Forever, 27/11/2026) ----- */
/** Résumé du raid tiré de Warcraft Logs (podium, 30/11/2026), tel que le site le renvoie. */
export interface RaidSummaryView {
  id: string; slug: string; url: string; reportUrl: string; raidId: string | null; raidName: string | null;
  group: { id: string; name: string; lang: "fr" | "en"; game: "forever" };
  summary: Omit<RaidLogSummary, "players">; present: string[]; loot: { itemId: number; name: string }[]; createdAt: string; updatedAt: string; canManage: boolean;
}
export interface PollVoter { name: string; role: PollRole | null; guest: boolean }
export interface PollNewBody {
  guildId: string; channelId: string; discordUserId: string; kind: PollKind; question: string; options: { label: string; at?: string | null }[];
  multi?: boolean; maxChoices?: number | null; anonymous?: boolean; results?: "live" | "end"; closesAt?: string | null; raidName?: string;
}

export interface Current { status: SignupStatus; characterId: string | null; cls: string; spec: string }
export interface ChoiceChar { id: string; name: string; cls: string; spec1: string; spec2: string; specs: { name: string; role: Role }[] }
/** Dernier choix d'inscription du joueur (raid du même nom, sinon guilde) : un perso et sa spé, ou classe et spé sans compte. */
export interface LastChoice { characterId: string | null; cls: string; spec: string }
export type Choices =
  | { mode: "member"; linked: true; current: Current | null; last?: LastChoice | null; characters: ChoiceChar[]; game?: Game; lang?: Lang }
  | { mode: "guest"; linked: boolean; current: Current | null; last?: LastChoice | null; game?: Game; lang?: Lang };
export interface SignupBody { status: SignupStatus; characterId?: string | null; cls?: string; spec?: string }
export interface Deletion { id: number; channelId: string; messageId: string }
/** Un salon par raid : salons à créer, à renommer, à supprimer (même forme que l'API, lib/raid-channels.ts). */
export interface RaidChannelWork {
  create: { raidId: string; groupId: string; guildId: string; modelChannelId: string; name: string; raidName: string; scheduledAt: string | null; lang: Lang }[];
  rename: { id: number; channelId: string; name: string; raidName: string; scheduledAt: string | null; lang: Lang; notice: { channelId: string; messageId: string } | null }[];
  remove: { id: number; channelId: string; notice: { channelId: string; messageId: string } | null }[];
}
/** Salon lié (celui du groupe, des commandes, des sorties ou des sondages) et le nom que le site en connaît (null : inconnu). */
export interface LinkedChannel { kind: "group" | "orders" | "outings" | "polls" | "bets"; id: string; guildId: string | null; channelId: string; name: string | null }
/** Liaison d'un salon : raids du groupe, commandes d'artisanat, sorties donjon ou sondages. */
export interface BindResult { group: { id: string; name: string; lang?: Lang }; kind: "raids" | "orders" | "outings" | "polls" | "bets" }
/** Pari de la Taverne dans le salon des paris (17/12/2026) : tout est calculé par le site. */
export interface BetView {
  id: string; group: { id: string; name: string; lang: Lang }; channelId: string; messageId: string | null; changedAt: string;
  question: string; status: "open" | "closed" | "resolved" | "cancelled"; outcome: "yes" | "no" | null;
  price: number; pot: number; bettors: number; closesAt: string; resolvedAt: string | null;
  raid: { name: string; at: string | null } | null; createdBy: string | null; resolvedBy: string | null; excluded: string[];
  winners: { count: number; paid: number } | null; best: { name: string; gain: number } | null; url: string;
  /** Pari en or (17/12/2026) : pot commun en pièces de cuivre (`pot`, `winners.paid`, `best.gain` aussi), caissier. */
  currency?: "tokens" | "gold"; pool?: BetPoolView | null; cashier?: string | null;
}
export interface BetPoolView { yes: number; no: number; pot: number; oddsYes: number | null; oddsNo: number | null }
/** Ticket d'un pari en or : montants en po ; gains en cuivre. */
export interface GoldQuote {
  currency: "gold"; available: number; remaining: number; maxStake: number; cashier: string;
  presets: { amount: number; gain: number; oddsAfter: number; max?: true }[];
  quote?: { amount: number; gain: number; oddsAfter: number; oddsBefore: number | null };
}
export interface GoldStaked { currency: "gold"; staked: number; available: number; total: number }
export interface GoldMine {
  currency: "gold"; status: BetView["status"] | "proposed"; outcome: "yes" | "no" | null; stakeYes: number; stakeNo: number;
  oddsYes: number | null; oddsNo: number | null; ifYes: number; ifNo: number; won: number | null; available: number; canSell: false;
}
/** Ticket : solde, montants tout prêts, et le montant choisi. */
export interface BetQuote {
  currency?: "tokens"; balance: number; price: number; presets: { amount: number; shares: number; payout: number; all?: boolean }[];
  quote?: { amount: number; shares: number; payout: number; cost: number; priceBefore: number; priceAfter: number };
}
export interface BetBought { currency?: "tokens"; shares: number; cost: number; balance: number; moved: boolean }
export interface BetMine {
  currency?: "tokens"; balance: number; status: BetView["status"] | "proposed"; outcome: "yes" | "no" | null;
  yes: number; no: number; paid: number; value: number; payoutYes: number; payoutNo: number; canSell: boolean;
}
/** Groupe du site qui suit les avis d'un serveur (Administration → Avis). */
export interface FeedbackTrack { groupId: string; groupName: string; game: Game; site: string; url: string; lang?: Lang }
export interface FeedbackConfig {
  guildId: string; inboxChannelId: string; panelChannelId: string | null; panelMessageId: string | null; allowAnonymous: boolean;
  guildName?: string; groupId?: string | null; track?: FeedbackTrack | null;
}
export interface FeedbackRecord { id: string; guildId: string; channelId: string; messageId: string; anonymous: boolean; authorId: string; tracked?: boolean }
export type FeedbackStatus = "new" | "wip" | "done" | "refused";
/** Groupe proposé par l'autocomplétion de /feedback-config (lié à ce serveur). */
export interface FeedbackGroupChoice { id: string; name: string; site: string; raidsChannelId: string | null; ordersChannelId: string | null }
/** Relève : réponse écrite sur le site à envoyer en MP, statut à reporter sur le message de l'avis. */
export interface FeedbackReplyOut { id: number; feedbackId: string; responder: string; text: string; authorId: string; guildId: string; guildName: string; channelId: string; messageId: string; original: string | null; lang?: Lang | null }
export interface FeedbackStatusOut { id: string; channelId: string; messageId: string; status: FeedbackStatus; changedAt: string; track: { groupName: string; site: string; url: string; lang?: Lang } }

/** Erreur renvoyée par le site ; `message` peut être montré tel quel au joueur. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export class InternalApi {
  /** lang : langue des messages d'erreur du site (en-tête X-Lang) ; withLang() en donne une copie. */
  constructor(private readonly base: string, private readonly secret: string, private readonly f: typeof fetch = fetch, readonly lang: Lang = "fr") {}

  /** Même client, messages du site dans cette langue (réponse à un joueur dans la langue de sa guilde). */
  withLang(lang: Lang) { return lang === this.lang ? this : new InternalApi(this.base, this.secret, this.f, lang); }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    const down = () => new ApiError(503, tr(this.lang, "Le site ne répond pas, réessaie dans un instant."));
    try {
      res = await this.f(this.base + path, {
        method,
        headers: { authorization: `Bearer ${this.secret}`, "x-lang": this.lang, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw down();
    }
    const data = await res.json().catch(() => ({})) as { error?: string };
    if (!res.ok) throw res.status >= 500 || !data.error ? down() : new ApiError(res.status, data.error);
    return data as T;
  }

  bind(b: { code: string; guildId: string; channelId: string; discordUserId: string; channelName?: string }) {
    return this.req<BindResult>("POST", "/internal/discord/bind", b);
  }
  /** Un salon par raid : le travail du bot. */
  raidChannels() { return this.req<RaidChannelWork>("GET", "/internal/discord/raid-channels"); }
  /** Salon d'un raid créé (et sa ligne dans #raids) ; kept = false : le raid n'en veut plus, le salon sera supprimé. */
  raidChannelCreated(b: { raidId: string; guildId: string; channelId: string; name: string; noticeChannelId: string | null; noticeMessageId: string | null }) {
    return this.req<{ kept: boolean }>("POST", "/internal/discord/raid-channels", b);
  }
  raidChannelRenamed(id: number, name: string) { return this.req<{ ok: boolean }>("POST", `/internal/discord/raid-channels/${id}/renamed`, { name }); }
  raidChannelRemoved(id: number) { return this.req<{ ok: boolean }>("DELETE", `/internal/discord/raid-channels/${id}`); }
  /** Discord a refusé la création pour cette guilde (affiché sur le site, nouvel essai dans une heure). */
  raidChannelFailed(groupId: string, error: RaidChannelError) { return this.req<{ ok: boolean }>("POST", `/internal/discord/groups/${groupId}/raid-channel-error`, { error }); }
  /** Tous les salons liés, avec le nom que le site en connaît. */
  linkedChannels() { return this.req<LinkedChannel[]>("GET", "/internal/discord/linked-channels"); }
  /** Nom actuel d'un salon lié (affiché sur le site, Administration → Discord). */
  channelName(b: { kind: LinkedChannel["kind"]; id: string; channelId: string; name: string }) {
    return this.req<{ ok: boolean; changed: boolean }>("POST", "/internal/discord/channel-name", b);
  }
  createRaid(b: { guildId: string; channelId: string; discordUserId: string; name: string; scheduledAt: string; description?: string }) {
    return this.req<RaidView>("POST", "/internal/discord/raids", b);
  }
  outbox() { return this.req<{ raids: RaidView[]; deletions: Deletion[] }>("GET", "/internal/discord/outbox"); }
  published(raidId: string, b: { channelId: string; messageId: string; changedAt: string }) {
    return this.req<{ ok: true }>("POST", `/internal/discord/raids/${raidId}/published`, b);
  }
  claimReminders() { return this.req<{ reminders: Reminder[] }>("POST", "/internal/discord/reminders/claim", {}); }
  claimNudges() { return this.req<{ nudges: Nudge[] }>("POST", "/internal/discord/nudges/claim", {}); }
  claimAsks() { return this.req<{ asks: Ask[] }>("POST", "/internal/discord/asks/claim", {}); }
  askFailed(id: string) { return this.req<{ ok: true }>("POST", `/internal/discord/asks/${id}/failed`, {}); }
  answerAsk(id: string, discordUserId: string, yes: boolean) {
    return this.req<AskAnswer>("POST", `/internal/discord/asks/${id}/answer`, { discordUserId, yes });
  }
  ordersOutbox() { return this.req<{ orders: OrderView[] }>("GET", "/internal/discord/orders/outbox"); }
  orderPublished(id: string, b: { channelId: string; messageId: string; changedAt: string }) {
    return this.req<{ ok: true }>("POST", `/internal/discord/orders/${id}/published`, b);
  }
  takeOrder(id: string, discordUserId: string) { return this.req<{ view: OrderView | null }>("POST", `/internal/discord/orders/${id}/take`, { discordUserId }); }
  bindReports(b: { guildId: string; channelId: string; discordUserId: string }) { return this.req<{ ok: true }>("POST", "/internal/discord/reports/bind", b); }
  reportsOutbox() { return this.req<{ reports: ReportView[] }>("GET", "/internal/discord/reports/outbox"); }
  reportPublished(id: string, b: { channelId: string; messageId: string; changedAt: string }) {
    return this.req<{ ok: true }>("POST", `/internal/discord/reports/${id}/published`, b);
  }
  /** Alertes de surveillance pas encore postées (vide tant qu'aucun salon des signalements n'est lié), la plus ancienne d'abord. */
  siteAlertsOutbox() { return this.req<{ alerts: SiteAlertView[] }>("GET", "/internal/discord/site-alerts/outbox"); }
  siteAlertPosted(id: number) { return this.req<{ ok: true }>("POST", `/internal/discord/site-alerts/${id}/posted`, {}); }
  /** Capture du signalement (WebP), ou null si elle n'existe plus. */
  async reportImage(id: string): Promise<Buffer | null> {
    const res = await this.f(`${this.base}/internal/discord/reports/${id}/image`, {
      headers: { authorization: `Bearer ${this.secret}` }, signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    return res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
  }
  /* ----- Paris de la Taverne (17/12/2026) ----- */
  betsOutbox() { return this.req<{ bets: BetView[] }>("GET", "/internal/discord/bets/outbox"); }
  betView(id: string) { return this.req<BetView>("GET", `/internal/discord/bets/${id}/view`); }
  betPublished(id: string, b: { channelId: string; messageId: string; changedAt: string }) { return this.req<{ ok: true }>("POST", `/internal/discord/bets/${id}/published`, b); }
  /** Carte du pari (PNG), ou null si elle n'a pas pu être faite (le message part sans image). */
  async betCard(id: string): Promise<Buffer | null> {
    const res = await this.f(`${this.base}/internal/discord/bets/${id}/card.png`, {
      headers: { authorization: `Bearer ${this.secret}` }, signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    return res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
  }
  betQuote(id: string, b: { discordUserId: string; side: "yes" | "no"; amount?: number }) { return this.req<BetQuote | GoldQuote>("POST", `/internal/discord/bets/${id}/quote`, b); }
  betBuy(id: string, b: { discordUserId: string; side: "yes" | "no"; amount: number; expectShares?: number }) { return this.req<BetBought | GoldStaked>("POST", `/internal/discord/bets/${id}/buy`, b); }
  betMine(id: string, b: { discordUserId: string }) { return this.req<BetMine | GoldMine>("POST", `/internal/discord/bets/${id}/mine`, b); }
  betSell(id: string, b: { discordUserId: string; side: "yes" | "no"; shares: number }) { return this.req<{ received: number; balance: number }>("POST", `/internal/discord/bets/${id}/sell`, b); }
  deletionDone(id: number) { return this.req<{ ok: true }>("DELETE", `/internal/discord/deletions/${id}`); }
  view(raidId: string) { return this.req<RaidView>("GET", `/internal/discord/raids/${raidId}/view`); }
  choices(raidId: string, discordUserId: string) {
    return this.req<Choices>("GET", `/internal/discord/raids/${raidId}/choices?discordUserId=${encodeURIComponent(discordUserId)}`);
  }
  signup(raidId: string, b: SignupBody & { discordUserId: string; discordName: string }) {
    return this.req<RaidView & { placeholder?: boolean }>("POST", `/internal/discord/raids/${raidId}/signup`, b);
  }
  /* Avis (feedback) : fonction autonome ; suivi facultatif par un groupe du site lié au serveur */
  feedbackConfig(guildId: string) { return this.req<{ config: FeedbackConfig | null }>("GET", `/internal/feedback/config/${guildId}`); }
  /** groupId : absent = garder le groupe actuel, null = plus de suivi sur le site. */
  saveFeedbackConfig(guildId: string, b: Omit<FeedbackConfig, "guildId" | "track" | "groupId"> & { updatedBy: string; updatedByName?: string; groupId?: string | null }) {
    return this.req<{ config: FeedbackConfig; previous: FeedbackConfig | null }>("PUT", `/internal/feedback/config/${guildId}`, b);
  }
  removeFeedbackConfig(guildId: string, by?: { by: string; byName: string }) {
    return this.req<{ previous: FeedbackConfig | null }>("DELETE", `/internal/feedback/config/${guildId}`, by ?? {});
  }
  feedbackGroups(guildId: string, q: string, game?: Game) {
    const qs = new URLSearchParams({ q: q.slice(0, 60), ...(game ? { game } : {}) });
    return this.req<{ groups: FeedbackGroupChoice[] }>("GET", `/internal/feedback/groups/${guildId}?${qs}`);
  }
  recordFeedback(b: FeedbackRecord & { text: string; authorName: string | null }) { return this.req<{ ok: true; tracked: boolean }>("POST", "/internal/feedback", b); }
  feedback(id: string) { return this.req<{ feedback: FeedbackRecord }>("GET", `/internal/feedback/${id}`); }
  /** Réponse écrite dans Discord (équipe ou auteur), ajoutée au fil d'un avis suivi. */
  feedbackMessage(id: string, b: { from: "team" | "author"; name: string | null; text: string; delivered?: boolean }) {
    return this.req<{ ok: true; tracked: boolean }>("POST", `/internal/feedback/${id}/messages`, b);
  }
  feedbackOutbox() { return this.req<{ replies: FeedbackReplyOut[]; statuses: FeedbackStatusOut[] }>("GET", "/internal/feedback/outbox"); }
  feedbackReplyDone(id: number, delivered: boolean) { return this.req<{ ok: true }>("POST", `/internal/feedback/replies/${id}`, { delivered }); }
  feedbackSynced(id: string, changedAt: string) { return this.req<{ ok: true }>("POST", `/internal/feedback/${id}/synced`, { changedAt }); }
  /* Sorties donjon (Forever) */
  outingsOutbox() { return this.req<{ outings: OutingView[] }>("GET", "/internal/discord/outings/outbox"); }
  outingPublished(id: string, b: { channelId: string; messageId: string; changedAt: string; renderedOn: string }) {
    return this.req<{ ok: true }>("POST", `/internal/discord/outings/${id}/published`, b);
  }
  outingChoices(id: string, discordUserId: string, role: OutingRole) {
    return this.req<OutingChoices>("GET", `/internal/discord/outings/${id}/choices?discordUserId=${encodeURIComponent(discordUserId)}&role=${role}`);
  }
  outingSignup(id: string, b: OutingSignupBody & { discordUserId: string; discordName: string }) {
    return this.req<{ result: OutingJoin; view: OutingView }>("POST", `/internal/discord/outings/${id}/signup`, b);
  }
  outingUnsign(id: string, discordUserId: string) {
    return this.req<{ removed: boolean; view: OutingView }>("DELETE", `/internal/discord/outings/${id}/signup/${discordUserId}`);
  }
  createOuting(b: { guildId: string; channelId: string; discordUserId: string; dungeon: string; day: string; at: string | null; note?: string }) {
    return this.req<{ view: OutingView; character: string; role: OutingRole; open: { mine: number; max: number } }>("POST", "/internal/discord/outings", b);
  }
  dungeonChoices(b: { guildId: string; channelId: string; discordUserId: string; q: string }) {
    const qs = new URLSearchParams({ ...b, q: b.q.slice(0, 60) });
    return this.req<{ choices: DungeonChoice[] }>("GET", `/internal/discord/outings/dungeons?${qs}`);
  }
  claimOutingNotices() { return this.req<{ notices: OutingNotice[] }>("POST", "/internal/discord/outings/notices/claim", {}); }
  /* Sondages */
  /** /logs : pose (ou met à jour) le résumé d'un rapport Warcraft Logs ; droits vérifiés par le site. */
  postLogs(b: { guildId: string; channelId: string; discordUserId: string; link: string }) { return this.req<{ summary: RaidSummaryView }>("POST", "/internal/discord/logs", b); }
  pollCanCreate(b: { guildId: string; channelId: string; discordUserId: string }) {
    return this.req<{ ok: true; group: { id: string; name: string; lang?: Lang } }>("GET", `/internal/discord/polls/can-create?${new URLSearchParams(b)}`);
  }
  createPoll(b: PollNewBody) { return this.req<{ view: PollView }>("POST", "/internal/discord/polls", b); }
  pollsOutbox() { return this.req<{ polls: PollView[] }>("GET", "/internal/discord/polls/outbox"); }
  pollPublished(id: string, b: { channelId: string; messageId: string; changedAt: string }) {
    return this.req<{ ok: true }>("POST", `/internal/discord/polls/${id}/published`, b);
  }
  pollView(id: string) { return this.req<PollView>("GET", `/internal/discord/polls/${id}/view`); }
  pollVote(id: string, b: { discordUserId: string; discordName: string; optionId: number }) {
    return this.req<{ vote: { yes: number[] }; name: string; guest: boolean; view: PollView }>("POST", `/internal/discord/polls/${id}/vote`, b);
  }
  /** Grand sondage : un menu de « Voter » (ses choix dans scope). */
  pollChoicesIn(id: string, b: { discordUserId: string; discordName: string; scope: number[]; yes: number[] }) {
    return this.req<{ vote: { yes: number[] }; name: string; guest: boolean; view: PollView }>("PUT", `/internal/discord/polls/${id}/choices`, b);
  }
  pollRunoff(id: string, b: { discordUserId: string; question?: string; closesAt?: string | null }) {
    return this.req<{ view: PollView; first: PollView }>("POST", `/internal/discord/polls/${id}/runoff`, b);
  }
  pollDates(id: string, b: { discordUserId: string; discordName: string; yes?: number[]; maybe?: number[] }) {
    return this.req<{ vote: { yes: number[]; maybe: number[] }; name: string; role: PollRole | null; guest: boolean; view: PollView }>("PUT", `/internal/discord/polls/${id}/dates`, b);
  }
  pollMine(id: string, b: { discordUserId: string; discordName: string }) {
    return this.req<{ vote: { yes: number[]; maybe: number[] } | null; name: string; role: PollRole | null; guest: boolean; view: PollView }>(
      "GET", `/internal/discord/polls/${id}/mine?${new URLSearchParams(b)}`);
  }
  pollVoters(id: string) {
    return this.req<{ options: { id: number; yes: PollVoter[]; maybe: PollVoter[] }[]; none: PollVoter[]; view: PollView }>("GET", `/internal/discord/polls/${id}/voters`);
  }
  pollEnd(id: string, b: { discordUserId: string; closesAt: string | null }) { return this.req<{ view: PollView }>("PUT", `/internal/discord/polls/${id}/end`, b); }
  /** « ⚙️ Gérer » : la vue si ce joueur Discord est le créateur ou un officier, sinon un refus (403). */
  pollManage(id: string, discordUserId: string) { return this.req<PollView>("GET", `/internal/discord/polls/${id}/manage?discordUserId=${encodeURIComponent(discordUserId)}`); }
  pollClose(id: string, discordUserId: string) { return this.req<{ already: boolean; view: PollView }>("POST", `/internal/discord/polls/${id}/close`, { discordUserId }); }
  pollRaid(id: string, b: { discordUserId: string; name: string; scheduledAt: string }) {
    return this.req<{ raid: { id: string; name: string; scheduledAt: string; url: string | null }; hasChannel: boolean; announcement: RaidView | null; view: PollView }>(
      "POST", `/internal/discord/polls/${id}/raid`, b);
  }
  /* Demandes de retrait à la banque (Forever) */
  claimBankNotices() { return this.req<{ notices: BankNotice[] }>("POST", "/internal/discord/bank/notices/claim", {}); }
  bankNoticeSent(id: number) { return this.req<{ ok: true }>("POST", `/internal/discord/bank/notices/${id}/sent`, {}); }
  /* Annonces des montées de niveau (Forever) */
  claimLevelAnnounces() { return this.req<{ announces: LevelAnnounce[] }>("POST", "/internal/discord/guild/levels/claim", {}); }
  unsign(raidId: string, discordUserId: string) {
    return this.req<RaidView>("DELETE", `/internal/discord/raids/${raidId}/signup/${discordUserId}`);
  }
}
