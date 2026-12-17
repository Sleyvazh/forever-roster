import {
  ButtonStyle, ComponentType, MessageFlags, SeparatorSpacingSize, TextInputStyle,
  type APIActionRowComponent, type APIButtonComponent, type APIComponentInContainer, type APIContainerComponent, type APIModalInteractionResponseCallbackData,
  type APITextInputComponent,
} from "discord.js";
import type { BetBought, BetMine, BetQuote, BetView, GoldMine, GoldQuote, GoldStaked } from "./api";
import { N, tr, trn, type Lang } from "./i18n";
import { escapeMd } from "./render";

/**
 * Paris de la Taverne sur Discord (17/12/2026, maquette-paris-discord-v2, style A) : rendu pur du message du pari (blocs
 * récents de Discord : cadre à bandeau, carte, horodatages), du ticket d'achat et de « Mes parts ». Le bot n'affiche que
 * ce que le site a calculé. Branchement : bets.ts.
 */

export type BetSide = "yes" | "no";
export type BetAction =
  | { a: "side" | "other" | "change" | "otherSubmit"; betId: string; side: BetSide }
  | { a: "pick"; betId: string; side: BetSide; amount: number }
  | { a: "valid"; betId: string; side: BetSide; amount: number; expect: number }
  | { a: "mine" | "sellAll" | "sellPart" | "sellSubmit"; betId: string };

const CODE = { side: "t", other: "o", change: "c", otherSubmit: "om", pick: "a", valid: "v", mine: "m", sellAll: "s", sellPart: "p", sellSubmit: "pm" } as const;
const FROM = Object.fromEntries(Object.entries(CODE).map(([k, v]) => [v, k])) as Record<string, BetAction["a"]>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INT = /^\d{1,9}$/;

export function encodeBetId(x: BetAction): string {
  const s = "side" in x ? `|${x.side === "yes" ? "y" : "n"}` : "";
  const n = x.a === "pick" ? `|${x.amount}` : x.a === "valid" ? `|${x.amount}|${x.expect}` : "";
  return `bt|${CODE[x.a]}|${x.betId}${s}${n}`;
}

export function decodeBetId(id: string): BetAction | null {
  const [p, c, betId, side, n1, n2, ...rest] = id.split("|");
  const a = c ? FROM[c] : undefined;
  if (p !== "bt" || !a || !betId || !UUID.test(betId) || rest.length) return null;
  if (a === "mine" || a === "sellAll" || a === "sellPart" || a === "sellSubmit") return side === undefined ? { a, betId } : null;
  if (side !== "y" && side !== "n") return null;
  const s: BetSide = side === "y" ? "yes" : "no";
  if (a === "pick") return n1 && INT.test(n1) && n2 === undefined ? { a, betId, side: s, amount: Number(n1) } : null;
  if (a === "valid") return n1 && n2 && INT.test(n1) && INT.test(n2) ? { a, betId, side: s, amount: Number(n1), expect: Number(n2) } : null;
  return n1 === undefined ? { a, betId, side: s } : null;
}

export const isBetId = (customId: string) => customId.startsWith("bt|");

/**
 * Un ticket ne se valide qu'une fois : un double clic sur « Valider le pari » arrive avant que le ticket soit remplacé
 * par « Pari pris ». Mémoire seulement, les tickets les plus anciens oubliés au-delà de 500.
 */
export function ticketGuard(max = 500) {
  const used = new Set<string>();
  return {
    take(messageId: string) {
      if (used.has(messageId)) return false;
      used.add(messageId);
      if (used.size > max) used.delete(used.values().next().value!);
      return true;
    },
  };
}

/* ---------- Textes ---------- */

const ACCENT = { open: 0xe6bf57, closed: 0xf0b232, resolved: 0x3fb950, cancelled: 0x80848e, ticket: 0x5865f2 } as const;
const fmt = (lang: Lang, n: number, digits = 0) =>
  new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
const price = (lang: Lang, p: number) => fmt(lang, p, 2);
const sideName = (lang: Lang, s: BetSide) => (s === "yes" ? tr(lang, "OUI") : tr(lang, "NON"));
const jetons = (lang: Lang, n: number) => trn(lang, n, N("{n} jeton"), N("{n} jetons"), { n: fmt(lang, n) });
const ts = (iso: string, style: "R" | "f" | "F") => `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;
const signed = (lang: Lang, n: number) => (n >= 0 ? `+${fmt(lang, n)}` : `−${fmt(lang, -n)}`);

const text = (content: string): APIComponentInContainer => ({ type: ComponentType.TextDisplay, content });
const sep = (): APIComponentInContainer => ({ type: ComponentType.Separator, divider: true, spacing: SeparatorSpacingSize.Small });
const row = (components: APIButtonComponent[]): APIActionRowComponent<APIButtonComponent> => ({ type: ComponentType.ActionRow, components });
const btn = (custom_id: string, label: string, style: ButtonStyle, disabled = false): APIButtonComponent =>
  ({ type: ComponentType.Button, custom_id, label: label.slice(0, 80), style, ...(disabled ? { disabled } : {}) } as APIButtonComponent);
const link = (url: string, label: string): APIButtonComponent => ({ type: ComponentType.Button, style: ButtonStyle.Link, url, label });

export interface BetPayload { flags: number; components: APIContainerComponent[]; allowedMentions: { parse: [] } }

/**
 * Message du pari : bandeau selon l'état (doré ouvert, orange fermé, vert tranché, gris annulé), question, raid lié,
 * carte (pièce jointe `card`, sinon rien), fin des achats en horodatage Discord (fuseau et langue de chacun), boutons.
 */
export function renderBet(v: BetView, card: string | null): BetPayload {
  if (v.currency === "gold") return renderGoldBet(v, card);
  const L = v.group.lang;
  const parts: APIComponentInContainer[] = [];
  parts.push(text(`-# 🎲 ${tr(L, "TAVERNE · PARI DE {guild}", { guild: escapeMd(v.group.name.toUpperCase()) })}\n### ${escapeMd(v.question)}`
    + (v.raid ? `\n-# ${tr(L, "Raid {name}", { name: escapeMd(v.raid.name) })}${v.raid.at ? ` · ${ts(v.raid.at, "F")}` : ""}` : "")));
  if (card) parts.push({ type: ComponentType.MediaGallery, items: [{ media: { url: `attachment://${card}` } }] });
  const pc = (n: number) => (L === "fr" ? `${n} %` : `${n}%`);
  const odds = tr(L, "OUI {yes} · NON {no}", { yes: pc(Math.round(v.price * 100)), no: pc(100 - Math.round(v.price * 100)) });
  const pot = `${tr(L, "Pot {pot}", { pot: `**${jetons(L, v.pot)}**` })} · ${trn(L, v.bettors, N("{n} parieur"), N("{n} parieurs"), { n: v.bettors })}`;
  if (v.status === "open") {
    parts.push(text(`⏳ ${tr(L, "Fin des achats {rel} · {at}", { rel: ts(v.closesAt, "R"), at: ts(v.closesAt, "f") })}${card ? "" : `\n${odds} · ${pot}`}`));
  } else if (v.status === "closed") {
    parts.push(text(`⏸ **${tr(L, "Achats fermés")}** · ${tr(L, "en attente du résultat")}\n${odds} · ${pot}`));
  } else if (v.status === "resolved") {
    const won = v.outcome === "no" ? tr(L, "NON gagne") : tr(L, "OUI gagne");
    const lines = [`✅ **${won}**${v.resolvedBy ? ` · ${tr(L, "tranché par {who}", { who: escapeMd(v.resolvedBy) })}` : ""}`];
    if (v.winners && v.winners.count > 0) {
      lines.push(`${trn(L, v.winners.count, N("{n} gagnant reçoit {paid}"), N("{n} gagnants se partagent {paid}"), { n: v.winners.count, paid: `**${jetons(L, v.winners.paid)}**` })} · ${trn(L, v.bettors, N("{n} parieur"), N("{n} parieurs"), { n: v.bettors })}`);
    } else lines.push(pot);
    if (v.best) lines.push(`🏆 ${tr(L, "Meilleur gain : {who} {gain}", { who: `**${escapeMd(v.best.name)}**`, gain: signed(L, v.best.gain) })}`);
    parts.push(text(lines.join("\n")));
  } else {
    parts.push(text(`↩️ **${tr(L, "Annulé")}** · ${tr(L, "tout le monde est remboursé")}`));
  }
  parts.push(sep());
  const buttons: APIButtonComponent[] = [];
  if (v.status === "open") {
    buttons.push(btn(encodeBetId({ a: "side", betId: v.id, side: "yes" }), `${tr(L, "OUI")} · ${price(L, v.price)}`, ButtonStyle.Success));
    buttons.push(btn(encodeBetId({ a: "side", betId: v.id, side: "no" }), `${tr(L, "NON")} · ${price(L, 1 - v.price)}`, ButtonStyle.Danger));
  }
  buttons.push(btn(encodeBetId({ a: "mine", betId: v.id }), `🎟️ ${tr(L, "Mes parts")}`, ButtonStyle.Secondary));
  buttons.push(link(v.url, tr(L, "Sur le site")));
  parts.push(row(buttons));
  const foot = [
    v.createdBy ? tr(L, "Bookmaker {who}", { who: escapeMd(v.createdBy) }) : null,
    v.excluded.length ? trn(L, v.excluded.length, N("{who} ne parie pas"), N("{who} ne parient pas"), { who: v.excluded.map(escapeMd).join(", ") }) : null,
    tr(L, "une part gagnante rapporte 1 jeton"),
  ].filter(Boolean);
  parts.push(text(`-# ${foot.join(" · ")}`));
  return { flags: MessageFlags.IsComponentsV2, components: [{ type: ComponentType.Container, accent_color: ACCENT[v.status], components: parts }], allowedMentions: { parse: [] } };
}

/* ---------- Réponses visibles du joueur seul ---------- */

const panel = (accent: number, components: APIComponentInContainer[]): BetPayload =>
  ({ flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [{ type: ComponentType.Container, accent_color: accent, components }], allowedMentions: { parse: [] } });

/** Message court (erreur, refus), dans le même habillage. */
export const notePanel = (content: string, accent: number = ACCENT.cancelled) => panel(accent, [text(content)]);

/** Ticket : montants tout prêts, puis, un montant choisi, la mise, les parts, le gain et le prix avant → après. */
export function ticketPanel(betId: string, side: BetSide, q: BetQuote, L: Lang): BetPayload {
  const S = sideName(L, side);
  const parts: APIComponentInContainer[] = [text(tr(L, "Parier sur **{side}** · tu as **{balance}**", { side: S, balance: jetons(L, q.balance) }))];
  if (q.balance < 1) {
    parts.push(text(tr(L, "Tu n'as plus de jetons : les prochains arrivent mercredi, avec le versement de la Taverne.")));
    return panel(ACCENT.ticket, parts);
  }
  const chips = q.presets.map(p => btn(encodeBetId({ a: "pick", betId, side, amount: p.amount }),
    p.all ? tr(L, "Tout ({n})", { n: fmt(L, p.amount) }) : fmt(L, p.amount), q.quote?.amount === p.amount ? ButtonStyle.Success : ButtonStyle.Secondary));
  chips.push(btn(encodeBetId({ a: "other", betId, side }), tr(L, "Autre…"), q.quote && !q.presets.some(p => p.amount === q.quote!.amount) ? ButtonStyle.Success : ButtonStyle.Secondary));
  parts.push(row(chips.slice(0, 5)));
  if (q.quote) {
    const t = q.quote;
    parts.push(sep());
    parts.push(text([
      `${tr(L, "Mise")} · **${jetons(L, t.amount)}**`,
      `${tr(L, "Tu reçois")} · **${trn(L, t.shares, N("{n} part {side}"), N("{n} parts {side}"), { n: fmt(L, t.shares), side: S })}**`,
      `${tr(L, "Si {side} gagne", { side: S })} · **${jetons(L, t.payout)}** (${signed(L, t.payout - t.cost)})`,
      `${tr(L, "Prix de {side}", { side: S })} · ${price(L, t.priceBefore)} → ${price(L, t.priceAfter)}`,
    ].join("\n")));
    parts.push(row([
      btn(encodeBetId({ a: "valid", betId, side, amount: t.amount, expect: t.shares }), `✅ ${tr(L, "Valider le pari")}`, ButtonStyle.Success),
      btn(encodeBetId({ a: "change", betId, side }), tr(L, "Changer"), ButtonStyle.Secondary),
    ]));
  } else parts.push(text(`-# ${tr(L, "Choisis une mise : le ticket montre ce qu'elle rapporte avant de valider.")}`));
  return panel(ACCENT.ticket, parts);
}

/** Pari pris ; si le prix a bougé depuis le ticket, le dit avec les parts vraiment reçues. */
export function boughtPanel(side: BetSide, r: BetBought, expected: number | null, L: Lang): BetPayload {
  const lines = [`✅ **${tr(L, "Pari pris !")}** ${tr(L, "{parts} pour {cost}.", {
    parts: trn(L, r.shares, N("{n} part {side}"), N("{n} parts {side}"), { n: fmt(L, r.shares), side: sideName(L, side) }), cost: jetons(L, r.cost) })}`];
  if (r.moved && expected) lines.push(trn(L, r.shares, N("Le prix a bougé depuis ton ticket : tu as reçu {got} part au lieu de {expected}."), N("Le prix a bougé depuis ton ticket : tu as reçu {got} parts au lieu de {expected}."), { got: fmt(L, r.shares), expected: fmt(L, expected) }));
  lines.push(`-# ${tr(L, "Il te reste {balance}.", { balance: jetons(L, r.balance) })}`);
  return panel(ACCENT.resolved, [text(lines.join("\n"))]);
}

/** Mes parts : ticket en cours (ou ce qu'il a rapporté), revente tant que le pari est ouvert. */
export function minePanel(betId: string, m: BetMine, L: Lang): BetPayload {
  const parts: APIComponentInContainer[] = [];
  const has = m.yes > 0 || m.no > 0;
  if (m.status === "cancelled") {
    parts.push(text(`↩️ ${m.paid > 0 ? tr(L, "Pari annulé : tu as été remboursé de {n}.", { n: jetons(L, m.paid) }) : tr(L, "Pari annulé.")}`));
  } else if (!has) {
    parts.push(text(tr(L, "Tu n'as pas de parts dans ce pari.")));
  } else {
    const own = [m.yes > 0 && `${fmt(L, m.yes)} ${tr(L, "OUI")}`, m.no > 0 && `${fmt(L, m.no)} ${tr(L, "NON")}`].filter(Boolean).join(" + ");
    const lines = [`🎟️ ${tr(L, "Tes parts")} · **${own}**`, `${tr(L, "Payées")} · ${jetons(L, m.paid)}`];
    if (m.status === "resolved") {
      lines.push(`${m.value > 0 ? "🏆" : "·"} ${tr(L, "Ton ticket a rapporté {n}", { n: `**${jetons(L, m.value)}**` })} (${signed(L, m.value - m.paid)})`);
    } else {
      lines.push(`${tr(L, "Valent maintenant")} · **${jetons(L, m.value)}** (${signed(L, m.value - m.paid)})`);
      if (m.yes > 0) lines.push(`${tr(L, "Si {side} gagne", { side: tr(L, "OUI") })} · **${jetons(L, m.payoutYes)}** (${signed(L, m.payoutYes - m.paid)})`);
      if (m.no > 0) lines.push(`${tr(L, "Si {side} gagne", { side: tr(L, "NON") })} · **${jetons(L, m.payoutNo)}** (${signed(L, m.payoutNo - m.paid)})`);
    }
    parts.push(text(lines.join("\n")));
    if (m.canSell) parts.push(row([
      btn(encodeBetId({ a: "sellAll", betId }), tr(L, "Revendre tout · {n}", { n: fmt(L, m.value) }), ButtonStyle.Secondary),
      btn(encodeBetId({ a: "sellPart", betId }), tr(L, "Revendre une partie…"), ButtonStyle.Secondary),
    ]));
  }
  parts.push(text(`-# ${tr(L, "Tes jetons : {n}", { n: fmt(L, m.balance) })}${m.canSell ? ` · ${tr(L, "revente au prix du moment, tant que le pari est ouvert")}` : ""}`));
  return panel(ACCENT.ticket, parts);
}

export const soldPanel = (received: number, balance: number, L: Lang): BetPayload =>
  panel(ACCENT.resolved, [text(`✅ ${tr(L, "Revendu pour {n}.", { n: `**${jetons(L, received)}**` })}\n-# ${tr(L, "Tes jetons : {n}", { n: fmt(L, balance) })}`)]);

/* ---------- Fenêtres ---------- */

const input = (custom_id: string, label: string, opts: { max: number; placeholder?: string; required?: boolean }): APIActionRowComponent<APITextInputComponent> => ({
  type: ComponentType.ActionRow,
  components: [{ type: ComponentType.TextInput, custom_id, label: label.slice(0, 45), style: TextInputStyle.Short, required: opts.required ?? true, max_length: opts.max,
    ...(opts.placeholder ? { placeholder: opts.placeholder.slice(0, 100) } : {}) }],
});

export function otherAmountModal(betId: string, side: BetSide, balance: number, L: Lang): APIModalInteractionResponseCallbackData {
  return {
    custom_id: encodeBetId({ a: "otherSubmit", betId, side }), title: tr(L, "Parier sur {side}", { side: sideName(L, side) }).slice(0, 45),
    components: [input("amount", tr(L, "Combien de jetons ? (tu en as {n})", { n: fmt(L, balance) }), { max: 9, placeholder: tr(L, "De 1 à {n}", { n: fmt(L, balance) }) })],
  };
}

export function sellModal(betId: string, m: BetMine, L: Lang): APIModalInteractionResponseCallbackData {
  const rows: APIActionRowComponent<APITextInputComponent>[] = [];
  if (m.yes > 0) rows.push(input("yes", tr(L, "Parts OUI à revendre (tu en as {n})", { n: fmt(L, m.yes) }), { max: 9, required: false }));
  if (m.no > 0) rows.push(input("no", tr(L, "Parts NON à revendre (tu en as {n})", { n: fmt(L, m.no) }), { max: 9, required: false }));
  return { custom_id: encodeBetId({ a: "sellSubmit", betId }), title: tr(L, "Revendre des parts").slice(0, 45), components: rows };
}

/** Saisie d'un nombre entier dans une fenêtre (« 1 240 », « 1240 ») ; null si ce n'en est pas un. */
export const parseCount = (s: string) => { const t = s.replace(/[\s\u202f.,]/g, ""); return /^\d{1,9}$/.test(t) ? Number(t) : null; };

/* ---------- Paris en or (17/12/2026, maquette or-discord) : pot commun, montants en po, pas de revente ---------- */

const PO = 10_000;
/** « 340 po », « 38 po 82 pa » ; `approx` : sans les pièces de cuivre (estimation). Pièces à zéro omises. */
export function goldTxt(L: Lang, copper: number, approx = false) {
  const c = Math.max(0, Math.floor(copper));
  const g = Math.floor(c / PO), s = Math.floor(c / 100) % 100, k = c % 100;
  const out = [g && tr(L, "{n} po", { n: fmt(L, g) }), s && tr(L, "{n} pa", { n: s }), !approx && k && tr(L, "{n} pc", { n: k })].filter(Boolean).join(" ");
  return out || tr(L, "{n} po", { n: 0 });
}
const goldSigned = (L: Lang, n: number, approx = false) => (n >= 0 ? `+${goldTxt(L, n, approx)}` : `−${goldTxt(L, -n, approx)}`);
const oddsTxt = (L: Lang, x: number | null | undefined) => (x === null || x === undefined ? "—" : `×${fmt(L, x, 2)}`);

/** Message d'un pari en or : même habillage, cotes du pot commun, caissier en pied. */
function renderGoldBet(v: BetView, card: string | null): BetPayload {
  const L = v.group.lang;
  const pool = v.pool ?? { yes: 0, no: 0, pot: 0, oddsYes: null, oddsNo: null };
  const parts: APIComponentInContainer[] = [];
  parts.push(text(`-# 🪙 ${tr(L, "TAVERNE · PARI EN OR DE {guild}", { guild: escapeMd(v.group.name.toUpperCase()) })}\n### ${escapeMd(v.question)}`
    + (v.raid ? `\n-# ${tr(L, "Raid {name}", { name: escapeMd(v.raid.name) })}${v.raid.at ? ` · ${ts(v.raid.at, "F")}` : ""}` : "")));
  if (card) parts.push({ type: ComponentType.MediaGallery, items: [{ media: { url: `attachment://${card}` } }] });
  const odds = tr(L, "OUI {yes} · NON {no}", { yes: oddsTxt(L, pool.oddsYes), no: oddsTxt(L, pool.oddsNo) });
  const pot = `${tr(L, "Pot {pot}", { pot: `**${goldTxt(L, pool.pot)}**` })} · ${trn(L, v.bettors, N("{n} parieur"), N("{n} parieurs"), { n: v.bettors })}`;
  if (v.status === "open") {
    parts.push(text(`⏳ ${tr(L, "Fin des mises {rel} · {at}", { rel: ts(v.closesAt, "R"), at: ts(v.closesAt, "f") })}${card ? "" : `\n${odds} · ${pot}`}`));
  } else if (v.status === "closed") {
    parts.push(text(`⏸ **${tr(L, "Mises fermées")}** · ${tr(L, "en attente du résultat")}\n${odds} · ${pot}`));
  } else if (v.status === "resolved") {
    const won = v.outcome === "no" ? tr(L, "NON gagne") : tr(L, "OUI gagne");
    const lines = [`✅ **${won}**${v.resolvedBy ? ` · ${tr(L, "tranché par {who}", { who: escapeMd(v.resolvedBy) })}` : ""}`];
    if (v.winners && v.winners.count > 0) {
      lines.push(`${trn(L, v.winners.count, N("{n} gagnant reçoit {paid}"), N("{n} gagnants se partagent {paid}"), { n: v.winners.count, paid: `**${goldTxt(L, v.winners.paid)}**` })} · ${trn(L, v.bettors, N("{n} parieur"), N("{n} parieurs"), { n: v.bettors })}`);
    } else lines.push(`${tr(L, "Personne de ce côté : chacun récupère sa mise.")} · ${pot}`);
    if (v.best) lines.push(`🏆 ${tr(L, "Meilleur gain : {who} {gain}", { who: `**${escapeMd(v.best.name)}**`, gain: goldSigned(L, v.best.gain, true) })}`);
    parts.push(text(lines.join("\n")));
  } else {
    parts.push(text(`↩️ **${tr(L, "Annulé")}** · ${tr(L, "chacun récupère sa mise")}`));
  }
  parts.push(sep());
  const buttons: APIButtonComponent[] = [];
  if (v.status === "open") {
    buttons.push(btn(encodeBetId({ a: "side", betId: v.id, side: "yes" }), `${tr(L, "OUI")} · ${oddsTxt(L, pool.oddsYes)}`, ButtonStyle.Success));
    buttons.push(btn(encodeBetId({ a: "side", betId: v.id, side: "no" }), `${tr(L, "NON")} · ${oddsTxt(L, pool.oddsNo)}`, ButtonStyle.Danger));
  }
  buttons.push(btn(encodeBetId({ a: "mine", betId: v.id }), `🪙 ${tr(L, "Ma mise")}`, ButtonStyle.Secondary));
  buttons.push(link(v.url, tr(L, "Sur le site")));
  parts.push(row(buttons));
  const foot = [
    v.createdBy ? tr(L, "Bookmaker {who}", { who: escapeMd(v.createdBy) }) : null,
    v.cashier ? tr(L, "caissier {who}", { who: escapeMd(v.cashier) }) : null,
    v.excluded.length ? trn(L, v.excluded.length, N("{who} ne parie pas"), N("{who} ne parient pas"), { who: v.excluded.map(escapeMd).join(", ") }) : null,
    tr(L, "pot commun, pas de revente"),
  ].filter(Boolean);
  parts.push(text(`-# ${foot.join(" · ")}`));
  return { flags: MessageFlags.IsComponentsV2, components: [{ type: ComponentType.Container, accent_color: ACCENT[v.status], components: parts }], allowedMentions: { parse: [] } };
}

/** Ticket d'un pari en or : montants en po (coupés au disponible et au plafond), puis la mise choisie et ce qu'elle rapporterait. */
export function goldTicketPanel(betId: string, side: BetSide, q: GoldQuote, L: Lang): BetPayload {
  const S = sideName(L, side);
  const parts: APIComponentInContainer[] = [text(tr(L, "Miser sur **{side}** · tu as **{n}** disponibles", { side: S, n: goldTxt(L, q.available) }))];
  if (!q.presets.length) {
    parts.push(text(q.available < PO
      ? tr(L, "Tu n'as pas d'or disponible. Donne tes PO à **{who}** en jeu (échange ou courrier) : il les note sur le site, puis reviens ici.", { who: escapeMd(q.cashier) })
      : tr(L, "Tu as déjà misé le plafond sur ce pari ({max}).", { max: goldTxt(L, q.maxStake) })));
    return panel(ACCENT.ticket, parts);
  }
  const chips = q.presets.map(p => btn(encodeBetId({ a: "pick", betId, side, amount: p.amount }),
    p.max ? tr(L, "{n} (max)", { n: fmt(L, p.amount) }) : fmt(L, p.amount), q.quote?.amount === p.amount ? ButtonStyle.Success : ButtonStyle.Secondary));
  chips.push(btn(encodeBetId({ a: "other", betId, side }), tr(L, "Autre…"), q.quote && !q.presets.some(p => p.amount === q.quote!.amount) ? ButtonStyle.Success : ButtonStyle.Secondary));
  parts.push(row(chips.slice(0, 5)));
  if (q.quote) {
    const t = q.quote;
    parts.push(sep());
    parts.push(text([
      `${tr(L, "Mise")} · **${goldTxt(L, t.amount * PO)}**`,
      `${tr(L, "Cote après ta mise")} · ${oddsTxt(L, t.oddsAfter)}`,
      `${tr(L, "Si {side} gagne (environ)", { side: S })} · **${goldTxt(L, t.gain, true)}** (${goldSigned(L, t.gain - t.amount * PO, true)})`,
      `-# ${tr(L, "Le gain exact est fixé quand le pari est tranché.")}`,
    ].join("\n")));
    parts.push(row([
      btn(encodeBetId({ a: "valid", betId, side, amount: t.amount, expect: 0 }), `✅ ${tr(L, "Valider la mise")}`, ButtonStyle.Success),
      btn(encodeBetId({ a: "change", betId, side }), tr(L, "Changer"), ButtonStyle.Secondary),
    ]));
  } else parts.push(text(`-# ${tr(L, "Choisis une mise : le ticket montre ce qu'elle rapporterait avant de valider.")}`));
  return panel(ACCENT.ticket, parts);
}

export const goldStakedPanel = (side: BetSide, r: GoldStaked, L: Lang): BetPayload => panel(ACCENT.resolved, [text(
  `✅ **${tr(L, "Mise prise !")}** ${tr(L, "{n} sur {side}.", { n: goldTxt(L, r.staked), side: sideName(L, side) })}\n`
  + `-# ${tr(L, "Il te reste {n} disponibles. Ta mise sur ce pari : {total}.", { n: goldTxt(L, r.available), total: goldTxt(L, r.total) })}`)]);

/** Ma mise (pari en or) : ce qu'elle rapporterait maintenant, ou ce qu'elle a rapporté ; pas de revente. */
export function goldMinePanel(m: GoldMine, L: Lang): BetPayload {
  const stake = m.stakeYes + m.stakeNo;
  const lines: string[] = [];
  if (m.status === "cancelled") lines.push(`↩️ ${stake > 0 ? tr(L, "Pari annulé : ta mise de {n} t'a été rendue.", { n: goldTxt(L, stake) }) : tr(L, "Pari annulé.")}`);
  else if (!stake) lines.push(tr(L, "Tu n'as pas misé sur ce pari."));
  else {
    const own = [m.stakeYes > 0 && tr(L, "{n} sur {side}", { n: goldTxt(L, m.stakeYes), side: tr(L, "OUI") }), m.stakeNo > 0 && tr(L, "{n} sur {side}", { n: goldTxt(L, m.stakeNo), side: tr(L, "NON") })].filter(Boolean).join(" + ");
    lines.push(`🪙 ${tr(L, "Ta mise")} · **${own}**`);
    if (m.status === "resolved") {
      lines.push(m.won ? `🏆 ${tr(L, "Tu as reçu {n}", { n: `**${goldTxt(L, m.won)}**` })} (${goldSigned(L, m.won - stake)})` : `· ${tr(L, "Ta mise est perdue.")}`);
    } else {
      for (const [k, st, odds, gain] of [["yes", m.stakeYes, m.oddsYes, m.ifYes], ["no", m.stakeNo, m.oddsNo, m.ifNo]] as const) {
        if (!st) continue;
        const S = sideName(L, k);
        lines.push(`${tr(L, "Cote de {side}", { side: S })} · ${oddsTxt(L, odds)}`);
        lines.push(`${tr(L, "Si {side} gagne maintenant", { side: S })} · **≈ ${goldTxt(L, gain, true)}** (${goldSigned(L, gain - st, true)})`);
      }
    }
  }
  lines.push(`-# ${tr(L, "Pas de revente pour un pari en or · ton or : {n} disponibles · retraits sur le site", { n: goldTxt(L, m.available) })}`);
  return panel(ACCENT.ticket, [text(lines.join("\n"))]);
}

export function goldAmountModal(betId: string, side: BetSide, maxPo: number, L: Lang): APIModalInteractionResponseCallbackData {
  return {
    custom_id: encodeBetId({ a: "otherSubmit", betId, side }), title: tr(L, "Miser sur {side}", { side: sideName(L, side) }).slice(0, 45),
    components: [input("amount", tr(L, "Combien de po ? (au plus {n})", { n: fmt(L, maxPo) }), { max: 9, placeholder: tr(L, "De 1 à {n}", { n: fmt(L, maxPo) }) })],
  };
}
