import { MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import type { BetMine, BetQuote, BetView } from "../src/api";
import { boughtPanel, decodeBetId, encodeBetId, isBetId, minePanel, otherAmountModal, renderBet, sellModal, ticketGuard, ticketPanel, type BetAction } from "../src/bets-core";

/** Paris de la Taverne sur Discord (17/12/2026, maquette v2) : message à carte, ticket, Mes parts. Données fictives. */

const ID = "0f6c1d2e-0000-4000-8000-000000000099";
const base: BetView = {
  id: ID, group: { id: "g", name: "Kill Brill", lang: "fr" }, channelId: "300000000000000002", messageId: null, changedAt: "2026-12-17T13:00:00.000Z",
  question: "Le tank meurt-il sur Onyxia ?", status: "open", outcome: null, price: 0.62, pot: 1240, bettors: 9,
  closesAt: "2026-12-18T20:15:00.000Z", resolvedAt: null, raid: { name: "Onyxia", at: "2026-12-18T20:00:00.000Z" },
  createdBy: "Korhion", resolvedBy: null, excluded: ["Gorrak"], winners: null, best: null, url: `https://x.test/groups/g/membres/taverne/paris?pari=${ID}`,
};
type Node = { type: number; content?: string; components?: Node[]; custom_id?: string; label?: string; style?: number; url?: string; accent_color?: number; items?: { media: { url: string } }[] };
const walk = (n: unknown[]): Node[] => (n as Node[]).flatMap(x => [x, ...walk(x.components ?? [])]);
/** Textes affichés, espaces fines (nombres en français) remplacées par des espaces. */
const texts = (p: { components: unknown[] }) => walk(p.components).filter(n => n.type === 10).map(n => n.content!).join("\n").replace(/\u202f/g, " ");
const buttons = (p: { components: unknown[] }) => walk(p.components).filter(n => n.type === 2);

describe("identifiants des boutons", () => {
  it("aller-retour, moins de 100 caractères", () => {
    const all: BetAction[] = [
      { a: "side", betId: ID, side: "yes" }, { a: "pick", betId: ID, side: "no", amount: 250 }, { a: "other", betId: ID, side: "yes" },
      { a: "valid", betId: ID, side: "yes", amount: 100, expect: 148 }, { a: "change", betId: ID, side: "no" }, { a: "mine", betId: ID },
      { a: "sellAll", betId: ID }, { a: "sellPart", betId: ID }, { a: "otherSubmit", betId: ID, side: "no" }, { a: "sellSubmit", betId: ID },
    ];
    for (const x of all) {
      const id = encodeBetId(x);
      expect(id.length).toBeLessThan(100);
      expect(isBetId(id)).toBe(true);
      expect(decodeBetId(id)).toEqual(x);
    }
    expect(decodeBetId("pl|v|x|1")).toBeNull();
    expect(decodeBetId(`bt|a|${ID}|y|abc`)).toBeNull();
  });
});

describe("message du pari", () => {
  it("ouvert : nouveaux blocs, bandeau doré, carte, compte à rebours, boutons aux prix", () => {
    const p = renderBet(base, "pari.png");
    expect(p.flags).toBe(MessageFlags.IsComponentsV2);
    const box = p.components[0] as Node;
    expect([box.type, box.accent_color]).toEqual([17, 0xe6bf57]);
    expect(walk(p.components).find(n => n.type === 12)!.items![0]!.media.url).toBe("attachment://pari.png");
    const t = texts(p);
    expect(t).toContain("### Le tank meurt\\-il sur Onyxia ?");
    expect(t).toContain(`<t:${Date.parse(base.closesAt) / 1000}:R>`);
    expect(t).toContain("Bookmaker Korhion");
    expect(t).toContain("Gorrak ne parie pas");
    expect(buttons(p).map(b => b.label)).toEqual(["OUI · 0,62", "NON · 0,38", "🎟️ Mes parts", "Sur le site"]);
    expect(buttons(p).at(-1)!.url).toBe(base.url);
  });

  it("sans carte : pas de galerie ; en anglais", () => {
    const p = renderBet({ ...base, group: { ...base.group, lang: "en" } }, null);
    expect(walk(p.components).some(n => n.type === 12)).toBe(false);
    expect(buttons(p).map(b => b.label).slice(0, 2)).toEqual(["YES · 0.62", "NO · 0.38"]);
  });

  it("fermé : bandeau orange, plus de boutons d'achat ; tranché : vert, gagnants et meilleur gain ; annulé : gris", () => {
    const closed = renderBet({ ...base, status: "closed" }, null);
    expect((closed.components[0] as Node).accent_color).toBe(0xf0b232);
    expect(texts(closed)).toContain("Achats fermés");
    expect(buttons(closed).map(b => b.label)).toEqual(["🎟️ Mes parts", "Sur le site"]);
    const won = renderBet({ ...base, status: "resolved", outcome: "yes", resolvedBy: "Korhion", winners: { count: 5, paid: 1380 }, best: { name: "Francis", gain: 82 } }, null);
    expect((won.components[0] as Node).accent_color).toBe(0x3fb950);
    expect(texts(won)).toMatch(/OUI gagne.*tranché par Korhion/);
    expect(texts(won)).toContain("5 gagnants se partagent");
    expect(texts(won)).toContain("Francis");
    const one = renderBet({ ...base, status: "resolved", outcome: "no", winners: { count: 1, paid: 1 }, best: null }, null);
    expect(texts(one)).toContain("1 gagnant reçoit **1 jeton**");
    const cancelled = renderBet({ ...base, status: "cancelled" }, null);
    expect((cancelled.components[0] as Node).accent_color).toBe(0x80848e);
    expect(texts(cancelled)).toContain("remboursé");
  });
});

describe("ticket", () => {
  const q: BetQuote = { balance: 3420, price: 0.62, presets: [50, 100, 250, 500].map(a => ({ amount: a, shares: Math.round(a * 1.4), payout: Math.round(a * 1.4) })) };
  it("montants tout prêts et « Autre… », sans ticket rempli", () => {
    const p = ticketPanel(ID, "yes", q, "fr");
    expect(p.flags).toBe(MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);
    expect(buttons(p).map(b => b.label)).toEqual(["50", "100", "250", "500", "Autre…"]);
    expect(texts(p)).toContain("tu as **3 420 jetons**");
  });
  it("montant choisi : le ticket, « Valider » porte le montant et les parts attendues", () => {
    const p = ticketPanel(ID, "yes", { ...q, quote: { amount: 100, shares: 148, payout: 148, cost: 100, priceBefore: 0.62, priceAfter: 0.81 } }, "fr");
    const t = texts(p);
    expect(t).toContain("148 parts OUI");
    expect(t).toContain("+48");
    expect(t).toContain("0,62 → 0,81");
    const valid = buttons(p).find(b => b.label?.includes("Valider"))!;
    expect(decodeBetId(valid.custom_id!)).toEqual({ a: "valid", betId: ID, side: "yes", amount: 100, expect: 148 });
    expect(buttons(p).find(b => b.label === "100")!.style).toBe(3);
  });
  it("solde sous 50 : « Tout (30) »", () => {
    const p = ticketPanel(ID, "no", { balance: 30, price: 0.4, presets: [{ amount: 30, shares: 40, payout: 40, all: true }] }, "fr");
    expect(buttons(p)[0]!.label).toBe("Tout (30)");
  });
  it("acheté : parts reçues, solde ; prix bougé : la réponse le dit", () => {
    expect(texts(boughtPanel("yes", { shares: 148, cost: 100, balance: 3320, moved: false }, null, "fr"))).toContain("Pari pris");
    expect(texts(boughtPanel("yes", { shares: 140, cost: 100, balance: 3320, moved: true }, 148, "fr"))).toContain("140 parts au lieu de 148");
    expect(texts(boughtPanel("yes", { shares: 1, cost: 1, balance: 9, moved: true }, 2, "fr"))).toContain("tu as reçu 1 part au lieu de 2");
  });
  it("solde vide : pas de montants ni de « Autre… », un message", () => {
    const p = ticketPanel(ID, "yes", { balance: 0, price: 0.5, presets: [] }, "fr");
    expect(buttons(p)).toHaveLength(0);
    expect(texts(p)).toContain("Tu n'as plus de jetons");
  });
  it("un ticket ne se valide qu'une fois (double clic)", () => {
    const g = ticketGuard();
    expect(g.take("m1")).toBe(true);
    expect(g.take("m1")).toBe(false);
    expect(g.take("m2")).toBe(true);
  });
  it("fenêtre « Autre… » : montant de 1 au solde", () => {
    const m = otherAmountModal(ID, "yes", 3420, "fr") as unknown as { custom_id: string; components: { components: { label?: string; max_length?: number }[] }[] };
    expect(decodeBetId(m.custom_id)).toEqual({ a: "otherSubmit", betId: ID, side: "yes" });
  });
});

describe("Mes parts", () => {
  const m: BetMine = { balance: 3320, status: "open", outcome: null, yes: 148, no: 0, paid: 100, value: 99, payoutYes: 148, payoutNo: 0, canSell: true };
  it("ticket en cours, revente", () => {
    const p = minePanel(ID, m, "fr");
    const t = texts(p);
    expect(t).toContain("148 OUI");
    expect(t).toContain("99 jetons");
    expect(t).toContain("−1");
    expect(buttons(p).map(b => b.label)).toEqual(["Revendre tout · 99", "Revendre une partie…"]);
  });
  it("sans parts ; tranché ; annulé", () => {
    expect(texts(minePanel(ID, { ...m, yes: 0, paid: 0, value: 0, canSell: false }, "fr"))).toContain("Tu n'as pas de parts");
    expect(texts(minePanel(ID, { ...m, status: "resolved", outcome: "yes", value: 148, canSell: false }, "fr"))).toContain("rapporté **148 jetons**");
    expect(buttons(minePanel(ID, { ...m, status: "closed", canSell: false }, "fr"))).toHaveLength(0);
  });
  it("fenêtre de revente : une case par côté possédé", () => {
    const j = sellModal(ID, { ...m, no: 20 }, "fr") as unknown as { components: unknown[] };
    expect(j.components).toHaveLength(2);
  });
});
