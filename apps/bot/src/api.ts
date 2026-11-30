import type { Game, RaidLogSummary, Role, SignupStatus } from "@forever/game-data";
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
  raid: { id: string; name: string; description: string; scheduledAt: string | null; url: string; changedAt: string; size?: number; difficulty?: string | null };
  /** Jeu du groupe (Roster : WoW Retail) ; absent : Forever. Langue du bot pour la guilde (absente : français). */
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
  unreachable: { name: string; why: "no-discord" | "dm-off" }[];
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
/** Course au 60 (Forever) : montée de niveau à annoncer dans le salon de la guilde (une seule fois, remise par le site). */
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
  group: { id: string; name: string; lang: "fr" | "en"; game: "forever" | "retail" };
  summary: Omit<RaidLogSummary, "players">; present: string[]; loot: { itemId: number; name: string }[]; createdAt: string; updatedAt: string; canManage: boolean;
}
export type QuestType = "collect" | "craft" | "dungeon" | "help" | "other";
export type QuestTakerState = "taken" | "turned_in" | "validated" | "paid" | "received" | "abandoned" | "removed" | "expired";
export interface QuestItem { id: number; name: string; quality: number; icon: string | null; qty: number }
export interface QuestView {
  id: string; type: QuestType; title: string; description: string; state: "open" | "running" | "done" | "closed" | "cancelled";
  objective: { item: QuestItem | null; text: string };
  reward: { copper: number; items: QuestItem[]; text: string; label: string };
  places: number; free: number; minLevel: number | null; profession: string; dueAt: string | null;
  creator: string; takers: { id: string; name: string; state: QuestTakerState }[];
  group: { id: string; name: string; lang?: Lang };
  channelId: string | null; messageId: string | null; changedAt: string; url: string;
}
export type QuestNoticeKind = "taken" | "turned_in" | "rejected" | "validated" | "paid" | "not_received" | "received" | "cancelled" | "expired" | "removed"
  | "remind_validate" | "remind_pay" | "remind_receive";
export interface QuestNotice {
  id: number; discordUserId: string; kind: QuestNoticeKind;
  payload: { questId: string; takerId?: string; title: string; groupName: string; lang?: Lang; other: string; reward: string; note?: string; url: string };
}
export interface QuestNewBody {
  guildId: string; channelId: string; discordUserId: string; type?: QuestType; title: string; objective: string; description?: string;
  gold?: number; reward?: string; places?: number; dueAt?: string | null;
}
export interface PollVoter { name: string; role: PollRole | null; guest: boolean }
export interface PollNewBody {
  guildId: string; channelId: string; discordUserId: string; kind: PollKind; question: string; options: { label: string; at?: string | null }[];
  multi?: boolean; maxChoices?: number | null; anonymous?: boolean; results?: "live" | "end"; closesAt?: string | null; raidName?: string;
}

export interface Current { status: SignupStatus; characterId: string | null; cls: string; spec: string }
export interface ChoiceChar { id: string; name: string; cls: string; spec1: string; spec2: string; specs: { name: string; role: Role }[] }
export type Choices =
  | { mode: "member"; linked: true; current: Current | null; characters: ChoiceChar[]; game?: Game; lang?: Lang }
  | { mode: "guest"; linked: boolean; current: Current | null; game?: Game; lang?: Lang };
export interface SignupBody { status: SignupStatus; characterId?: string | null; cls?: string; spec?: string }
export interface Deletion { id: number; channelId: string; messageId: string }
/** Salon à part d'un raid récurrent, et le nom qu'il doit porter (date du raid courant, ex. jeudi-15-10). */
export interface ChannelName { templateId: string; guildId: string; channelId: string; name: string }
/** Salon lié (celui du groupe, des commandes, d'un raid récurrent, des sorties ou des sondages) et le nom que le site en connaît (null : inconnu). */
export interface LinkedChannel { kind: "group" | "orders" | "template" | "outings" | "polls" | "quests"; id: string; guildId: string | null; channelId: string; name: string | null }
/** Liaison d'un salon : raids du groupe, commandes d'artisanat, sorties donjon, sondages, ou salon à part d'un raid récurrent. */
export type BindResult =
  | { group: { id: string; name: string; lang?: Lang }; kind: "raids" | "orders" | "outings" | "polls" | "quests" }
  | { group: { id: string; name: string; lang?: Lang }; kind: "template"; template: { id: string; name: string; rename?: boolean; next?: string | null } };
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
  /** Salons des raids récurrents à renommer, avec le nom attendu. */
  channelNames() { return this.req<ChannelName[]>("GET", "/internal/discord/channel-names"); }
  /** Nom actuel du salon d'un raid récurrent et erreur du dernier renommage (affichés sur le site). */
  channelReport(templateId: string, b: { channelId: string; name: string | null; error: string | null }) {
    return this.req<{ ok: boolean }>("POST", `/internal/discord/templates/${templateId}/channel`, b);
  }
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
  deletionDone(id: number) { return this.req<{ ok: true }>("DELETE", `/internal/discord/deletions/${id}`); }
  view(raidId: string) { return this.req<RaidView>("GET", `/internal/discord/raids/${raidId}/view`); }
  choices(raidId: string, discordUserId: string) {
    return this.req<Choices>("GET", `/internal/discord/raids/${raidId}/choices?discordUserId=${encodeURIComponent(discordUserId)}`);
  }
  signup(raidId: string, b: SignupBody & { discordUserId: string; discordName: string }) {
    return this.req<RaidView>("POST", `/internal/discord/raids/${raidId}/signup`, b);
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
  questsOutbox() { return this.req<{ quests: QuestView[] }>("GET", "/internal/discord/quests/outbox"); }
  questPublished(id: string, b: { channelId: string; messageId: string; changedAt: string }) {
    return this.req<{ ok: true }>("POST", `/internal/discord/quests/${id}/published`, b);
  }
  questTake(id: string, discordUserId: string) { return this.req<{ view: QuestView }>("POST", `/internal/discord/quests/${id}/take`, { discordUserId }); }
  questTaker(id: string, takerId: string, action: "validate" | "paid", discordUserId: string) {
    return this.req<{ view: QuestView }>("POST", `/internal/discord/quests/${id}/takers/${takerId}/${action}`, { discordUserId });
  }
  questReject(id: string, takerId: string, b: { discordUserId: string; note: string }) {
    return this.req<{ view: QuestView }>("POST", `/internal/discord/quests/${id}/takers/${takerId}/reject`, b);
  }
  questReceived(id: string, b: { discordUserId: string; ok: boolean }) { return this.req<{ view: QuestView }>("POST", `/internal/discord/quests/${id}/received`, b); }
  questCanCreate(b: { guildId: string; channelId: string; discordUserId: string }) {
    return this.req<{ ok: true; group: { id: string; name: string; lang?: Lang } }>("GET", `/internal/discord/quests/can-create?${new URLSearchParams(b)}`);
  }
  createQuest(b: QuestNewBody) { return this.req<{ view: QuestView }>("POST", "/internal/discord/quests", b); }
  /** /logs : pose (ou met à jour) le résumé d'un rapport Warcraft Logs ; droits vérifiés par le site. */
  postLogs(b: { guildId: string; channelId: string; discordUserId: string; link: string }) { return this.req<{ summary: RaidSummaryView }>("POST", "/internal/discord/logs", b); }
  claimQuestNotices() { return this.req<{ notices: QuestNotice[] }>("POST", "/internal/discord/quests/notices/claim", {}); }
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
  /* Course au 60 (Forever) */
  claimLevelAnnounces() { return this.req<{ announces: LevelAnnounce[] }>("POST", "/internal/discord/guild/levels/claim", {}); }
  unsign(raidId: string, discordUserId: string) {
    return this.req<RaidView>("DELETE", `/internal/discord/raids/${raidId}/signup/${discordUserId}`);
  }
}
