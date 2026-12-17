import { DiscordAPIError, MessageFlags, type ButtonInteraction, type Client, type ModalSubmitInteraction } from "discord.js";
import { ApiError, type BetMine, type BetQuote, type BetView, type GoldMine, type GoldQuote, type InternalApi } from "./api";
import {
  boughtPanel, decodeBetId, goldAmountModal, goldMinePanel, goldStakedPanel, goldTicketPanel, minePanel, notePanel, otherAmountModal, parseCount, renderBet,
  sellModal, soldPanel, ticketGuard, ticketPanel, type BetPayload, type BetSide,
} from "./bets-core";
import { remember, tr, type Lang } from "./i18n";
import type { Logger } from "./sync";

/**
 * Paris de la Taverne sur Discord (17/12/2026) : relève des messages du salon des paris (carte en pièce jointe, au plus un
 * envoi toutes les 5 s par pari), ticket d'achat, « Mes parts », revente. Rendu : bets-core.ts ; règles : le site.
 */

const UNKNOWN_MESSAGE = 10008;
const CARD = "pari.png";
/** Au plus un envoi toutes les 5 s par pari : les achats rapprochés sont regroupés (le message reste dans la file). */
const MIN_GAP_MS = 5000;

interface Deps {
  client: Client; api: InternalApi; log: Logger;
  replyLang(i: { locale: string; channelId: string | null }, ...ids: (string | null | undefined)[]): Lang;
}

export function createBets({ client, api, log, replyLang }: Deps) {
  const posted = new Map<string, { channelId: string; messageId: string }>();
  const lastSent = new Map<string, number>();
  const failures = new Map<string, number>();
  let running = false;
  const validated = ticketGuard();

  async function publish(v: BetView) {
    remember(v.group.lang, v.id, v.channelId);
    const ch = await client.channels.fetch(v.channelId);
    if (!ch || !ch.isSendable()) throw new Error(`Salon ${v.channelId} inaccessible`);
    const png = await api.betCard(v.id);
    const payload = { ...renderBet(v, png ? CARD : null), files: png ? [{ attachment: png, name: CARD }] : [] };
    const known = posted.get(v.id);
    const messageId = v.messageId ?? (known?.channelId === v.channelId ? known.messageId : null);
    let msg: { channelId: string; messageId: string } | null = null;
    if (messageId) {
      try { const m = await ch.messages.edit(messageId, { ...payload, attachments: [] }); msg = { channelId: ch.id, messageId: m.id }; }
      catch (e) { if (!(e instanceof DiscordAPIError && e.code === UNKNOWN_MESSAGE)) throw e; }
    }
    if (!msg) { const m = await ch.send(payload); msg = { channelId: ch.id, messageId: m.id }; }
    posted.set(v.id, msg);
    lastSent.set(v.id, Date.now());
    await api.betPublished(v.id, { ...msg, changedAt: v.changedAt });
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const { bets } = await api.betsOutbox();
      for (const v of bets) {
        const now = Date.now();
        if ((failures.get(v.id) ?? 0) > now || now - (lastSent.get(v.id) ?? 0) < MIN_GAP_MS) continue;
        try { await publish(v); failures.delete(v.id); } catch (e) {
          failures.set(v.id, now + 60e3);
          log.warn(`Pari non publié (${v.id})`, e instanceof Error ? e.message : e);
        }
      }
    } finally { running = false; }
  }
  /** Après un achat ou une revente : la relève suivante refait le message (limite de 5 s comprise). */
  const soon = () => { setTimeout(() => { tick().catch(e => log.warn("Relève des paris impossible", e?.message)); }, MIN_GAP_MS + 200); };

  /** Réponse visible du joueur seul : première réponse, ou mise à jour du ticket déjà ouvert. */
  const show = (i: ButtonInteraction | ModalSubmitInteraction, p: BetPayload, update: boolean) =>
    (update ? i.editReply({ components: p.components, allowedMentions: p.allowedMentions }) : i.editReply({ components: p.components, flags: MessageFlags.IsComponentsV2, allowedMentions: p.allowedMentions }));
  /** Ticket et « Mes parts » selon la monnaie du pari (jetons ou or, 17/12/2026). */
  const ticket = (betId: string, side: BetSide, q: BetQuote | GoldQuote, L: Lang) => (q.currency === "gold" ? goldTicketPanel(betId, side, q, L) : ticketPanel(betId, side, q, L));
  const mineView = (betId: string, m: BetMine | GoldMine, L: Lang) => (m.currency === "gold" ? goldMinePanel(m, L) : minePanel(betId, m, L));
  /** Refus du site (pas lié, fermé, solde…) dans le même habillage. */
  const refuse = (i: ButtonInteraction | ModalSubmitInteraction, msg: string, update: boolean) => show(i, notePanel(`⚠️ ${msg}`), update);

  async function button(i: ButtonInteraction) {
    const x = decodeBetId(i.customId);
    if (!x) return;
    const L = replyLang(i, x.betId);
    const a = api.withLang(L);
    const me = i.user.id;
    // Fenêtres : la première réponse doit être la fenêtre elle-même
    if (x.a === "other") {
      try {
        const q = await a.betQuote(x.betId, { discordUserId: me, side: x.side });
        if (q.currency === "gold") {
          const maxPo = Math.floor(Math.min(q.available, q.remaining) / 10_000);
          if (maxPo < 1) { await i.deferUpdate(); return show(i, goldTicketPanel(x.betId, x.side, q, L), true); }
          return await i.showModal(goldAmountModal(x.betId, x.side, maxPo, L));
        }
        return await i.showModal(otherAmountModal(x.betId, x.side, q.balance, L));
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        await i.deferUpdate();
        return refuse(i, e.message, true);
      }
    }
    if (x.a === "sellPart") {
      try {
        const m = await a.betMine(x.betId, { discordUserId: me });
        if (m.currency === "gold" || !m.canSell) { await i.deferUpdate(); return show(i, mineView(x.betId, m, L), true); }
        return await i.showModal(sellModal(x.betId, m, L));
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        await i.deferUpdate();
        return refuse(i, e.message, true);
      }
    }
    // Depuis le message du pari : nouvelle réponse ; depuis un ticket (déjà visible du joueur seul) : on le met à jour
    // Double clic sur « Valider le pari » : le second ne fait rien (le ticket devient « Pari pris » juste après)
    if (x.a === "valid" && !validated.take(i.message.id)) return i.deferUpdate();
    const update = x.a !== "side" && x.a !== "mine";
    if (update) await i.deferUpdate();
    else await i.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      if (x.a === "side" || x.a === "change") return await show(i, ticket(x.betId, x.side, await a.betQuote(x.betId, { discordUserId: me, side: x.side }), L), update);
      if (x.a === "pick") return await show(i, ticket(x.betId, x.side, await a.betQuote(x.betId, { discordUserId: me, side: x.side, amount: x.amount }), L), update);
      if (x.a === "valid") {
        // Pari en or : expect vaut 0 (pas de parts attendues)
        const r = await a.betBuy(x.betId, { discordUserId: me, side: x.side, amount: x.amount, ...(x.expect > 0 && { expectShares: x.expect }) });
        soon();
        return await show(i, r.currency === "gold" ? goldStakedPanel(x.side, r, L) : boughtPanel(x.side, r, x.expect, L), update);
      }
      if (x.a === "mine") return await show(i, mineView(x.betId, await a.betMine(x.betId, { discordUserId: me }), L), update);
      if (x.a === "sellAll") {
        const m = await a.betMine(x.betId, { discordUserId: me });
        if (m.currency === "gold" || !m.canSell) return await show(i, mineView(x.betId, m, L), update);
        let received = 0, balance = m.balance;
        for (const side of ["yes", "no"] as const) {
          if (m[side] <= 0) continue;
          const r = await a.betSell(x.betId, { discordUserId: me, side, shares: m[side] });
          received += r.received; balance = r.balance;
        }
        soon();
        return await show(i, soldPanel(received, balance, L), update);
      }
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return refuse(i, e.message, update);
    }
  }

  async function modal(i: ModalSubmitInteraction) {
    const x = decodeBetId(i.customId);
    if (!x) return;
    const L = replyLang(i, x.betId);
    const a = api.withLang(L);
    const me = i.user.id;
    // Fenêtre ouverte depuis un ticket : on met ce ticket à jour
    const update = i.isFromMessage();
    if (update) await i.deferUpdate();
    else await i.deferReply({ flags: MessageFlags.Ephemeral });
    const field = (k: string) => { try { return i.fields.getTextInputValue(k); } catch { return ""; } };
    try {
      if (x.a === "otherSubmit") {
        const amount = parseCount(field("amount"));
        if (!amount) return await refuse(i, tr(L, "Donne un nombre entier, par exemple 120."), update);
        return await show(i, ticket(x.betId, x.side, await a.betQuote(x.betId, { discordUserId: me, side: x.side, amount }), L), update);
      }
      if (x.a === "sellSubmit") {
        const yes = parseCount(field("yes") || "0"), no = parseCount(field("no") || "0");
        if (yes === null || no === null || yes + no === 0) return await refuse(i, tr(L, "Indique combien de parts revendre."), update);
        let received = 0, balance = 0;
        for (const [side, n] of [["yes", yes], ["no", no]] as const) {
          if (!n) continue;
          const r = await a.betSell(x.betId, { discordUserId: me, side, shares: n });
          received += r.received; balance = r.balance;
        }
        soon();
        return await show(i, soldPanel(received, balance, L), update);
      }
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return refuse(i, e.message, update);
    }
  }

  return { tick, button, modal };
}
