import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { renderBetCard, CARD_H, CARD_W, type BetCardInput } from "../src/lib/bet-card";

/** Carte des paris sur Discord (17/12/2026) : PNG dessiné par le site, texte en tracés (sans police du serveur). */
const base: BetCardInput = { status: "open", outcome: null, price: 0.62, pot: 1240, bettors: 9, history: [0.5, 0.5, 0.8, 0.79, 0.55, 0.6, 0.64, 0.62] };
const pixel = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]! };
};

describe("carte du pari", () => {
  it("PNG à la bonne taille", async () => {
    const png = await renderBetCard(base, "fr");
    const m = await sharp(png).metadata();
    expect([m.format, m.width, m.height]).toEqual(["png", CARD_W, CARD_H]);
  });

  it("barre : vert à gauche (OUI 62 %), rouge à droite", async () => {
    const png = await renderBetCard(base, "fr");
    const y = Math.round(CARD_H * 0.59);
    const left = await pixel(png, Math.round(CARD_W * 0.2), y);
    const right = await pixel(png, Math.round(CARD_W * 0.85), y);
    expect(left.g).toBeGreaterThan(left.r);
    expect(right.r).toBeGreaterThan(right.g);
  });

  it("le texte est dessiné (des pixels clairs dans le grand pourcentage)", async () => {
    const png = await renderBetCard(base, "en");
    const { data, info } = await sharp(png).extract({ left: 40, top: 80, width: 220, height: 90 }).raw().toBuffer({ resolveWithObject: true });
    let light = 0;
    for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 200 && data[i + 1]! > 200) light++;
    expect(light).toBeGreaterThan(300);
  });

  it("tranché et annulé, une seule valeur d'historique", async () => {
    await expect(renderBetCard({ ...base, status: "resolved", outcome: "yes", history: [0.5] }, "fr")).resolves.toBeInstanceOf(Buffer);
    await expect(renderBetCard({ ...base, status: "cancelled", history: [] }, "en")).resolves.toBeInstanceOf(Buffer);
  });
});

describe("carte d'un pari en or", () => {
  const gold: BetCardInput = { ...base, currency: "gold", price: 210 / 340, pot: 3_400_000, history: [], pool: { yes: 2_100_000, no: 1_300_000, pot: 3_400_000, oddsYes: 340 / 210, oddsNo: 340 / 130 } };
  it("PNG ; barre du pot : vert à gauche (62 %), rouge à droite ; texte dessiné", async () => {
    const png = await renderBetCard(gold, "fr");
    const y = Math.round(CARD_H * 0.59);
    const left = await pixel(png, Math.round(CARD_W * 0.2), y);
    const right = await pixel(png, Math.round(CARD_W * 0.85), y);
    expect(left.g).toBeGreaterThan(left.r);
    expect(right.r).toBeGreaterThan(right.g);
    const { data, info } = await sharp(png).extract({ left: 40, top: 80, width: 220, height: 90 }).raw().toBuffer({ resolveWithObject: true });
    let light = 0;
    for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 200 && data[i + 1]! > 200) light++;
    expect(light).toBeGreaterThan(300);
  });
  it("pot vide, tranché, annulé : se dessine", async () => {
    const empty = { ...gold, pool: { yes: 0, no: 0, pot: 0, oddsYes: null, oddsNo: null }, pot: 0, bettors: 0 };
    await expect(renderBetCard(empty, "en")).resolves.toBeInstanceOf(Buffer);
    await expect(renderBetCard({ ...gold, status: "resolved", outcome: "no" }, "fr")).resolves.toBeInstanceOf(Buffer);
    await expect(renderBetCard({ ...gold, status: "cancelled" }, "fr")).resolves.toBeInstanceOf(Buffer);
  });
});
