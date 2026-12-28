import { CLASSES, type ClassName } from "./core";

/**
 * Liste de réservations de Softres.it (28/12/2026) : l'export CSV du site, collé par un officier dans l'onglet Butin d'un raid.
 * Les colonnes sont lues par leur nom (« Item,ItemId,From,Name,Class,Spec,Note,Plus,Date », ou les noms affichés par la fenêtre
 * d'export, « Item ID », « Raider Name »…), dans n'importe quel ordre : Softres.it en a déjà changé.
 */
export interface SoftresRow { itemId: number; item: string; name: string; cls: ClassName | ""; spec: string; note: string }
export interface SoftresList {
  rows: SoftresRow[];
  /** Même joueur et même objet écrits plusieurs fois : gardés une fois. */
  duplicates: number;
  /** Lignes au-delà de SOFTRES_MAX_ROWS, pas gardées. */
  dropped: number;
  /** Lignes sans joueur ou sans numéro d'objet (10 au plus). */
  ignored: string[];
  /** Pourquoi rien n'est lisible : code destiné à Gargul ou à une WeakAura, ou texte qui n'est pas cet export. */
  problem: "code" | "format" | null;
}
export const SOFTRES_MAX_ROWS = 600;

const COLUMNS: Record<"itemId" | "item" | "name" | "cls" | "spec" | "note", string[]> = {
  itemId: ["itemid"], item: ["item", "itemname"], name: ["name", "raidername", "player", "playername", "character"],
  cls: ["class", "raiderclass"], spec: ["spec", "raiderspec"], note: ["note", "raidernote"],
};
const CLASS_OF = new Map((Object.keys(CLASSES) as ClassName[]).map(c => [c.toLowerCase(), c]));
/** Séparateurs de l'export pour l'addon et retours à la ligne : jamais gardés. */
const tidy = (s: string | undefined, max: number) => (s ?? "").replace(/[;:,|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Lignes d'un CSV : guillemets, guillemets doublés, retours à la ligne entre guillemets ; séparateur deviné sur la première ligne. */
function csv(text: string): string[][] {
  const head = text.slice(0, text.search(/\r?\n|$/)), sep = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0]!;
  const out: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const endRow = () => { row.push(cell); cell = ""; if (row.some(c => c.trim())) out.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  endRow();
  return out;
}

export function parseSoftres(input: string): SoftresList {
  const out: SoftresList = { rows: [], duplicates: 0, dropped: 0, ignored: [], problem: null };
  const text = input.replace(/^\uFEFF/, "").trim();
  if (!text) return out;
  const [head = [], ...lines] = csv(text);
  const names = head.map(h => h.toLowerCase().replace(/[^a-z]/g, ""));
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, list]) => [k, names.findIndex(n => list.includes(n))])) as Record<keyof typeof COLUMNS, number>;
  if (at.itemId < 0 || at.name < 0) return { ...out, problem: /^[A-Za-z0-9+/=_-]{40,}$/.test(text.replace(/\s+/g, "")) || text.startsWith("{") ? "code" : "format" };
  const seen = new Set<string>();
  for (const l of lines) {
    const itemId = Number((l[at.itemId] ?? "").trim()), name = tidy((l[at.name] ?? "").replace(/-.*$/s, ""), 48); // « Greta-Royaume » : le jeu n'a pas de tiret dans un nom
    if (!Number.isInteger(itemId) || itemId < 1 || itemId > 2_000_000_000 || !/\p{L}/u.test(name)) { if (out.ignored.length < 10) out.ignored.push(l.join(", ").slice(0, 120)); continue; }
    const key = `${name.toLowerCase()}:${itemId}`;
    if (seen.has(key)) { out.duplicates++; continue; }
    seen.add(key);
    if (out.rows.length >= SOFTRES_MAX_ROWS) { out.dropped++; continue; }
    out.rows.push({ itemId, item: (l[at.item] ?? "").trim().slice(0, 120), name, cls: CLASS_OF.get((l[at.cls] ?? "").trim().toLowerCase()) ?? "", spec: tidy(l[at.spec], 40), note: (l[at.note] ?? "").replace(/\s+/g, " ").trim().slice(0, 120) });
  }
  return out;
}
