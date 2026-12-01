/**
 * Guilde du jeu (Forever, lot « Guilde ») : lecture du relevé de l'addon (format FRL v1, docs/addon-format.md),
 * suggestions tirées des notes de guilde, règles de la Course au 60, et types des réponses de l'API
 * (routes /api/groups/:id/guild…, /api/groups/:id/home), partagés tels quels avec le site.
 *
 * La clé d'un perso de guilde est son GUID (`Player-<serveur>-<hex>`) : les prénoms ne sont pas uniques dans une
 * guilde, et une guilde mélange plusieurs serveurs. Le nom complet (« Prénom Nom ») sert à l'affichage.
 */
import { BANK_MAX_TABS, BANK_SLOTS } from "./bank";
import { CLASSES, LAUNCH_AT, MAX_LEVEL, type ClassName } from "./core";
import { GAME_TIMEZONE, zonedParts } from "./time";
import type { RepTier } from "./reputation";
import { sealError, sealState } from "./seal";

/* ---------- GUID et noms ---------- */

const GUID_RE = /^Player-(\d{1,6})-([0-9A-Fa-f]{1,16})$/;
/** GUID d'un perso du jeu, normalisé (hexadécimal en majuscules) ; null s'il n'en est pas un. */
export function normalizeGuid(s: string | null | undefined): string | null {
  const m = GUID_RE.exec((s ?? "").trim());
  return m ? `Player-${m[1]}-${m[2]!.toUpperCase()}` : null;
}

const clean = (s: string | undefined, max: number) => (s ?? "").replace(/[|\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
/** Prénom d'un nom complet (« Greta Coulé » → « Greta », « Greta-Royaume » → « Greta »). */
export const firstNameOf = (name: string) => clean(name, 80).split(/[\s-]/)[0] ?? "";
/** Comparaison des noms : sans casse ni accents. */
export const nameKey = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("fr").replace(/\s+/g, " ").trim();
/** Clé d'une guilde du jeu, comme l'addon : « <guilde>-<royaume>-<faction> ». */
export const guildKeyOf = (g: { name: string; realm: string; faction: string }) => `${g.name}-${g.realm}-${g.faction}`;

/* ---------- FRL v1 : relevé de la guilde (jeu → site) ---------- */

export const GUILD_EVENT_TYPES = ["invite", "join", "promote", "demote", "remove", "quit"] as const;
export type GuildEventType = (typeof GUILD_EVENT_TYPES)[number];

export interface GuildRosterMember {
  guid: string;
  /** Nom tel que le jeu le donne (« Prénom Nom »). */
  name: string;
  cls: ClassName | null;
  level: number;
  rank: string;
  /** 0 : maître de guilde. */
  rankIndex: number;
  online: boolean;
  /** Hors ligne depuis (heures, d'après le jeu) ; 0 en ligne, null si inconnu. */
  hoursOffline: number | null;
  note: string;
  officerNote: string;
}
export interface GuildLogEntry {
  type: GuildEventType;
  /** Joueur 1 (qui invite, promeut, renvoie ; qui arrive ou part) et joueur 2 (qui est invité, promu, renvoyé). */
  player1: string; player2: string;
  /** Nouveau rang (promotion, rétrogradation). */
  rankIndex: number | null;
  /** Il y a (heures, d'après le jeu : la date n'est connue qu'à l'heure près). */
  hoursAgo: number;
}
export interface GuildXpLine { name: string; guid: string | null; level: number; xp: number; xpMax: number; at: number }
export interface GuildLevelLine { name: string; guid: string | null; level: number; at: number }
/** Onglet de la banque (ligne T) : visible (le rang du releveur le voit) et lu (ses cases ont été relevées). */
export interface GuildBankTabLine { tab: number; name: string; visible: boolean; read: boolean }
/** Case occupée (ligne I) : onglet et case de 1 à 98, objet et quantité. */
export interface GuildBankSlot { tab: number; slot: number; id: number; n: number }
/** Ligne du journal d'un onglet (ligne X) : objet et quantité s'ils sont donnés, onglets de départ et d'arrivée pour un déplacement. */
export interface GuildBankLogLine { tab: number; type: string; who: string; itemId: number | null; n: number | null; tab1: number | null; tab2: number | null; hoursAgo: number }
/** Ligne du journal de l'or (ligne O) : montant en cuivre, null si le jeu ne l'a pas dit. */
export interface GuildMoneyLogLine { type: string; who: string; amount: number | null; hoursAgo: number }
/** Banque de guilde relevée (lignes B, T, I, X, O) : `money` en cuivre, null si le jeu ne l'a pas dit ; journaux : les plus récents d'abord. */
export interface GuildBankExport {
  at: number; by: string; money: number | null; ntabs: number;
  tabs: GuildBankTabLine[]; items: GuildBankSlot[]; log: GuildBankLogLine[]; moneyLog: GuildMoneyLogLine[];
}
export interface GuildExport {
  name: string; faction: string; realm: string; addon: string;
  /** Liste de guilde (null : pas relevée). `total` : nombre de membres donné par le jeu ; complète si toutes les lignes M sont là. */
  roster: { at: number; by: string; officerNotes: boolean; myRank: string; total: number; complete: boolean; members: GuildRosterMember[]; skipped: number } | null;
  /** Journal de guilde, les plus récents d'abord. */
  journal: { at: number; by: string; events: GuildLogEntry[] } | null;
  /** Banque de guilde (null : pas relevée). */
  bank: GuildBankExport | null;
  xp: GuildXpLine[];
  levels: GuildLevelLine[];
}

/** Taille d'un bloc FRL (guilde de 1 000 membres, banque comprise). */
export const MAX_FRL_BYTES = 256 * 1024;
const MAX_FRL_LINES = 6000;
const int = (s: string | undefined) => { const n = Number.parseInt((s ?? "").trim(), 10); return Number.isFinite(n) ? n : null; };
const nat = (s: string | undefined) => { const n = int(s); return n !== null && n >= 0 ? n : null; };
/** Type d'une ligne de journal de la banque (« deposit », « withdrawForTab »…) : lettres seules ; null sinon. */
const bankType = (s: string | undefined) => { const t = (s ?? "").trim(); return /^[A-Za-z]{1,20}$/.test(t) ? t : null; };
/** Lignes de journal gardées par onglet (X) et pour l'or (O). */
const BANK_LOG_LINES = 50;
/** Onglet de départ ou d'arrivée d'un déplacement (X) : de 1 à 8 s'il est donné, null sinon. */
const bankTabRef = (s: string | undefined) => { const n = nat(s); return n !== null && n >= 1 && n <= BANK_MAX_TABS ? n : null; };
const classOf = (token: string | undefined) => (Object.keys(CLASSES) as ClassName[]).find(c => c.toUpperCase() === (token ?? "").trim().toUpperCase()) ?? null;

function parseFRLBlock(lines: string[]): { ok: true; data: GuildExport } | { ok: false; error: string } {
  const head = lines[0]!.split(";");
  if (head[1] !== "1") return { ok: false, error: `version du relevé de guilde non gérée (${head[1] ?? "?"}) : mets le site à jour` };
  const end = lines.at(-1)!.split(";");
  if (end[0] !== "END" || nat(end[1]) !== lines.length - 2) return { ok: false, error: "relevé de guilde incomplet : recopie tout le texte, jusqu'à la ligne END" };
  if (lines.length > MAX_FRL_LINES) return { ok: false, error: "relevé de guilde trop long" };
  // Sceau de l'addon (1.6.5, seal.ts) : sans lui, ou retouché, le relevé est refusé
  const seal = sealState(lines);
  if (seal !== "ok") return { ok: false, error: sealError(seal) };
  const name = clean(head[2], 60), faction = clean(head[3], 20), realm = clean(head[9], 60);
  if (!name) return { ok: false, error: "relevé sans guilde (perso sans guilde ?)" };
  const rosterAt = nat(head[4]) ?? 0;
  const data: GuildExport = {
    name, faction, realm, addon: clean(head[10], 20),
    roster: rosterAt > 0 ? { at: rosterAt, by: clean(head[5], 80), officerNotes: head[6]?.trim() === "1", myRank: clean(head[7], 60), total: nat(head[8]) ?? 0, complete: false, members: [], skipped: 0 } : null,
    journal: null, bank: null, xp: [], levels: [],
  };
  let mLines = 0;
  const seen = new Set<string>();
  // Banque : ce qui est déjà lu (une ligne T par onglet, une ligne I par case, 50 lignes X par onglet), la remise à zéro se fait à chaque ligne B
  let bankTabs = new Set<number>(), bankSlots = new Set<string>(), bankLogs = new Map<number, number>();
  for (const line of lines.slice(1, -1)) {
    const f = line.split(";");
    if (f[0] === "M" && data.roster) {
      mLines++;
      const guid = normalizeGuid(f[10]), level = nat(f[3]), mName = clean(f[1], 80);
      if (!guid || !mName || level === null || seen.has(guid)) { data.roster.skipped++; continue; }
      seen.add(guid);
      const hours = nat(f[7]);
      data.roster.members.push({
        guid, name: mName, cls: classOf(f[2]), level: Math.min(MAX_LEVEL, Math.max(1, level)), rank: clean(f[4], 60), rankIndex: Math.min(20, nat(f[5]) ?? 0),
        online: f[6]?.trim() === "1", hoursOffline: f[6]?.trim() === "1" ? 0 : hours, note: clean(f[8], 200), officerNote: data.roster.officerNotes ? clean(f[9], 200) : "",
      });
    } else if (f[0] === "J") {
      const at = nat(f[1]);
      data.journal = at ? { at, by: clean(f[2], 80), events: [] } : null;
    } else if (f[0] === "E" && data.journal) {
      const type = (f[1] ?? "").trim() as GuildEventType, hours = nat(f[5]);
      if (!GUILD_EVENT_TYPES.includes(type) || hours === null || data.journal.events.length >= 200) continue;
      const rank = nat(f[4]); // borné comme celui des lignes M : la colonne de la base est un smallint
      data.journal.events.push({ type, player1: clean(f[2], 80), player2: clean(f[3], 80), rankIndex: rank === null ? null : Math.min(20, rank), hoursAgo: hours });
    } else if (f[0] === "P") {
      const level = nat(f[2]), xp = nat(f[3]), xpMax = nat(f[4]), at = nat(f[5]);
      if (level === null || level < 1 || xp === null || xpMax === null || !at || data.xp.length >= 60) continue;
      data.xp.push({ name: clean(f[1], 80), guid: normalizeGuid(f[6]), level: Math.min(MAX_LEVEL, level), xp, xpMax, at });
    } else if (f[0] === "U") {
      const level = nat(f[2]), at = nat(f[3]);
      if (level === null || level < 2 || level > MAX_LEVEL || !at || data.levels.length >= 60 * 60) continue;
      data.levels.push({ name: clean(f[1], 80), guid: normalizeGuid(f[4]), level, at });
    } else if (f[0] === "B") {
      const at = nat(f[1]);
      data.bank = at ? { at, by: clean(f[2], 80), money: nat(f[3]), ntabs: Math.min(BANK_MAX_TABS, nat(f[4]) ?? 0), tabs: [], items: [], log: [], moneyLog: [] } : null;
      bankTabs = new Set(); bankSlots = new Set(); bankLogs = new Map();
    } else if (f[0] === "T" && data.bank) {
      const tab = nat(f[1]);
      if (tab === null || tab < 1 || tab > data.bank.ntabs || bankTabs.has(tab)) continue;
      bankTabs.add(tab);
      data.bank.tabs.push({ tab, name: clean(f[2], 40), visible: f[3]?.trim() === "1", read: f[4]?.trim() === "1" });
    } else if (f[0] === "I" && data.bank) {
      const tab = nat(f[1]), slot = nat(f[2]), id = nat(f[3]), key = `${tab}:${slot}`;
      if (tab === null || tab < 1 || tab > data.bank.ntabs || slot === null || slot < 1 || slot > BANK_SLOTS || !id || bankSlots.has(key)) continue;
      bankSlots.add(key);
      data.bank.items.push({ tab, slot, id, n: nat(f[4]) || 1 }); // une case occupée a au moins un objet
    } else if (f[0] === "X" && data.bank) {
      const tab = nat(f[1]), type = bankType(f[2]), hours = nat(f[8]);
      if (tab === null || tab < 1 || tab > data.bank.ntabs || !type || hours === null || (bankLogs.get(tab) ?? 0) >= BANK_LOG_LINES) continue;
      bankLogs.set(tab, (bankLogs.get(tab) ?? 0) + 1);
      data.bank.log.push({ tab, type, who: clean(f[3], 80), itemId: nat(f[4]) || null, n: nat(f[5]), tab1: bankTabRef(f[6]), tab2: bankTabRef(f[7]), hoursAgo: hours });
    } else if (f[0] === "O" && data.bank) {
      const type = bankType(f[1]), hours = nat(f[4]);
      if (!type || hours === null || data.bank.moneyLog.length >= BANK_LOG_LINES) continue;
      data.bank.moneyLog.push({ type, who: clean(f[2], 80), amount: nat(f[3]), hoursAgo: hours });
    }
  }
  if (data.roster) data.roster.complete = data.roster.total > 0 && mLines >= data.roster.total;
  return { ok: true, data };
}

/** Blocs FRL d'un texte (lignes de chaque bloc, de l'en-tête à END), 5 au plus. */
export function guildBlocks(text: string): string[][] {
  const blocks: string[][] = [];
  let current: string[] | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("FRL;")) { current = [line]; blocks.push(current); }
    else if (/^(FR|RR)[A-Z];/.test(line)) current = null;
    else if (current && line) current.push(line);
  }
  return blocks.slice(0, 5);
}

/** Un relevé de guilde lu, avec son texte (gardé tel quel pour une guilde proposée). */
export interface GuildBlock { data: GuildExport; text: string }

/** Relevés de guilde d'un texte collé ou envoyé (un bloc FRL par guilde, après les persos). Un bloc abîmé est signalé sans bloquer les autres. */
export function parseGuildBlocks(text: string): { blocks: GuildBlock[]; errors: string[] } {
  const blocks: GuildBlock[] = [], errors: string[] = [];
  for (const b of guildBlocks(text)) {
    const r = parseFRLBlock(b);
    if (r.ok) blocks.push({ data: r.data, text: b.join("\n") }); else errors.push(r.error);
  }
  return { blocks, errors };
}
export function parseGuildExports(text: string): { data: GuildExport[]; errors: string[] } {
  const r = parseGuildBlocks(text);
  return { data: r.blocks.map(b => b.data), errors: r.errors };
}

/* ---------- Suggestions tirées des notes de guilde ---------- */

/**
 * Nom désigné par une note de guilde comme main de ce perso : « Alt de X », « Alt X », « X alt », « Alt: X », « Alt - X »,
 * « Reroll de X », « Reroll X », « RR X », « Main: X », « (X) », « [X] », « <X> », « X's alt »… (sans casse ni accents,
 * français et anglais). Null sinon (« Main » ou « Alt » seuls ne désignent personne). La note qui vaut exactement le nom
 * d'un membre est reconnue par resolveNoteTarget.
 */
export function noteTarget(note: string): string | null {
  const n = clean(note, 200);
  if (!n) return null;
  const name = "([\\p{L}][\\p{L}'’]*(?: [\\p{L}][\\p{L}'’]*)?)";
  // Séparateur après le mot-clé : ponctuation, « de » / « of » / « d' », ou une espace (jamais collé : « Altaïr » n'est pas « Alt aïr »)
  const sep = "(?:\\s*[:=\\-–]\\s*|\\s+(?:de|of)\\s+|\\s+d['’]\\s*|\\s+)";
  const forms = [
    new RegExp(`^(?:alt|reroll|rr|double compte|dc|perso)${sep}${name}$`, "iu"),
    // Nom au plus court : « Kaeldra's alt » → « Kaeldra »
    new RegExp(`^${name.replace(/\*/g, "*?")}(?:'s|’s)?\\s+(?:alt|reroll|rr)$`, "iu"),
    new RegExp(`^main${sep}${name}$`, "iu"),
    new RegExp(`^[(\\[<]\\s*${name}\\s*[)\\]>]$`, "iu"),
  ];
  for (const re of forms) {
    const m = re.exec(n);
    const x = m?.[1]?.trim();
    if (x && !/^(alt|main|reroll|rr)$/i.test(x)) return x;
  }
  return null;
}

/**
 * Membre désigné par une note : nom complet, sinon prénom s'il n'y en a qu'un. Plusieurs candidats : « ambiguë ».
 * `members` : membres actuels (le perso de la note exclu).
 */
export function resolveNoteTarget<M extends { guid: string; name: string }>(note: string, members: readonly M[]): { target: M | null; candidates: M[] } | null {
  const raw = clean(note, 200);
  // Note sans forme reconnue : seulement si elle vaut exactement le nom (ou le prénom) d'un membre
  const wanted = nameKey(noteTarget(raw) ?? raw);
  if (!wanted) return null;
  const full = members.filter(m => nameKey(m.name) === wanted);
  const byFirst = !wanted.includes(" ") ? members.filter(m => nameKey(firstNameOf(m.name)) === wanted) : [];
  const found = full.length ? full : byFirst;
  if (!found.length) return null;
  return { target: found.length === 1 ? found[0]! : null, candidates: found.length > 1 ? found.slice(0, 5) : [] };
}

/* ---------- Course au 60 ---------- */

/** Annonces Discord des montées de niveau : rien, les 60 seulement (défaut), ou tous les 10 niveaux (20 à 60). */
export const LEVEL_ANNOUNCES = ["none", "sixty", "tens"] as const;
export type LevelAnnounce = (typeof LEVEL_ANNOUNCES)[number];
export const DEFAULT_LEVEL_ANNOUNCE: LevelAnnounce = "sixty";
/** Paliers annoncés selon le réglage. */
export const announcedLevels = (a: LevelAnnounce): number[] => (a === "none" ? [] : a === "sixty" ? [MAX_LEVEL] : [20, 30, 40, 50, 60]);
/** Jalons de la course (colonnes 20, 40, 60). */
export const RACE_MILESTONES = [20, 40, 60] as const;
export type RaceMilestone = (typeof RACE_MILESTONES)[number];
/** Départ de la course : la sortie, le 5/11 à 00:00 (heure de Paris). */
export const RACE_START = LAUNCH_AT;
/** Jour de la course (1 le jour du départ : la sortie, ou celui de la guilde) ; null avant le départ. */
export function raceDay(now = Date.now(), start = RACE_START): number | null {
  if (now < start) return null;
  return Math.floor((now - start) / 86400e3) + 1;
}
/**
 * Départ de la course d'une guilde (refonte du 09/11) : la sortie du jeu, ou, pour une guilde liée plus tard sans aucun
 * 60 à son premier relevé, ce premier relevé (elle lance sa course toute seule). `firstRosterAt` : première liste reçue ;
 * `sixtyAtFirst` : un membre était déjà 60 à ce relevé.
 */
export function guildRaceStart(firstRosterAt: number | null, sixtyAtFirst: boolean): number {
  return firstRosterAt !== null && firstRosterAt > RACE_START && !sixtyAtFirst ? firstRosterAt : RACE_START;
}
/** Jours entiers entre la sortie et un instant (« 9 jours après la sortie »). */
export const daysSinceLaunch = (at: number) => Math.max(0, Math.floor((at - RACE_START) / 86400e3));
/** Rang écrit (« 1re », « 2e », « 10e ») : comme sur la maquette, « 1re de la guilde ». */
export const ordinalFr = (n: number) => (n === 1 ? "1re" : `${n}e`);
/** « 9 jours après la sortie », « le jour de la sortie ». */
export const afterLaunchText = (at: number) => {
  const d = daysSinceLaunch(at);
  return d === 0 ? "le jour de la sortie" : `${d} jour${d > 1 ? "s" : ""} après la sortie`;
};
/** Texte d'une annonce de niveau (Discord) : « 🏆 Kaeldra Nom atteint le niveau 60, 1re de la guilde, 9 jours après la sortie. » */
export function levelAnnounceText(a: { name: string; level: number; rank: number; at: number }) {
  return a.level >= MAX_LEVEL
    ? `🏆 ${a.name} atteint le niveau ${a.level}, ${ordinalFr(a.rank)} de la guilde, ${afterLaunchText(a.at)}.`
    : `⬆️ ${a.name} atteint le niveau ${a.level} · ${ordinalFr(a.rank)} de la guilde.`;
}
/** « samedi 14/11 à 16:52 » (exact) ou « vers le 14/11 » (date du relevé), heure de Paris. */
export function raceDateText(at: number, exact: boolean, timeZone = GAME_TIMEZONE, lang: "fr" | "en" = "fr") {
  const z = zonedParts(new Date(at), timeZone);
  const day = `${z.day}/${String(z.month).padStart(2, "0")}`;
  const en = lang === "en";
  if (!exact) return en ? `around ${day}` : `vers le ${day}`;
  const wd = (en ? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    : ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"])[z.weekday - 1];
  return `${wd} ${day} ${en ? "at" : "à"} ${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
}
/** Rang en anglais : « 1st », « 2nd », « 3rd », « 11th », « 21st ». */
export const ordinalEn = (n: number) => {
  const t = n % 100, u = n % 10;
  return `${n}${t >= 11 && t <= 13 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"}`;
};

/* ---------- Réponses de l'API (site) ---------- */

/**
 * Date d'un niveau : exacte (notée par l'addon à la montée) ou approximative (jour du relevé de la liste de guilde, « vers le »).
 * seen : niveau déjà atteint au premier relevé du perso (guilde liée en cours de course) : seulement « avant le », ordre inconnu.
 */
export interface RaceDate { at: string | null; exact: boolean; seen?: boolean }
/** Rattachement d'un perso à un joueur. account : persos du même compte du site (GUID envoyé par l'addon). */
export type GuildLinkSource = "account" | "note" | "officer" | "declared";

/** Perso de la guilde du jeu (GET /api/groups/:id/guild, /guild/chars). */
export interface GuildChar {
  guid: string;
  /** Nom complet tel que le jeu le donne, et prénom. */
  name: string; firstName: string;
  cls: ClassName | null;
  /** Race de la fiche du site (si le perso est rattaché à un compte qui l'a), sinon null. */
  race: string | null;
  level: number;
  rank: string; rankIndex: number;
  online: boolean;
  /** Dernière connexion (relevé moins « hors ligne depuis ») ; null si inconnue. */
  lastOnlineAt: string | null;
  /** Arrivée dans la guilde : journal de guilde (à l'heure près) ou relevé qui l'a vu arriver (approx) ; null : déjà là au premier relevé. */
  joinedAt: string | null; joinedApprox: boolean;
  note: string;
  /** Note d'officier : seulement pour les officiers du site (absente sinon). */
  officerNote?: string;
  /** % d'XP dans le niveau (addon du joueur), null sinon. */
  xpPct: number | null;
  /** Joueur auquel le perso appartient (clé de GuildPlayer), null s'il est « à rattacher ». */
  player: string | null;
  /** Main de son joueur (un perso seul est son propre main) ; false : alt, ou « à rattacher ». */
  isMain: boolean;
  /** Lien qui le rattache (null : perso seul, son propre joueur). confirmed : réponse à « Est-ce ton perso ? » (null : pas encore). */
  link: { source: GuildLinkSource; confirmed: boolean | null; by: string | null } | null;
  /** Mon perso (rattaché à mon compte). */
  mine: boolean;
  /**
   * Fiche du site de ce perso, qui le rattache à son compte : synchronisée par l'addon (même GUID), ou (byName, 8/11) rangée
   * dans la guilde et retrouvée par son nom. null : aucune fiche (« Créer sa fiche… » pour les officiers).
   */
  fiche: { id: string; byName: boolean } | null;
}
/** Un joueur : un compte du site (« u:<id> ») ou un joueur sans compte (« p:<id> » rattaché par un officier, « m:<guid> » perso seul). */
export interface GuildPlayer {
  key: string;
  account: { userId: string; displayName: string; avatarId: string | null } | null;
  /** GUID du main, puis des alts (du plus haut niveau au plus bas). */
  main: string; alts: string[];
  online: boolean; lastOnlineAt: string | null;
  me: boolean;
}
/** Suggestion tirée d'une note : le main désigné (ou plusieurs candidats si le prénom est ambigu). */
export interface GuildSuggestion {
  from: "note" | "officerNote";
  /** Texte de la note. */
  note: string;
  target: { guid: string; name: string; player: string | null } | null;
  candidates: { guid: string; name: string }[];
}
/** Perso « à rattacher » (bande des officiers) : arrivé depuis peu, ou une note propose son main. */
export interface GuildUnattached { guid: string; reason: "new" | "note"; suggestion: GuildSuggestion | null }
/** « Est-ce ton perso ? » : un officier a rattaché ce perso à mon compte. */
export interface GuildQuestion { guid: string; name: string; cls: ClassName | null; level: number; by: string | null; at: string }
export interface GuildRosterInfo {
  /** Liste relevée le, par (perso en jeu), complète ou non ; membres actuels. */
  at: string; by: string; complete: boolean; total: number;
}
/** Guilde du jeu liée (Administration) ; null si la guilde du site n'est pas liée. */
export interface GuildLinkInfo {
  name: string; realm: string; faction: string;
  linkedAt: string; linkedBy: string;
  /** Lien fait automatiquement (premier relevé d'un officier) ou à la main (guilde proposée). */
  auto: boolean;
  roster: GuildRosterInfo | null;
  journalAt: string | null;
}
export interface GuildMembersResponse {
  link: GuildLinkInfo | null;
  players: GuildPlayer[];
  chars: GuildChar[];
  /** Officiers seulement (vide pour les membres). */
  unattached: GuildUnattached[];
  questions: GuildQuestion[];
  canManage: boolean;
  me: { player: string | null };
}
export interface GuildCharsResponse { chars: GuildChar[]; total: number; players: Pick<GuildPlayer, "key" | "account" | "main">[] }

export type GuildMoveKind = "join" | "leave" | "remove" | "promote" | "demote" | "rep";
/** Événement de l'historique (journal de guilde) : arrivée (invité par), départ, renvoi (par), promotion ou rétrogradation (par, nouveau rang). */
export interface GuildMove {
  id: number; kind: GuildMoveKind;
  /** À l'heure près (journal du jeu). */
  at: string;
  who: { name: string; guid: string | null; cls: ClassName | null; level: number | null; joinedAt: string | null };
  by: string | null;
  rank: string | null;
  /** « rep » (réputation, 01/12/2026) : palier atteint auprès de la guilde, et son titre ; date exacte. */
  tier?: RepTier;
  title?: string | null;
}
export interface GuildHistoryResponse {
  moves: GuildMove[];
  journal: { at: string; by: string } | null;
  /** Plus ancien événement gardé (journal relevé depuis…). */
  since: string | null;
  more: boolean;
}

export interface RaceChar {
  guid: string; name: string; cls: ClassName | null; race: string | null;
  level: number; xpPct: number | null;
  /** Le joueur a l'addon (XP ou heures exactes relevées pour ce perso). */
  addon: boolean;
  /** Niveaux pris sur les 7 derniers jours. */
  weekGain: number;
  /** Dernière montée (date du niveau actuel). */
  last: RaceDate | null;
  /** Jalons atteints (absent : pas encore), avec leur date si elle est connue. */
  milestones: Partial<Record<RaceMilestone, RaceDate>>;
  isMain: boolean;
  /** Parti de la guilde (seulement sur un podium figé). */
  left?: boolean;
}
export interface RaceRow {
  rank: number; tie: boolean;
  player: string;
  account: { userId: string; displayName: string } | null;
  me: boolean;
  /** Perso le plus avancé du joueur, puis ses alts. */
  best: RaceChar; alts: RaceChar[];
}
export interface RaceCharRow { rank: number; tie: boolean; player: string; me: boolean; char: RaceChar; mainName: string | null }
export interface RacePodiumPlace {
  place: 1 | 2 | 3; tie: boolean;
  char: RaceChar; player: string | null;
  /** 60 atteint (null : encore en course, `racing`). */
  reached: RaceDate | null; days: number | null; racing: boolean;
}
export interface GuildRaceResponse {
  startsAt: string; started: boolean;
  /** Jour de la course (1 le jour de la sortie). */
  day: number | null;
  linked: boolean;
  /** « Premiers 60 » : figé dès qu'il y en a 3 ; complété par les premiers encore en course. */
  podium: { frozen: boolean; sixties: number; places: RacePodiumPlace[] };
  firstByClass: { cls: ClassName; char: RaceChar; player: string; me: boolean }[];
  /** Une ligne par joueur (son perso le plus avancé, ses alts à déplier). */
  rows: RaceRow[];
  /** « Tous les persos » : une ligne par perso. */
  chars: RaceCharRow[];
  me: { rank: number; tie: boolean; player: string } | null;
  announce: LevelAnnounce;
}

/** Accueil d'une guilde (Forever) : aujourd'hui et demain, mini-course, mouvements de la semaine. */
export type HomeAgendaItem =
  | {
    kind: "raid"; id: string; name: string; at: string; size: number;
    counts: { coming: number; tank: number; heal: number; dps: number; tentative: number };
    /** Mon inscription : statut, perso et spé (gardés quand je change seulement de statut). */
    mine: { status: string; characterName: string | null; characterId: string | null; spec: string } | null;
    /** Mon main dans la guilde (inscription en un clic). */
    mainId: string | null;
  }
  | {
    kind: "outing"; id: string; title: string; dungeon: string; levels: string; day: string; at: string | null;
    places: { tank: number; heal: number; dps: number };
    missing: { tank: number; heal: number; dps: number };
    waiting: number; full: boolean; creator: string;
    mine: { role: string; characterName: string; waiting: boolean; creator: boolean } | null;
    /** « + Heal avec Brindille » : mon perso qui a le niveau, pour chaque rôle qui manque. */
    suggest: { role: "Tank" | "Heal" | "DPS"; characterId: string; characterName: string }[];
  };
export interface HomeRace {
  startsAt: string; started: boolean; day: number | null; linked: boolean;
  podium: RacePodiumPlace[];
  /** Course finie (podium figé au troisième 60) : date du dernier 60 du podium ; l'Accueil la montre encore 3 jours. */
  endedAt: string | null;
  me: { rank: number; tie: boolean; name: string; cls: ClassName | null; level: number; xpPct: number | null; weekGain: number } | null;
}
/**
 * « Trouver quoi faire » : pour mon perso dans la guilde (mon main, sinon mon perso le plus haut), les donjons à son niveau
 * (ceux de Forever d'abord, 3 au plus) et les persos de la guilde à 3 niveaux près (6 au plus, en ligne d'abord).
 */
export interface HomeFind {
  char: { id: string; name: string; cls: ClassName | null; level: number };
  dungeons: {
    key: string; name: string; min: number; max: number; forever: boolean;
    /** Persos de la guilde (les miens exceptés) qui ont le niveau du donjon. */
    guildCount: number;
    /** Sortie de ce donjon d'aujourd'hui ou de demain, s'il y en a une. */
    planned: { id: string; at: string | null } | null;
  }[];
  mates: { name: string; cls: ClassName | null; level: number; online: boolean; lastOnlineAt: string | null }[];
}
export interface GuildHomeResponse {
  today: string; tomorrow: string;
  agenda: HomeAgendaItem[];
  /** Sorties du jour et de demain : toutes, et celles qui ne sont pour aucun de mes persos (non listées). */
  outings: { total: number; hidden: number };
  race: HomeRace;
  guild: {
    linked: boolean; name: string | null; rosterAt: string | null;
    /**
     * Officiers : liste de guilde pas à jour (dernière liste de plus de 2 jours, alors que des membres synchronisent ;
     * lib/guild-health.ts), avec la dernière synchro et le dernier relevé écarté (autre guilde du jeu). Null sinon.
     */
    stale: { since: string; by: string; lastSyncAt: string; lastSyncName: string; ignored: { at: string; by: string; guild: string } | null } | null;
  };
  questions: GuildQuestion[];
  /** Null : aucun perso à moi dans la guilde, pas de carte. */
  find: HomeFind | null;
  /** « À traiter » : demandes de retrait à la banque encore en attente. Null : je ne les traite pas (ni officier, ni banquier). */
  bankRequests: number | null;
}

/** Lien de la guilde (Administration) : guilde liée, guildes proposées (officiers), réglage des annonces. */
export interface GuildLinkProposal { key: string; name: string; realm: string; faction: string; by: string; at: string; members: number }
export interface GuildLinkResponse { link: GuildLinkInfo | null; proposals: GuildLinkProposal[]; announce: LevelAnnounce; canManage: boolean }
