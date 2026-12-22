import { instanceKey, type LootMethod, type LootResponse } from "./loot";

/**
 * Bilan rempli à la main (22/12/2026) : un officier note après coup qui a reçu quoi, quand personne n'avait l'addon.
 * Façon de donner un objet, telle que la fenêtre la propose ; elle donne la méthode, la réponse et le détail d'une ligne
 * de bilan, donc les mêmes règles de compte (lootSkipReason, lootCategory).
 */
export const LOOT_HOWS = ["bis", "upgrade", "ms", "os", "sr", "off", "transmo", "none"] as const;
export type LootHow = (typeof LOOT_HOWS)[number];
export const LOOT_HOW_LABEL: Record<LootHow, string> = {
  bis: "BiS", upgrade: "Upgrade", ms: "Jet MS", os: "Jet OS", sr: "Soft reserve", off: "Off-Spec", transmo: "Transmo", none: "Sans précision",
};

export function howToLoot(how: LootHow): { method?: LootMethod; response?: LootResponse; detail?: string } {
  switch (how) {
    case "bis": case "upgrade": case "off": case "transmo": return { method: "council", response: how };
    case "ms": return { method: "roll", detail: "MS" };
    case "os": return { method: "roll", detail: "OS" };
    case "sr": return { method: "sr" };
    case "none": return {};
  }
}

const HOW_WORDS: [RegExp, LootHow][] = [
  [/^bis$/, "bis"], [/^(up|upgrade|amelioration)$/, "upgrade"], [/^(jet )?(ms|main ?spec|spe 1)( roll)?( \d+)?$/, "ms"], [/^(jet )?(os|spe 2)( roll)?( \d+)?$/, "os"],
  [/^(sr|soft ?res(erve)?|reserve)$/, "sr"], [/^off( ?spec)?( \d+)?$/, "off"], [/^(transmo|tmog|transmog)( \d+)?$/, "transmo"],
];
const howOf = (s: string): LootHow | null => { const k = instanceKey(s); return HOW_WORDS.find(([re]) => re.test(k))?.[1] ?? null; };

export const MAX_LOOT_LINES = 200;
/** Une ligne collée : `a` et `b` sont le perso et l'objet, dans l'ordre écrit (le site reconnaît lequel est lequel). */
export interface LootLine {
  line: string; a: string; b: string; itemId: number | null; how: LootHow;
  /** Texte en trop, pas compris (« désenchanté », un second lien) : à montrer, jamais à ignorer en silence. */
  rest: string;
}

/**
 * Lignes « perso - objet - façon ». Séparateurs : tiret entre espaces, tabulation, flèche, point-virgule ; à défaut, le
 * premier deux-points. La virgule n'en est pas un (« Thunderfury, Blessed Blade… »). Un lien Wowhead ou un lien du jeu
 * donne le numéro de l'objet.
 */
export function parseLootLines(text: string): LootLine[] {
  const out: LootLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().slice(0, 300);
    if (!line) continue;
    if (out.length >= MAX_LOOT_LINES) break;
    let itemId: number | null = null, how: LootHow | null = null;
    let s = line.replace(/(?:\|cff[0-9a-f]{6})?\|Hitem:(\d+)[^|]*\|h.*?\|h(?:\|r)?/i, (_m, id: string) => { itemId = Number(id); return "\t"; })
      .replace(/https?:\/\/\S*?item[=/](\d+)\S*/i, (_m, id: string) => { itemId = Number(id); return "\t"; })
      .replace(/^\s*[-–—•*]\s+/, "");
    s = s.replace(/\s*\(([^()]*)\)\s*$/, (m, inner: string) => { const h = howOf(inner); if (!h) return m; how = h; return ""; });
    let parts = s.split(/\s+[-–—]+\s+|\s*(?:\t|→|=>|;)\s*/).map(p => p.replace(/^[-–—:\s]+|[-–—:\s]+$/g, "").trim()).filter(Boolean);
    if (!how && parts.length > (itemId === null ? 2 : 1)) { how = howOf(parts.at(-1)!); if (how) parts.pop(); }
    // « Greta: Objet » et « Greta: Objet - BiS » : la façon d'abord, puis le deux-points
    if (!how && itemId === null && parts.length === 2 && parts[0]!.includes(":")) { const h = howOf(parts[1]!); if (h) { how = h; parts.pop(); } }
    if (parts.length === 1 && itemId === null) {
      const i = parts[0]!.indexOf(":");
      if (i > 0) parts = [parts[0]!.slice(0, i).trim(), parts[0]!.slice(i + 1).trim()].filter(Boolean);
    }
    // Le lien était en premier (« lien - perso ») : l'objet est `a`, le perso `b`
    const linkFirst = itemId !== null && /^\s*(?:[-–—•*]\s+)?(?:\|c|\|H|https?:)/i.test(line);
    out.push(itemId !== null
      ? { line, a: linkFirst ? "" : parts[0] ?? "", b: linkFirst ? parts[0] ?? "" : "", itemId, how: how ?? "none", rest: parts.slice(1).join(" - ") }
      : { line, a: parts[0] ?? "", b: parts.slice(1).join(" - "), itemId, how: how ?? "none", rest: "" });
  }
  return out;
}

/** Distance d'édition, arrêtée au-delà de `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Le nom de la liste que ce texte désigne : le même (casse et ponctuation à part), sinon le seul qui commence ainsi ou à deux fautes près. */
export function closestName(text: string, names: readonly string[]): { index: number; exact: boolean } | null {
  const k = instanceKey(text);
  if (!k) return null;
  const keys = names.map(instanceKey);
  const same = keys.indexOf(k);
  if (same >= 0) return { index: same, exact: true };
  const starts = keys.flatMap((n, i) => (n.startsWith(k) ? [i] : []));
  if (starts.length === 1 && k.length >= 4) return { index: starts[0]!, exact: false };
  if (k.length < 6) return null;
  const near = keys.map((n, i) => ({ i, d: distance(k, n, 2) })).filter(x => x.d <= 2).sort((x, y) => x.d - y.d);
  return near.length && near[0]!.d !== near[1]?.d ? { index: near[0]!.i, exact: false } : null;
}
