import { classesOf, classLabel, compOfGroup, formatLabel, groupInComp, SIGNUP_LABEL, specLabel, type Game, type LootMode, type RaidFormat, type SignupStatus } from "@forever/game-data";
import { ButtonStyle, ComponentType, type APIActionRowComponent, type APIComponentInMessageActionRow, type APIEmbed, type APIEmbedField } from "discord.js";
import type { RaidView, Recipient, RosterMember, ViewSignup } from "./api";
import { noEmoji, type EmojiLookup } from "./emojis";
import { langOf, N, tr, trn, type Lang } from "./i18n";
import { encodeId } from "./ids";

/** Rendu de l'annonce d'un raid dans Discord (fonctions pures : testées sans Discord). */

export type Row = APIActionRowComponent<APIComponentInMessageActionRow>;
export interface MessagePayload { content?: string; embeds: APIEmbed[]; components: Row[]; allowedMentions: { parse: [] } }

const GOLD = 0xc8a04b;
const ROLES = [
  { role: "Tank", icon: "🛡️" },
  { role: "Heal", icon: "✚" },
  { role: "DPS", icon: "⚔️" },
] as const;
const COMING: SignupStatus[] = ["present", "late"];
const OTHERS: SignupStatus[] = ["tentative", "alt", "bench"];
/** Mode de butin dans l'en-tête de l'annonce. */
const LOOT_LABEL: Record<LootMode, string> = { journal: N("Journal"), council: N("Loot council"), softres: N("Soft reserve") };
/** Pied de l'annonce : réponses autres que « je viens », en petit. */
const OTHER_ICON: Partial<Record<SignupStatus, string>> = { tentative: "🤔", alt: "🔁", bench: "🪑", absent: "❌" };
const STYLE: Record<SignupStatus, ButtonStyle> = {
  present: ButtonStyle.Success, late: ButtonStyle.Primary, tentative: ButtonStyle.Secondary,
  alt: ButtonStyle.Secondary, bench: ButtonStyle.Secondary, absent: ButtonStyle.Danger,
};

/** Neutralise la mise en forme Discord dans un pseudo (et les mentions). */
export function escapeMd(s: string) {
  return s.replace(/([\\*_~`|>#[\]()-])/g, "\\$1").replace(/@/g, "@\u200b");
}

/**
 * Annonce aérée (choix de Flo, 11/12/2026, maquette A) : un cadratin entre les infos d'une ligne du bandeau, et une ligne
 * vide (espace sans chasse : Discord retire les retours à la ligne en fin de champ) sous chaque colonne.
 */
const GAP = "\u2003";
const AIR = "\n\u200b";
const column = (lines: string[], lang: Lang) => fitLines(lines, 1024 - AIR.length, "\n", lang) + AIR;

/** Liste de lignes tronquée à `max` caractères, avec « … et N autres ». */
export function fitLines(lines: string[], max = 1024, sep = "\n", lang: Lang = "fr") {
  const out: string[] = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const rest = lines.length - i;
    const more = trn(lang, rest, "… et {n} autre", "… et {n} autres");
    const tail = `${sep}${more}`;
    const add = (out.length ? sep.length : 0) + line.length;
    // Garde toujours la place de la mention « … et N autres » si ce n'est pas la dernière ligne
    if (len + add + (i < lines.length - 1 ? tail.length : 0) > max) { out.push(more); break; }
    out.push(line); len += add;
  }
  return out.join(sep) || "—";
}

const who = (s: ViewSignup) => escapeMd(s.characterName ?? s.displayName);

/** Jeu du groupe (Forever). */
const gameOf = (v: RaidView): Game => v.group.game ?? "forever";
let nameLang: Lang = "fr";
const specName = (g: Game, cls: string, spec: string) => specLabel(g, cls, spec, nameLang);
const clsName = (g: Game, cls: string) => classLabel(g, cls, nameLang);
/** Statut d'inscription (libellés de game-data, en français) dans la langue voulue. */
export const statusLabel = (lang: Lang, st: SignupStatus) => tr(lang, SIGNUP_LABEL[st]);

/**
 * Une ligne d'inscrit : l'icône de la spé (ou de la classe) puis le nom en gras. La spé n'est écrite qu'à défaut
 * d'icône : chaque ligne tient sur une colonne de Discord (un tiers de la largeur), même « Maîtrise des bêtes ».
 * Les inscrits sans compte sur le site ne sont plus marqués (seul leur nombre figure dans le pied de page).
 */
function line(s: ViewSignup, emoji: EmojiLookup, g: Game) {
  const icon = s.cls ? emoji(s.cls, s.spec) : "";
  const bits = [`${icon ? `${icon} ` : ""}**${who(s)}**`];
  if (!icon && s.spec) bits.push(specName(g, s.cls, s.spec));
  else if (!icon && s.cls) bits.push(clsName(g, s.cls));
  let out = bits.join(" · ");
  if (s.status === "late") out += " ⏰";
  return out;
}

/** Nom des classes au pluriel, en tête de colonne de l'annonce. */
const CLASS_PLURAL: Record<string, string> = {
  Warrior: N("Guerriers"), Paladin: N("Paladins"), Hunter: N("Chasseurs"), Rogue: N("Voleurs"), Priest: N("Prêtres"),
  Shaman: N("Chamans"), Mage: N("Mages"), Warlock: N("Démonistes"), Druid: N("Druides"),
};

/**
 * Inscrits qui viennent, une colonne par classe (3 par rangée, ordre fixe des classes ; piste B « façon Raid-Helper »,
 * 11/12/2026) : « icône Guerriers (3) », puis une ligne par joueur avec son numéro d'arrivée (`rank`, tous statuts
 * confondus), l'icône de sa spé (sinon le nom de la spé après le nom) et ⏰ s'il est en retard.
 */
function classFields(v: RaidView, emoji: EmojiLookup, g: Game, lang: Lang): APIEmbedField[] {
  const rank = new Map(v.signups.map((s, i) => [s, i + 1]));
  const coming = v.signups.filter(s => COMING.includes(s.status));
  const lineOf = (s: ViewSignup) => {
    const icon = s.cls ? emoji(s.cls, s.spec) : "";
    let out = `\`${rank.get(s)}\` ${icon ? `${icon} ` : ""}**${who(s)}**`;
    if (!icon && s.spec) out += ` · ${specName(g, s.cls, s.spec)}`;
    if (s.status === "late") out += " ⏰";
    return out;
  };
  const fields: APIEmbedField[] = [];
  for (const cls of [...classesOf(g), ""]) {
    const list = coming.filter(s => (cls ? s.cls === cls : !classesOf(g).includes(s.cls)));
    if (!list.length) continue;
    const icon = cls ? emoji(cls) : "";
    const title = cls ? tr(lang, CLASS_PLURAL[cls] ?? cls) : tr(lang, "Sans classe");
    fields.push({ name: `${icon ? `${icon} ` : ""}${title} (${list.length})`, value: column(list.map(lineOf), lang), inline: true });
  }
  return fields;
}

/**
 * « ❌ Absents (5) » sous les colonnes (choix de Flo, 28/12/2026) : les noms au survol de la souris (titre du lien, que Discord
 * ne montre que sur ordinateur) ; un clic ouvre les inscriptions du raid sur le site. Le pied n'accepte ni lien ni survol.
 */
function absentField(v: RaidView, lang: Lang): APIEmbedField[] {
  const list = v.signups.filter(s => s.status === "absent");
  if (!list.length) return [];
  // Le titre s'arrête au premier guillemet, et les crochets ou barres obliques inverses pourraient casser le lien
  const names = list.map(s => (s.characterName ?? s.displayName).replace(/[\\\r\n]+/g, " ").replace(/"/g, "'").trim());
  const link = (title: string) => `[${tr(lang, "Absents")} (${list.length})](${v.raid.url}/inscriptions "${title}")`;
  let shown = names.length;
  const title = () => names.slice(0, shown).join(", ") + (shown < names.length ? ` ${trn(lang, names.length - shown, "… et {n} autre", "… et {n} autres")}` : "");
  while (shown > 1 && link(title()).length > 1000) shown--;
  return [{ name: "\u200b", value: `${OTHER_ICON.absent} ${link(title())}`, inline: false }];
}

/** Pied en petit : 🤔 Peut-être (n) noms · 🔁 Reroll (n) noms · 🪑 Banc (n) noms. */
function otherAnswers(v: RaidView, lang: Lang): string {
  const name = (s: ViewSignup) => s.characterName ?? s.displayName;
  return OTHERS.flatMap(st => {
    const list = v.signups.filter(s => s.status === st);
    if (!list.length) return [];
    return [`${OTHER_ICON[st]} ${statusLabel(lang, st)} (${list.length}) ${list.map(name).join(", ")}`];
  }).join(" · ").slice(0, 2048);
}

const unix = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

function rosterLine(m: RosterMember, emoji: EmojiLookup, g: Game) {
  const icon = emoji(m.cls, m.spec);
  return `${icon ? `${icon} ` : ""}**${escapeMd(m.name)}**${!icon && m.spec ? ` · ${specName(g, m.cls, m.spec)}` : ""}`;
}

const formatOf = (v: RaidView): RaidFormat => ({ size: v.raid.size ?? 40, comps: v.raid.comps ?? 1 });

/** Compo validée : un champ par groupe (3 par ligne), puis les inscrits non retenus ; raid « 2 × 10 » : une compo après l'autre. */
function rosterFields(v: RaidView, coming: ViewSignup[], emoji: EmojiLookup, lang: Lang): APIEmbedField[] {
  const g0 = gameOf(v), f = formatOf(v);
  const fields: APIEmbedField[] = [];
  for (let comp = 1; comp <= f.comps; comp++) {
    const groups = v.roster!.groups.filter(g => compOfGroup(g.group, f) === comp);
    const all = groups.flatMap(g => g.members);
    if (f.comps > 1 && !all.length) continue;
    const count = (r: string) => all.filter(m => m.role === r).length;
    fields.push({
      name: f.comps > 1 ? tr(lang, "✅ Compo {comp} — {n}/{size}", { comp, n: all.length, size: f.size }) : tr(lang, "✅ Compo validée — {n}/{size}", { n: all.length, size: f.size }),
      value: ROLES.map(({ role, icon }) => {
        const e = emoji.role?.(role);
        return e ? `${e} ${count(role)}` : `${icon} ${count(role)} ${role}`;
      }).join(" · "),
      inline: false,
    });
    for (const g of groups) fields.push({ name: tr(lang, "Groupe {n}", { n: groupInComp(g.group, f) }), value: column(g.members.map(m => rosterLine(m, emoji, g0)), lang), inline: true });
  }
  const out = coming.filter(s => !s.group);
  if (out.length) fields.push({ name: tr(lang, "Inscrits non placés — {n}", { n: out.length }), value: fitLines(out.map(s => line(s, emoji, g0)), 1024, "\n", lang), inline: false });
  return fields;
}

/**
 * Annonce du raid (piste B « façon Raid-Helper », choisie par Flo le 11/12/2026) : en-tête (nom du raid, guilde · mode de
 * butin), bandeau (organisateur, date, heure, compte à rebours ; inscrits qui viennent / taille, nombre par rôle), une
 * colonne par classe, les absents (noms au survol), et les autres réponses en petit dans le pied. Compo validée : ses groupes à la place des classes.
 */
export function renderEmbed(v: RaidView, emoji: EmojiLookup = noEmoji): APIEmbed {
  const g = gameOf(v);
  const lang = langOf(v.group);
  nameLang = lang;
  const coming = v.signups.filter(s => COMING.includes(s.status));
  const count = (r: string) => coming.filter(s => s.role === r).length;
  const fields = [...(v.roster ? rosterFields(v, coming, emoji, lang) : classFields(v, emoji, g, lang)), ...absentField(v, lang)];

  const head: string[] = [[v.group.name, v.raid.lootMode ? tr(lang, LOOT_LABEL[v.raid.lootMode]) : null].filter(Boolean).join(" · ")];
  const t = v.raid.scheduledAt ? unix(v.raid.scheduledAt) : null;
  const when = [v.raid.leader ? `👑 **${escapeMd(v.raid.leader)}**` : null, ...(t ? [`📅 **<t:${t}:D>**`, `🕘 **<t:${t}:t>**`, `⏳ <t:${t}:R>`] : [])].filter(Boolean).join(GAP);
  if (when) head.push(when);
  head.push([`👥 **${coming.length} / ${formatLabel(formatOf(v))}**`, ...ROLES.map(({ role, icon }) => `${emoji.role?.(role) || icon} **${count(role)}**`)].join(GAP));
  // Une ligne vide entre la guilde, le bandeau et le compte par rôle
  const desc = [head.join("\n\n")];
  if (v.raid.description) desc.push(v.raid.description.slice(0, 1500));
  const footer = otherAnswers(v, lang);

  return {
    title: v.raid.name.slice(0, 256),
    url: v.raid.url,
    description: desc.join("\n\n"),
    color: GOLD,
    fields,
    ...(footer ? { footer: { text: footer } } : {}),
  };
}

/** Une rangée : Je viens, Peut-être, Absent, Autre… (le reste, visible du seul cliqueur), Voir le raid. */
export function renderButtons(v: RaidView): Row[] {
  const lang = langOf(v.group);
  const st = (status: SignupStatus, label: string, style: ButtonStyle) => ({ type: ComponentType.Button as const, style, label, custom_id: encodeId({ a: "st", raidId: v.raid.id, status }) });
  return [{
    type: ComponentType.ActionRow,
    components: [
      st("present", tr(lang, "✅ Je viens"), ButtonStyle.Success),
      st("tentative", `🤔 ${statusLabel(lang, "tentative")}`, ButtonStyle.Secondary),
      st("absent", statusLabel(lang, "absent"), ButtonStyle.Danger),
      { type: ComponentType.Button, style: ButtonStyle.Secondary, label: tr(lang, "Autre…"), custom_id: encodeId({ a: "more", raidId: v.raid.id }) },
      { type: ComponentType.Button, style: ButtonStyle.Link, label: tr(lang, "Voir le raid"), url: v.raid.url },
    ],
  }] as Row[];
}

/** Réponse à « Autre… », visible du seul cliqueur : En retard, Reroll, Banc, Me désinscrire. */
export function renderMore(v: RaidView): MessagePayload {
  const lang = langOf(v.group);
  const st = (status: SignupStatus, icon: string) => ({ type: ComponentType.Button as const, style: STYLE[status], label: `${icon} ${statusLabel(lang, status)}`, custom_id: encodeId({ a: "st", raidId: v.raid.id, status }) });
  return {
    content: tr(lang, "Autre réponse pour **{name}** :", { name: escapeMd(v.raid.name) }),
    embeds: [],
    components: [{
      type: ComponentType.ActionRow,
      components: [st("late", "⏰"), st("alt", "🔁"), st("bench", "🪑"),
        { type: ComponentType.Button, style: ButtonStyle.Secondary, label: tr(lang, "Me désinscrire"), custom_id: encodeId({ a: "off", raidId: v.raid.id }) }],
    }] as Row[],
    allowedMentions: { parse: [] },
  };
}

export function renderAnnouncement(v: RaidView, emoji: EmojiLookup = noEmoji): MessagePayload {
  return { embeds: [renderEmbed(v, emoji)], components: renderButtons(v), allowedMentions: { parse: [] } };
}

/** Rappel envoyé en message privé la veille du raid, avec les mêmes boutons que l'annonce. */
export function renderReminder(v: RaidView, r: Recipient, emoji: EmojiLookup = noEmoji): MessagePayload {
  const lang = langOf(v.group);
  nameLang = lang;
  const t = v.raid.scheduledAt ? unix(v.raid.scheduledAt) : null;
  const icon = r.cls ? emoji(r.cls, r.spec) : "";
  const status = `**${statusLabel(lang, r.status)}**`;
  const char = r.name ? `${icon ? `${icon} ` : ""}**${escapeMd(r.name)}**` : "";
  const spec = r.spec ? specName(gameOf(v), r.cls, r.spec) : "";
  const lines = [
    t ? `📅 <t:${t}:F> · <t:${t}:R>` : null,
    char ? (spec ? tr(lang, "Tu es inscrit : {status} avec {char} ({spec}).", { status, char, spec }) : tr(lang, "Tu es inscrit : {status} avec {char}.", { status, char }))
      : tr(lang, "Tu es inscrit : {status}.", { status }),
    r.group ? (formatOf(v).comps > 1
      ? tr(lang, "Tu es dans la **compo {comp}**, groupe {n}.", { comp: compOfGroup(r.group, formatOf(v)), n: groupInComp(r.group, formatOf(v)) })
      : tr(lang, "Tu es dans le **groupe {n}** de la compo.", { n: r.group })) : v.roster && ["present", "late"].includes(r.status) ? tr(lang, "Tu n'es pas placé dans la compo pour l'instant.") : null,
    tr(lang, "Un changement ? Clique sur un statut ci-dessous."),
  ].filter(Boolean);
  return {
    embeds: [{
      title: tr(lang, "Rappel : {name}", { name: v.raid.name }).slice(0, 256),
      url: v.raid.url,
      description: lines.join("\n"),
      color: GOLD,
      footer: {
        text: r.guest
          ? `${v.group.name} · ${tr(lang, "Inscrit sans compte : « Me désinscrire » arrête les rappels de ce raid.")}`
          : `${v.group.name} · ${tr(lang, "Rappels désactivables dans Compte & sécurité sur le site.")}`,
      },
    }],
    components: renderButtons(v),
    allowedMentions: { parse: [] },
  };
}
