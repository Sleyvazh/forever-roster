import { GEAR_SLOTS, type Role, type SignupStatus } from "./core";
import type { BisSource, GearSlot } from "./bis";
import { placesText, type OutingPlaces } from "./outings";
import { PREP_LIMITS, sheetHasContent, type BossSheet, type ConsumableLine } from "./prep";
import { sealGroupBlock, type GroupBlockSigner } from "./share";
import { DISPEL_LETTER, DISPELS, type Dispel } from "./heals";
import { pvpLine } from "./pvp";
import { MAX_TAVERN_BYTES, tavernLines, type TavernExport } from "./tavern";

/**
 * Export d'un raid pour un addon WoW (format « FRR », version 1) et macros d'invitation.
 * Spécification : docs/addon-format.md. Pensé pour être lu en Lua avec strsplit(";", ligne) :
 * pas de « | » (caractère d'échappement de WoW), une information par ligne, champs sans « ; ».
 */

export const ADDON_FORMAT_VERSION = 1;

export interface ExportMember {
  /** Nom du perso (ou pseudo Discord pour une inscription sans compte). */
  name: string;
  cls: string;
  spec: string | null;
  role: Role | null;
  /** Place dans la compo (0 = pas placé). */
  group: number;
  pos: number;
  status: SignupStatus | null;
  /** « site » (perso du site) ou « discord » (inscription libre, nom non garanti en jeu). */
  source: "site" | "discord";
}

const clean = (s: string) => s.replace(/[;\r\n|]/g, " ").trim();

/**
 * Nom du perso tel que le jeu le connaît : Forever permet un nom de famille (« Greta Coulé »),
 * mais le jeu (invitations, export de l'addon) n'utilise que le prénom.
 */
export const gameName = (name: string) => clean(name).split(/\s+/)[0] ?? "";

/** L'export du jeu (prénom seul) correspond-il à cette fiche (prénom + nom de famille éventuel) ? */
export const sameCharacter = (exportName: string, ficheName: string) =>
  gameName(exportName).normalize("NFC").toLocaleLowerCase("fr") === gameName(ficheName).normalize("NFC").toLocaleLowerCase("fr");

export function addonExport(raid: { id: string; name: string; scheduledAt: string | null }, members: ExportMember[]): string {
  const unix = raid.scheduledAt ? Math.floor(new Date(raid.scheduledAt).getTime() / 1000) : 0;
  const sorted = [...members].sort((a, b) => (a.group || 99) - (b.group || 99) || a.pos - b.pos || a.name.localeCompare(b.name));
  const lines = [
    `FRR;${ADDON_FORMAT_VERSION};${raid.id};${unix};${clean(raid.name)}`,
    ...sorted.map(m => ["M", m.source === "site" ? gameName(m.name) : clean(m.name), m.cls.toUpperCase(), m.role ?? "", clean(m.spec ?? ""), m.group, m.pos, m.status ?? "", m.source].join(";")),
    `END;${sorted.length}`,
  ];
  return lines.join("\n");
}

/** Macros « /inv Nom » découpées pour tenir dans la limite de 255 caractères d'une macro. */
export function inviteMacros(names: string[], max = 255): string[] {
  const macros: string[] = [];
  let cur = "";
  for (const n of [...new Set(names.map(gameName).filter(Boolean))]) {
    const line = `/inv ${n}`;
    if (cur && cur.length + 1 + line.length > max) { macros.push(cur); cur = ""; }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) macros.push(cur);
  return macros;
}

/* ---------- Données du groupe pour l'addon (format « FRG », version 1) ---------- */

/**
 * Un inscrit d'un raid (ligne Y) : prénom en jeu (`gameName` du perso), statut, heure Unix du dernier changement de statut.
 * `dup` : le prénom est porté par des persos de deux joueurs différents du groupe (écrit « Prénom? » : l'addon ne le prend
 * jamais pour le sien).
 */
export interface GroupExportSignup { name: string; status: SignupStatus; at: number; dup?: boolean }

export interface GroupExportRaid {
  id: string; name: string;
  /** Date du raid (secondes Unix, 0 si non fixée). */
  at: number;
  /** Mon inscription actuelle, et le perso choisi (prénom en jeu). */
  status: SignupStatus | null; character: string | null;
  /** Lot C2 : mode de butin du raid, et réservations (soft reserve) avec leur bonus SR+. */
  lootMode?: string;
  reserves?: { itemId: number; by: { name: string; bonus: number }[] }[];
  /** Lot G : consommables demandés, fiches de boss (noms des persos en jeu) et conseil du butin choisi pour ce raid. */
  consumables?: ConsumableLine[];
  bosses?: (Omit<BossSheet, "rows"> & { rows: { label: string; names: string[]; text: string; ordered?: boolean }[] })[];
  /** Notes de strat (addon 1.9.0) : envoyer aussi les fiches vides (boss de l'instance, à remplir en jeu) ; raids de la soirée. */
  keepEmptySheets?: boolean;
  council?: string[] | null;
  /** Inscrits qui viennent, avec leur rôle (et type de DPS) : pour savoir quels consommables chacun doit avoir. */
  roster?: { name: string; role: Role | null; dps: string | null }[];
  /**
   * Liste des inscrits du site (ligne Y, signée : rien de personnel). Un tableau, même vide, écrit la ligne (« liste connue ») ;
   * absent, pas de ligne Y (comportement d'avant : « inscription inconnue »).
   */
  signups?: GroupExportSignup[];
  /** Plan des soins (lignes G et A, addon 1.8.0) : seulement pour les raids de la fenêtre d'export (API). */
  heals?: GroupExportHeals;
}
export interface GroupExportPattern {
  /** Objet « Patron / Plans / Recette » tel qu'il apparaît dans les sacs. */
  itemId: number; recipe: string;
  /** Persos du groupe qui le recherchent / qui connaissent déjà la recette. */
  wanted: string[]; known: string[];
}

const list = (names: string[]) => [...new Set(names.map(gameName).filter(Boolean))].sort((a, b) => a.localeCompare(b)).join(",");

/** Objet BiS d'un ou plusieurs persos du groupe, qu'ils n'ont pas encore. */
export interface GroupExportBis { itemId: number; characters: string[] }

/**
 * BiS en jeu (addon 1.7.8) : liste BiS d'un perso joué dans le groupe (ligne W), avec l'objectif de chaque emplacement,
 * l'objet porté d'après le site et « BiS obtenu ». `main` : le main de son joueur dans ce groupe (passe en premier).
 */
export interface GroupExportBisList {
  name: string; main: boolean; spec: string;
  slots: { slot: GearSlot; bisId: number; curId: number | null; got: boolean }[];
}
/** Provenance d'un objet visé (ligne V) ; `mapId` : identifiant de carte de l'instance, quand on le connaît. */
export interface GroupExportSource {
  itemId: number; kind: BisSource["kind"]; where?: string; npc?: string; profession?: string; mapId?: number | null;
}
/**
 * `consumableSharers` (addon 1.7.9) : prénoms des persos dont le joueur accepte le suivi des consommables dans la guilde
 * (ligne U) ; absent quand le suivi y est coupé (pas de ligne U).
 */
export interface GroupExportExtras { bisLists?: GroupExportBisList[]; sources?: GroupExportSource[]; consumableSharers?: string[];
  /** Taverne (addon 1.10.0) : soldes (TB) et accusé des duels (TC) ; absent quand la Taverne est éteinte (ni TB ni TC). */
  tavern?: TavernExport;
  /** Suivi JcJ (addon 1.14.0, ligne PV) : persos dont le joueur l'a activé ; absent quand il est fermé dans la guilde. */
  pvp?: { name: string; since: number }[];
}

/** Place que prennent W et V dans le bloc (octets) ; au-delà, les mains d'abord, puis les alts, et on s'arrête. */
export const MAX_BIS_BYTES = 24_000;

const bisListLine = (l: GroupExportBisList) => ["W", gameName(l.name), l.main ? "m" : "a", clean(l.spec),
  l.slots.map(s => `${GEAR_SLOTS.indexOf(s.slot)}:${s.bisId}:${s.curId ?? 0}:${s.got ? 1 : 0}`).join(",")].join(";");
const sourceLine = (s: GroupExportSource) => ["V", s.itemId, s.kind, s.mapId ?? 0, clean(s.where ?? ""), clean(s.npc ?? ""), clean(s.profession ?? "")].join(";");

/**
 * Lignes W puis V dans `budget` octets : les mains d'abord (par nom), puis les alts ; un perso dont la ligne (et les
 * provenances de ses objets pas encore écrites) ne tient plus arrête la liste. V ne garde que les objets des W écrits.
 */
export function bisLines(lists: GroupExportBisList[], sources: GroupExportSource[], budget = MAX_BIS_BYTES): string[] {
  const byItem = new Map(sources.map(s => [s.itemId, s]));
  const sorted = lists.filter(l => l.slots.length && gameName(l.name))
    .sort((a, b) => Number(b.main) - Number(a.main) || gameName(a.name).localeCompare(gameName(b.name)));
  const w: string[] = [], v: string[] = [], seen = new Set<number>();
  let used = 0;
  for (const l of sorted) {
    const line = bisListLine(l);
    const fresh = [...new Set(l.slots.map(s => s.bisId))].filter(id => !seen.has(id) && byItem.has(id));
    const add = fresh.map(id => sourceLine(byItem.get(id)!));
    const cost = [line, ...add].reduce((n, x) => n + x.length + 1, 0);
    if (used + cost > budget) break;
    used += cost;
    w.push(line);
    for (const id of fresh) seen.add(id);
    v.push(...add);
  }
  return [...w, ...v];
}

/**
 * Plan des soins (addon 1.8.0) d'un raid pour l'addon : plan de base (n = 0, boss vide) et plans propres (n ≥ 1), avec
 * les prénoms en jeu (persos du groupe, ou nom d'inscription d'un invité Discord).
 */
export interface GroupExportHeals {
  plans: {
    n: number; boss: string; encounterId: number | null; npcIds: number[]; version: number;
    lines: { name: string; tanks: string[]; groups: number[]; dispels: Dispel[]; dispelOnly: boolean; note: string }[];
  }[];
}
/** Place des lignes G et A dans le bloc (octets UTF-8) : le texte partagé reste sous la limite de l'addon. */
export const MAX_HEAL_BYTES = 12_000;

const healPlanLines = (raidId: string, p: GroupExportHeals["plans"][number]) => [
  ["G", raidId, p.n, clean(p.boss), p.encounterId ?? "", p.npcIds.join(","), p.version].join(";"),
  ...p.lines.map(l => ["A", raidId, p.n, gameName(l.name),
    [...new Set(l.tanks.map(gameName).filter(Boolean))].join(","), l.groups.join(","),
    DISPELS.filter(d => l.dispels.includes(d)).map(d => DISPEL_LETTER[d]).join(""), l.dispelOnly ? "d" : "", clean(l.note)].join(";")),
];

/**
 * Lignes G puis A des plans des soins, hors du compte de END : les raids les plus proches d'abord, plan de base puis
 * plans propres ; le premier plan qui ne tient plus dans `budget` arrête tout (les raids plus lointains n'ont pas de plan).
 */
export function healLines(raids: { id: string; at: number; heals?: GroupExportHeals }[], budget = MAX_HEAL_BYTES): string[] {
  const out: string[] = [];
  let used = 0;
  for (const r of raids.filter(x => x.heals?.plans.length).sort((a, b) => a.at - b.at)) {
    for (const p of [...r.heals!.plans].sort((a, b) => a.n - b.n)) {
      const lines = healPlanLines(r.id, p);
      const cost = lines.reduce((n, l) => n + new TextEncoder().encode(l).length + 1, 0);
      if (used + cost > budget) return out;
      used += cost;
      out.push(...lines);
    }
  }
  return out;
}

/**
 * Lot I : objets reçus sur la période du groupe, pour la colonne du conseil du butin. Une entrée par joueur
 * (ses persos du groupe, qui partagent le compte) ou par perso, selon le réglage du groupe.
 */
export interface GroupExportCounts { short: string; label: string; entries: { names: string[]; n: number }[] }

/** Partage entre joueurs : persos du groupe (ligne M) et signataire du site (ligne Z). */
export interface GroupExportShare {
  /** Tous les persos rangés dans le groupe sur le site (mains et alts de chaque membre), noms des fiches. */
  members?: string[];
  /** Signataire de l'API (absent : bloc sans ligne Z, jamais partagé par l'addon). */
  sign?: GroupBlockSigner;
}

/**
 * Sortie donjon du jour ou de demain (ligne X, addon 1.6.1) : rien de personnel, l'addon reconnaît ses persos dans les
 * listes. Inscrit du site : son perso (prénom en jeu) ; inscrit Discord sans compte : `guest` (écrit « @pseudo »).
 */
export interface GroupExportOuting {
  id: string;
  /** Heure (secondes Unix) ; 0 : « dès que complet ». */
  at: number;
  /** Clé de FOREVER_DUNGEONS, ou « other ». */
  dungeon: string; title: string;
  min: number | null; max: number | null;
  creator: string;
  places: OutingPlaces;
  /** Inscrits par rôle et liste d'attente, dans l'ordre d'arrivée. */
  tanks: OutingExportMember[]; heals: OutingExportMember[]; dps: OutingExportMember[];
  waiting: (OutingExportMember & { role: Role })[];
  note: string;
}
export interface OutingExportMember { name: string; guest?: boolean }

/** Nom d'un inscrit dans la ligne X : prénom en jeu, ou « @pseudo » Discord (sans « , » ni « : », séparateurs des listes). */
const outingName = (m: OutingExportMember) => (m.guest ? `@${clean(m.name).replace(/[,:\s]+/g, "")}` : gameName(m.name).replace(/[,:]/g, ""));
const outingNames = (list: OutingExportMember[]) => list.map(outingName).filter(n => n && n !== "@").join(",");

/**
 * Ligne Y d'un raid : `Y;<raid>;<prénom>[?]:<statut>:<depuis>,…` (docs/addon-format.md, section FRG). Prénom en jeu sans
 * « , : ? ; | » (séparateurs de la ligne) ; une entrée sans prénom est omise ; `?` marque un prénom porté par deux joueurs.
 */
export function signupsLine(raidId: string, list: GroupExportSignup[]): string {
  const entries = list.map(s => ({ s, name: gameName(s.name).replace(/[,:?;|]/g, "") })).filter(e => e.name)
    .map(({ s, name }) => `${name}${s.dup ? "?" : ""}:${s.status}:${Math.floor(s.at)}`);
  return `Y;${raidId};${entries.join(",")}`;
}

/**
 * Lignes Y d'un bloc : 16 000 octets au plus en tout (UTF-8, sauts de ligne compris). Le texte partagé entre joueurs
 * (canonique, Z, END) doit rester sous la limite de l'addon (60 000 octets, Share.lua) ; le reste du bloc garde sa place.
 */
export const MAX_SIGNUP_BYTES = 16_000;

/**
 * Lignes Y des raids qui ont une liste, dans l'ordre des raids (lignes R) ; on s'arrête au premier raid dont la ligne ferait
 * dépasser MAX_SIGNUP_BYTES : ce raid et les suivants n'ont pas de ligne Y (l'addon fait pour eux comme avant la liste).
 */
function signupsLines(raids: GroupExportRaid[]): string[] {
  const out: string[] = [];
  const encoder = new TextEncoder();
  let size = 0;
  for (const r of raids) {
    if (!Array.isArray(r.signups)) continue;
    const line = signupsLine(r.id, r.signups);
    const bytes = encoder.encode(line).length + 1;
    if (size + bytes > MAX_SIGNUP_BYTES) break;
    out.push(line);
    size += bytes;
  }
  return out;
}

/** Ligne X d'une sortie (docs/addon-format.md, section FRG). */
export function outingLine(o: GroupExportOuting): string {
  return ["X", o.id, o.at, clean(o.dungeon), clean(o.title), o.min ?? "", o.max ?? "", gameName(o.creator), placesText(o.places),
    outingNames(o.tanks), outingNames(o.heals), outingNames(o.dps),
    o.waiting.map(w => ({ role: w.role, n: outingName(w) })).filter(w => w.n && w.n !== "@").map(w => `${w.role}:${w.n}`).join(","),
    clean(o.note).slice(0, 80)].join(";");
}

/**
 * Demande de retrait en cours à la banque de la guilde (ligne Q, addon 1.6.4) : rien de personnel, le même texte pour tous les
 * membres. `who` : le perso main du demandeur dans la guilde (prénom en jeu, `gameName`) ; `by` : le prénom de celui qui l'a
 * préparée (vide tant qu'elle est en attente).
 */
export interface GroupExportBankRequest { id: string; who: string; itemId: number; quantity: number; status: "pending" | "prepared"; by: string }
/** Banque de la guilde pour l'addon : demandes en cours (la plus ancienne d'abord) et banquiers (prénom de leur perso main dans la guilde). */
export interface GroupExportBank { requests: GroupExportBankRequest[]; bankers: string[] }

/** Demandes de retrait écrites au plus dans un bloc (les plus anciennes) : le texte partagé entre joueurs reste sous la limite de l'addon. */
export const MAX_BANK_REQUESTS = 40;

/** Nom d'un perso dans une ligne Q ou H : prénom en jeu, sans « , » (séparateur de la liste H). */
const bankName = (name: string) => gameName(name).replace(/,/g, "");

/**
 * Lignes Q (une par demande ouverte) et H (les banquiers) : `Q;<demande>;<prénom du demandeur>;<objet>;<quantité>;<pending|prepared>;<préparée par>`,
 * `H;<prénom>,<prénom>…` (docs/addon-format.md, section FRG). Une demande sans nom, sans objet, sans quantité ou déjà close n'est pas écrite ;
 * 40 au plus, dans l'ordre reçu ; H est omise sans banquier.
 */
export function bankLines(bank: GroupExportBank): string[] {
  const q = bank.requests
    .filter(r => (r.status === "pending" || r.status === "prepared") && clean(r.id) && bankName(r.who) && r.itemId > 0 && r.quantity > 0)
    .slice(0, MAX_BANK_REQUESTS)
    .map(r => ["Q", clean(r.id), bankName(r.who), Math.floor(r.itemId), Math.floor(r.quantity), r.status, r.status === "prepared" ? bankName(r.by) : ""].join(";"));
  const bankers = list(bank.bankers.map(bankName));
  return [...q, ...(bankers ? [`H;${bankers}`] : [])];
}

/**
 * Export d'un groupe pour l'addon : raids à venir (pour s'inscrire en jeu), patrons recherchés ou connus
 * et objets BiS recherchés (infobulles, sacs, alerte au butin) ; sorties donjon (X) ; demandes de retrait à la banque (Q)
 * et banquiers (H) ; BiS en jeu (W, V) ; suivi des consommables (U) ; partage entre joueurs : liste des inscrits (Y), persos
 * du groupe (M) et signature du site (Z).
 * Spécification : docs/addon-format.md.
 */
/** Taille visée du bloc entier avant la signature : sous la limite de l'addon (60 000 octets, Share.lua), place gardée pour Z. */
export const MAX_SHARED_BYTES = 59_000;

export function groupAddonExport(group: { id: string; name: string }, generatedAt: number, raids: GroupExportRaid[], patterns: GroupExportPattern[], bis: GroupExportBis[] = [], council: string[] = [], counts?: GroupExportCounts, share: GroupExportShare = {}, outings: GroupExportOuting[] = [], bank?: GroupExportBank, extras: GroupExportExtras = {}): string {
  // Un bloc trop gros ne se partage plus du tout : le plan des soins ne prend que la place qui reste sous MAX_SHARED_BYTES
  // une fois les autres lignes écrites, et la Taverne ce qui reste ensuite (la gestion de guilde passe avant les jetons :
  // allumer la Taverne ne retire rien au reste du bloc). TB et TC coûtent un saut de ligne chacun, tavernLines n'en compte
  // qu'un (entre les deux) : 1 octet de moins pour elle.
  const build = (heals: string[], tavern: string[]) => assemble(group, generatedAt, raids, patterns, bis, council, counts, share, outings, bank, extras, heals, tavern);
  const bytes = (l: string[]) => l.reduce((n, x) => n + new TextEncoder().encode(x).length + 1, 0);
  const rest = bytes(build([], []).all);
  const heals = healLines(raids, Math.max(0, Math.min(MAX_HEAL_BYTES, MAX_SHARED_BYTES - rest)));
  const used = bytes(build(heals, []).all);
  const tavern = extras.tavern ? tavernLines(extras.tavern, Math.min(MAX_TAVERN_BYTES, MAX_SHARED_BYTES - used - 1)) : [];
  const { all, counted } = build(heals, tavern);
  return sealGroupBlock("FRG", all, counted, share.sign);
}
/** Lignes du bloc (en-tête compris) et nombre de lignes comptées par END. */
/** Taille au plus des rappels de strat (lignes D) d'un bloc : le raid le plus proche de maintenant d'abord. */
export const MAX_STRAT_BYTES = 10_000;
type ExportSheet = NonNullable<GroupExportRaid["bosses"]>[number];
/** Fiches d'un raid qui partent : lignes vides retirées ; avec du contenu, ou toutes si keepEmptySheets. */
function sheetsOf(r: GroupExportRaid): ExportSheet[] {
  return (r.bosses ?? []).map(boss => ({ ...boss, rows: boss.rows.filter(row => row.label.trim() || row.text.trim() || row.names.length) }))
    .filter(boss => r.keepEmptySheets || sheetHasContent(boss));
}
/** Lignes de rappel d'une fiche, nettoyées et coupées (3 × 100 caractères au plus). */
const stratOf = (boss: ExportSheet) => (boss.strat ?? []).map(x => clean(x).slice(0, PREP_LIMITS.stratText)).filter(Boolean).slice(0, PREP_LIMITS.strat);
/** Persos d'une ligne dans l'ordre : l'ordre donné, sans doublon (les autres lignes restent triées). */
const ordered = (names: string[]) => [...new Set(names.map(gameName).filter(Boolean))].join(",");
/** Rappels gardés sous MAX_STRAT_BYTES : clés « raid;fiche;texte », raids triés du plus proche au plus lointain de maintenant. */
function stratBudget(raids: GroupExportRaid[], now: number, budget = MAX_STRAT_BYTES): Set<string> {
  const out = new Set<string>();
  let used = 0;
  const near = [...raids].sort((a, b) => Math.abs((a.at || now) - now) - Math.abs((b.at || now) - now));
  for (const r of near) {
    sheetsOf(r).forEach((boss, i) => {
      for (const line of stratOf(boss)) {
        const size = new TextEncoder().encode(["D", r.id, i + 1, line].join(";")).length + 1;
        if (used + size > budget) return;
        used += size;
        out.add(`${r.id};${i + 1};${line}`);
      }
    });
  }
  return out;
}
function assemble(group: { id: string; name: string }, generatedAt: number, raids: GroupExportRaid[], patterns: GroupExportPattern[], bis: GroupExportBis[], council: string[], counts: GroupExportCounts | undefined, share: GroupExportShare, outings: GroupExportOuting[], bank: GroupExportBank | undefined, extras: GroupExportExtras, heals: string[], tavern: string[]): { all: string[]; counted: number } {
  const stratAllowed = stratBudget(raids, generatedAt);
  const lines = [
    ...raids.map(r => ["R", r.id, r.at, clean(r.name), r.status ?? "", r.character ? gameName(r.character) : "", r.lootMode ?? ""].join(";")),
    ...patterns.filter(p => p.wanted.length || p.known.length)
      .map(p => ["P", p.itemId, clean(p.recipe), list(p.wanted), list(p.known)].join(";")),
    ...bis.filter(b => b.characters.length).map(b => ["B", b.itemId, list(b.characters)].join(";")),
  ];
  // Lignes du lot C2, après les autres et hors du compte de END : un addon plus ancien les ignore sans erreur
  const extra = [
    ...raids.flatMap(r => (r.reserves ?? []).filter(x => x.by.length)
      .map(x => ["S", r.id, x.itemId, x.by.map(b => `${gameName(b.name)}:${Math.max(0, Math.round(b.bonus))}`).join(",")].join(";"))),
    ...(council.length ? [["O", list(council)].join(";")] : []),
    // Lot G : C consommable demandé, F fiche de boss, T tâche de la fiche, L conseil du butin de ce raid, I inscrit (rôle).
    // Notes de strat (1.9.0) : version au bout de F, « o » au bout de T (ligne dans l'ordre), D rappel de strat (MAX_STRAT_BYTES)
    ...raids.flatMap(r => [
      ...(r.consumables ?? []).map(c => ["C", r.id, c.itemId, c.n, c.for, clean(c.name)].join(";")),
      ...sheetsOf(r).flatMap((boss, i) => [
          ["F", r.id, i + 1, boss.encounterId ?? "", boss.npcIds.join(","), clean(boss.name), ...(boss.version ? [boss.version] : [])].join(";"),
          ...boss.rows.map(row => ["T", r.id, i + 1, clean(row.label), row.ordered ? ordered(row.names) : list(row.names), clean(row.text), ...(row.ordered ? ["o"] : [])].join(";")),
          ...stratOf(boss).filter(line => stratAllowed.has(`${r.id};${i + 1};${line}`)).map(line => ["D", r.id, i + 1, line].join(";")),
        ]),
      ...(r.council?.length ? [["L", r.id, list(r.council)].join(";")] : []),
      ...((r.consumables ?? []).length ? (r.roster ?? []).map(m => ["I", r.id, gameName(m.name), m.role ?? "", m.dps ?? ""].join(";")) : []),
    ]),
    // Plan des soins (addon 1.8.0) : G et A, après les lignes du lot G, hors du compte de END ; MAX_HEAL_BYTES au plus, et la
    // place qui reste sous MAX_SHARED_BYTES
    ...heals,
    // Lot I : N objets reçus sur la période (« Nom+Alt:3,Autre:0 » : les persos d'un même joueur partagent le compte)
    ...(counts?.entries.length ? [["N", clean(counts.short), clean(counts.label),
      counts.entries.map(e => [...new Set(e.names.map(gameName).filter(Boolean))].join("+") + ":" + Math.round(e.n)).filter(x => !x.startsWith(":")).join(",")].join(";")] : []),
    // Sorties donjon : X, une par sortie du jour ou de demain (addon 1.6.1), après les autres lignes non comptées
    ...outings.map(outingLine),
    // Demandes de retrait à la banque (Q) et banquiers (H), addon 1.6.4 : après les X, avant les Y ; signées, les mêmes pour tous
    ...(bank ? bankLines(bank) : []),
    // Liste des inscrits : Y, une par raid dont `signups` est un tableau (même vide), après les X, avant M ; signée, hors de END ;
    // 16 000 octets au plus (signupsLines)
    ...signupsLines(raids),
    // BiS en jeu (addon 1.7.8) : W listes BiS et V provenances (MAX_BIS_BYTES, mains d'abord) ; après les Y, avant M ;
    // signées, hors de END (les lignes J et K des quêtes de guilde ne partent plus depuis l'allègement du 08/12/2026)
    ...bisLines(extras.bisLists ?? [], extras.sources ?? []),
    // Suivi des consommables (addon 1.7.9) : U, les persos des joueurs qui l'acceptent ; seulement quand il est allumé dans la
    // guilde, même vide ; après W et V, avant M ; signée, hors de END. L'addon ne compte et ne nomme en raid que ceux-là
    ...(extras.consumableSharers ? [`U;${list(extras.consumableSharers)}`] : []),
    // Suivi JcJ (addon 1.14.0) : PV, seulement quand il est ouvert dans la guilde (même vide) ; après U ; signée, hors de END
    ...(extras.pvp ? [pvpLine(extras.pvp.map(c => ({ name: gameName(c.name), since: c.since })))] : []),
    // Taverne (addon 1.10.0) : TB soldes et TC accusé, après U, avant M ; signées, hors de END ; MAX_TAVERN_BYTES au plus,
    // et la place qui reste sous MAX_SHARED_BYTES (groupAddonExport) : TB coupé, ou ni TB ni TC
    ...tavern,
    // Partage entre joueurs : M (persos du groupe, prénoms comme la ligne O) toujours, en dernier ; Z ajoutée par sealGroupBlock
    `M;${list(share.members ?? [])}`,
  ];
  return { all: [`FRG;${ADDON_FORMAT_VERSION};${group.id};${generatedAt};${clean(group.name)}`, ...lines, ...extra], counted: lines.length };
}
