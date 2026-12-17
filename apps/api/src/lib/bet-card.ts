import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import opentype from "opentype.js";
import sharp from "sharp";

/**
 * Carte d'un pari de la Taverne pour Discord (17/12/2026, maquette-paris-discord-v2, style A) : grands pourcentages OUI /
 * NON, barre, courbe du prix de OUI depuis l'ouverture, pot ; « OUI gagne » une fois tranché, « Annulé » sinon.
 * Dessinée en SVG puis rendue en PNG par sharp. Le texte est converti en tracés avec les polices du site (Marcellus SC,
 * Geist) : l'image Docker de l'API n'a aucune police installée, et la carte doit sortir pareille partout.
 */

export const CARD_W = 1120;
export const CARD_H = 420;

export type BetCardStatus = "open" | "closed" | "resolved" | "cancelled";
export interface BetCardInput {
  status: BetCardStatus;
  outcome: "yes" | "no" | null;
  /** Prix de OUI (0 à 1). */
  price: number;
  pot: number;
  bettors: number;
  /** Prix de OUI après chaque mouvement, depuis l'ouverture. */
  history: number[];
  /** Pari en or (17/12/2026, maquette or-discord) : pot commun, cotes, mises en pièces de cuivre ; `pot` aussi en cuivre. */
  currency?: "tokens" | "gold";
  pool?: { yes: number; no: number; pot: number; oddsYes: number | null; oddsNo: number | null } | null;
}

const require = createRequire(import.meta.url);
const font = (spec: string) => {
  const buf = readFileSync(require.resolve(spec));
  return opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};
let fonts: { disp: opentype.Font; body: opentype.Font; bold: opentype.Font } | null = null;
const F = () => (fonts ??= {
  disp: font("@fontsource/marcellus-sc/files/marcellus-sc-latin-400-normal.woff"),
  body: font("@fontsource/geist/files/geist-latin-400-normal.woff"),
  bold: font("@fontsource/geist/files/geist-latin-600-normal.woff"),
});

const C = { bg1: "#141b33", bg2: "#0e1427", frame: "#6d5a2c", ink: "#ece7d8", ink2: "#a9b0c2", ink3: "#7c86a0", gold: "#e6bf57", yes: "#3fb950", no: "#f2555a", grey: "#5d6478" };

/** Texte en tracé ; `anchor` : start, middle ou end. */
function text(f: opentype.Font, s: string, x: number, y: number, size: number, fill: string, anchor: "start" | "middle" | "end" = "start", spacing = 0) {
  const w = f.getAdvanceWidth(s, size, { letterSpacing: spacing / size }) ;
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  const d = f.getPath(s, x0, y, size, { letterSpacing: spacing / size }).toPathData(1);
  return d ? `<path d="${d}" fill="${fill}"/>` : "";
}

const T = {
  fr: { yes: "OUI", no: "NON", pct: (p: number) => `${p} %`, unit: (n: number) => (Math.abs(n) <= 1 ? "jeton" : "jetons"),
    per: (price: string, mult: string) => `${price} jeton la part · ×${mult}`, since: "OUI depuis l'ouverture",
    pot: (pot: string, n: number, b: number) => `Pot ${pot} ${n <= 1 ? "jeton" : "jetons"} · ${b} ${b <= 1 ? "parieur" : "parieurs"}`,
    won: (side: string) => `${side} GAGNE`, cancelled: "ANNULÉ · REMBOURSÉ", dec: ",", group: " ",
    ifWins: (side: string) => `SI ${side} GAGNE`, staked: (g: string, side: string) => `${g} misés sur ${side}`, coins: ["po", "pa", "pc"],
    share: "Les gagnants se partagent tout le pot", potGold: (g: string, b: number) => `Pot ${g} · ${b} ${b <= 1 ? "parieur" : "parieurs"}` },
  en: { yes: "YES", no: "NO", pct: (p: number) => `${p}%`, unit: (n: number) => (n === 1 ? "token" : "tokens"),
    per: (price: string, mult: string) => `${price} token per share · ×${mult}`, since: "YES since opening",
    pot: (pot: string, n: number, b: number) => `Pot ${pot} ${n === 1 ? "token" : "tokens"} · ${b} ${b === 1 ? "bettor" : "bettors"}`,
    won: (side: string) => `${side} WINS`, cancelled: "CANCELLED · REFUNDED", dec: ".", group: ",",
    ifWins: (side: string) => `IF ${side} WINS`, staked: (g: string, side: string) => `${g} staked on ${side}`, coins: ["g", "s", "c"],
    share: "Winners share the whole pot", potGold: (g: string, b: number) => `Pot ${g} · ${b} ${b === 1 ? "bettor" : "bettors"}` },
} as const;

const fmt = (n: number, lang: "fr" | "en", digits = 0) => {
  const [i, d] = Math.abs(n).toFixed(digits).split(".");
  const int = i!.replace(/\B(?=(\d{3})+(?!\d))/g, T[lang].group);
  return `${n < 0 ? "−" : ""}${int}${d ? T[lang].dec + d : ""}`;
};

/** « 340 po », « 38 po 82 pa » : pièces à zéro omises. */
const goldStr = (copper: number, lang: "fr" | "en") => {
  const c = Math.max(0, Math.floor(copper)), parts = [Math.floor(c / 10_000), Math.floor(c / 100) % 100, c % 100];
  const [g, s, k] = T[lang].coins;
  const out = [parts[0] ? `${fmt(parts[0], lang)} ${g}` : "", parts[1] ? `${parts[1]} ${s}` : "", parts[2] ? `${parts[2]} ${k}` : ""].filter(Boolean).join(" ");
  return out || `0 ${g}`;
};

export function betCardSvg(v: BetCardInput, lang: "fr" | "en"): string {
  if (v.currency === "gold" && v.pool) return goldCardSvg(v, v.pool, lang);
  const { disp, body, bold } = F();
  const t = T[lang];
  const W = CARD_W, H = CARD_H, P = 44;
  const p = Math.min(0.999, Math.max(0.001, v.price));
  const yesPct = Math.round(p * 100), noPct = 100 - yesPct;
  const done = v.status === "resolved" || v.status === "cancelled";
  const dim = (side: "yes" | "no") => (v.status === "cancelled" || (v.status === "resolved" && v.outcome !== side) ? C.grey : side === "yes" ? C.yes : C.no);
  const parts: string[] = [];
  parts.push(`<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bg1}"/><stop offset="1" stop-color="${C.bg2}"/></linearGradient>`
    + `<linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.yes}" stop-opacity=".35"/><stop offset="1" stop-color="${C.yes}" stop-opacity="0"/></linearGradient></defs>`);
  parts.push(`<rect width="${W}" height="${H}" rx="16" fill="url(#bg)"/>`);
  parts.push(`<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="15" fill="none" stroke="${C.frame}" stroke-width="2"/>`);
  parts.push(`<rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="11" fill="none" stroke="${C.frame}" stroke-opacity=".45" stroke-width="2"/>`);
  // Côtés : libellé, grand pourcentage, prix et cote
  const side = (s: "yes" | "no", pct: number, price: number, x: number, anchor: "start" | "end") => {
    parts.push(text(disp, s === "yes" ? t.yes : t.no, x, 82, 30, dim(s), anchor, 4));
    parts.push(text(disp, t.pct(pct), x, 166, 88, v.status === "cancelled" ? C.ink2 : C.ink, anchor));
    parts.push(text(body, t.per(fmt(price, lang, 2), fmt(1 / Math.max(price, 0.01), lang, 2)), x, 210, 26, C.ink2, anchor));
  };
  side("yes", yesPct, p, P, "start");
  side("no", noPct, 1 - p, W - P, "end");
  // Barre
  const bx = P, bw = W - 2 * P, by = 236, bh = 24, split = bx + bw * p;
  parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="12" fill="${dim("no")}"/>`);
  parts.push(`<rect x="${bx}" y="${by}" width="${Math.max(bh, split - bx)}" height="${bh}" rx="12" fill="${dim("yes")}"/>`);
  if (split - bx > bh) parts.push(`<rect x="${split - 12}" y="${by}" width="12" height="${bh}" fill="${dim("yes")}"/>`);
  parts.push(`<rect x="${split - 3}" y="${by - 8}" width="6" height="${bh + 16}" rx="2" fill="${C.ink}"/>`);
  // Courbe du prix de OUI
  const cy0 = 300, cy1 = H - 34, hist = v.history.length ? v.history : [p];
  const pts = (hist.length === 1 ? [hist[0]!, hist[0]!] : hist).map((h, i, a) => [bx + (bw * i) / (a.length - 1), cy1 - (cy1 - cy0) * Math.min(1, Math.max(0, h))] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  if (!done || v.status === "resolved") {
    parts.push(`<path d="M${pts[0]![0]} ${cy1} L${line.replace(/ /g, " L")} L${pts.at(-1)![0]} ${cy1} Z" fill="url(#area)"/>`);
    parts.push(`<polyline points="${line}" fill="none" stroke="${C.yes}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`);
  }
  parts.push(text(body, t.since, bx, cy0 - 4, 22, C.ink3));
  parts.push(text(bold, t.pot(fmt(v.pot, lang), v.pot, v.bettors), W - P, cy0 - 4, 26, C.gold, "end"));
  // Tampon du résultat
  if (done) {
    const label = v.status === "cancelled" ? t.cancelled : t.won(v.outcome === "no" ? t.no : t.yes);
    const col = v.status === "cancelled" ? C.ink2 : v.outcome === "no" ? C.no : C.yes;
    const size = 36, cx = W / 2, cy = (cy0 + cy1) / 2 + 12;
    const w = disp.getAdvanceWidth(label, size, { letterSpacing: 4 / size }) + 52;
    parts.push(`<g transform="rotate(-3 ${cx} ${cy})"><rect x="${cx - w / 2}" y="${cy - 30}" width="${w}" height="56" rx="10" fill="${C.bg2}" fill-opacity=".92" stroke="${col}" stroke-width="4"/>`
      + `${text(disp, label, cx, cy + 12, size, col, "middle", 4)}</g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

/** Pari en or : ce que rapporte chaque côté (×), les mises de chaque côté, la barre du pot, le pot ; pas de courbe. */
function goldCardSvg(v: BetCardInput, pool: NonNullable<BetCardInput["pool"]>, lang: "fr" | "en"): string {
  const { disp, body, bold } = F();
  const t = T[lang];
  const W = CARD_W, H = CARD_H, P = 44;
  const share = pool.pot ? pool.yes / pool.pot : 0.5;
  const done = v.status === "resolved" || v.status === "cancelled";
  const dim = (side: "yes" | "no") => (v.status === "cancelled" || (v.status === "resolved" && v.outcome !== side) ? C.grey : side === "yes" ? C.yes : C.no);
  const parts: string[] = [];
  parts.push(`<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bg1}"/><stop offset="1" stop-color="${C.bg2}"/></linearGradient></defs>`);
  parts.push(`<rect width="${W}" height="${H}" rx="16" fill="url(#bg)"/>`);
  parts.push(`<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="15" fill="none" stroke="${C.frame}" stroke-width="2"/>`);
  parts.push(`<rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="11" fill="none" stroke="${C.frame}" stroke-opacity=".45" stroke-width="2"/>`);
  const odds = (x: number | null) => (x === null ? "—" : `×${fmt(x, lang, 2)}`);
  const side = (s: "yes" | "no", x: number, anchor: "start" | "end") => {
    const name = s === "yes" ? t.yes : t.no;
    parts.push(text(disp, t.ifWins(name), x, 82, 30, dim(s), anchor, 4));
    parts.push(text(disp, odds(s === "yes" ? pool.oddsYes : pool.oddsNo), x, 166, 88, v.status === "cancelled" ? C.ink2 : C.ink, anchor));
    parts.push(text(body, t.staked(goldStr(pool[s], lang), name), x, 210, 26, C.ink2, anchor));
  };
  side("yes", P, "start");
  side("no", W - P, "end");
  const bx = P, bw = W - 2 * P, by = 236, bh = 24, split = bx + bw * share;
  parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="12" fill="${pool.pot ? dim("no") : C.grey}"/>`);
  if (pool.pot && pool.yes) {
    parts.push(`<rect x="${bx}" y="${by}" width="${Math.max(bh, split - bx)}" height="${bh}" rx="12" fill="${dim("yes")}"/>`);
    if (split - bx > bh && pool.no) parts.push(`<rect x="${split - 12}" y="${by}" width="12" height="${bh}" fill="${dim("yes")}"/>`);
  }
  // Tranché ou annulé : le tampon entre la barre et la dernière ligne, descendue en bas de la carte
  const lineY = done ? H - 38 : 340;
  parts.push(text(body, t.share, bx, lineY, 24, C.ink2));
  parts.push(text(bold, t.potGold(goldStr(pool.pot, lang), v.bettors), W - P, lineY, 28, C.gold, "end"));
  if (done) {
    const label = v.status === "cancelled" ? t.cancelled : t.won(v.outcome === "no" ? t.no : t.yes);
    const col = v.status === "cancelled" ? C.ink2 : v.outcome === "no" ? C.no : C.yes;
    const size = 36, cx = W / 2, cy = 312;
    const w = disp.getAdvanceWidth(label, size, { letterSpacing: 4 / size }) + 52;
    parts.push(`<g transform="rotate(-3 ${cx} ${cy})"><rect x="${cx - w / 2}" y="${cy - 30}" width="${w}" height="56" rx="10" fill="${C.bg2}" fill-opacity=".92" stroke="${col}" stroke-width="4"/>`
      + `${text(disp, label, cx, cy + 12, size, col, "middle", 4)}</g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export async function renderBetCard(v: BetCardInput, lang: "fr" | "en"): Promise<Buffer> {
  return sharp(Buffer.from(betCardSvg(v, lang))).png({ compressionLevel: 9 }).toBuffer();
}
