import type { Role } from "./core";
import { bossKey } from "./prep";

/**
 * Plan des soins (addon 1.8.0, conception du 11/12/2026) : qui soigne quel tank, quel groupe, qui dissipe quoi, et une
 * consigne, pour tous les boss (plan de base) ou pour un boss (plan propre). Rangé à côté de la préparation du raid
 * (`raids.heals`), repris du dernier raid du même nom ; partagé par l'API, le site et l'export pour l'addon (lignes G et A).
 */

export const DISPELS = ["magic", "curse", "poison", "disease"] as const;
export type Dispel = (typeof DISPELS)[number];
export const DISPEL_LETTER: Record<Dispel, "m" | "c" | "p" | "d"> = { magic: "m", curse: "c", poison: "p", disease: "d" };

/** Ce que chaque classe peut dissiper (règles de Classic ; à corriger ici si Forever diffère). */
export const DISPELS_BY_CLASS: Record<string, Dispel[]> = {
  Priest: ["magic", "disease"],
  Paladin: ["magic", "poison", "disease"],
  Druid: ["curse", "poison"],
  Shaman: ["poison", "disease"],
  Mage: ["curse"],
};

export const HEAL_LIMITS = { plans: 30, lines: 24, tanks: 6, note: 120, groups: 8, templates: 20, guest: 40 } as const;

export interface HealLine {
  /** Perso du groupe… */
  characterId: string | null;
  /** …ou invité Discord sans compte : son nom d'inscription. */
  guest: string | null;
  /** Classe (dissipations possibles) ; celle de l'inscription pour un invité. */
  cls: string;
  /** Tanks qu'il soigne : clés de ligne (id de perso, ou « guest:<nom> »). */
  tanks: string[];
  /** Groupes du raid (1 à 8). */
  groups: number[];
  dispels: Dispel[];
  /** Consigne, 120 caractères au plus. */
  note: string;
  /** Ligne « Autres joueurs · dissipations seulement ». */
  dispelOnly: boolean;
}
export interface HealPlan {
  lines: HealLine[];
  /** Secondes ; posée par le serveur quand le contenu de CE plan change (règle du plus récent, plan par plan). */
  version: number;
}
export interface RaidHeals {
  /** Plan de base : tous les boss sans plan propre. */
  base: HealPlan;
  /** Plans propres, par nom de boss. */
  bosses: { name: string; plan: HealPlan }[];
  /** ISO : version de l'ensemble (conflit entre deux officiers). */
  updatedAt: string | null;
}
export const EMPTY_HEALS: RaidHeals = { base: { lines: [], version: 0 }, bosses: [], updatedAt: null };

/** Joueur qu'on peut placer dans le plan : perso de la compo, ou invité Discord. */
export interface HealPerson {
  key: string; characterId: string | null; guest: string | null; name: string; cls: string; spec: string;
  role: Role | null; group: number | null;
}
export interface Cover { n: number; absent: boolean }

export const lineKey = (l: Pick<HealLine, "characterId" | "guest">) => l.characterId ?? `guest:${l.guest ?? ""}`;
export const canDispel = (cls: string, d: Dispel) => (DISPELS_BY_CLASS[cls] ?? []).includes(d);

/** Plan d'un boss : son plan propre, sinon le plan de base. */
export function planFor(h: RaidHeals, boss: string | null): { plan: HealPlan; own: boolean } {
  const k = boss ? bossKey(boss) : "";
  const own = k ? h.bosses.find(b => bossKey(b.name) === k) : undefined;
  return own ? { plan: own.plan, own: true } : { plan: h.base, own: false };
}

/** Compte « Assignés » de chaque colonne : présents cochés, et si un absent y est coché. */
export function coverage(plan: HealPlan, present: Set<string>, tanks: string[], groups: number) {
  const cover = () => ({ n: 0, absent: false });
  const out = {
    tanks: Object.fromEntries(tanks.map(t => [t, cover()])) as Record<string, Cover>,
    groups: Object.fromEntries(Array.from({ length: groups }, (_, i) => [i + 1, cover()])) as Record<number, Cover>,
    dispels: Object.fromEntries(DISPELS.map(d => [d, cover()])) as Record<Dispel, Cover>,
  };
  const mark = (c: Cover, here: boolean) => { if (here) c.n++; else c.absent = true; };
  for (const l of plan.lines) {
    const here = present.has(lineKey(l));
    for (const t of l.tanks) mark(out.tanks[t] ??= cover(), here);
    for (const g of l.groups) mark(out.groups[g] ??= cover(), here);
    for (const d of l.dispels) mark(out.dispels[d], here);
  }
  return out;
}

/** Joueurs du plan qui ne sont pas là ce soir. */
export const absentKeys = (plan: HealPlan, present: Set<string>) => plan.lines.map(lineKey).filter(k => !present.has(k));

/**
 * « Remplir d'après la compo » : une proposition que le chef corrige. Prêtres et paladins sur les tanks (deux par tank
 * tant qu'il y en a), druides et chamans répartis sur les groupes (avec les prêtres et paladins en trop), puis chaque
 * type de dissipation au soigneur le moins chargé qui le peut.
 */
export function fillFromCompo(people: HealPerson[], tanks: string[], groups: number): HealLine[] {
  const healers = people.filter(p => p.role === "Heal");
  const lines = new Map(healers.map(p => [p.key, { characterId: p.characterId, guest: p.guest, cls: p.cls, tanks: [] as string[], groups: [] as number[], dispels: [] as Dispel[], note: "", dispelOnly: false }]));
  const onTanks = healers.filter(p => p.cls === "Priest" || p.cls === "Paladin");
  const onGroups = healers.filter(p => !(p.cls === "Priest" || p.cls === "Paladin"));
  onTanks.forEach((p, i) => {
    if (tanks.length && i < tanks.length * 2) lines.get(p.key)!.tanks.push(tanks[i % tanks.length]!);
    else onGroups.push(p);
  });
  if (onGroups.length && groups > 0) {
    // Chaque groupe a quelqu'un ; ceux qui restent prennent le groupe le moins couvert
    const load = new Map<number, number>();
    for (let g = 1; g <= groups; g++) { lines.get(onGroups[(g - 1) % onGroups.length]!.key)!.groups.push(g); load.set(g, 1); }
    for (const p of onGroups.slice(groups)) {
      const g = [...load.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0])[0]![0];
      lines.get(p.key)!.groups.push(g);
      load.set(g, load.get(g)! + 1);
    }
  }
  const all = [...lines.values()];
  for (const d of DISPELS) {
    const able = all.filter(l => canDispel(l.cls, d));
    if (!able.length) continue;
    const pick = able.reduce((a, b) => (b.dispels.length < a.dispels.length ? b : a));
    pick.dispels.push(d);
  }
  return all;
}

function cleanLine(l: HealLine): HealLine | null {
  const guest = l.characterId ? null : (l.guest ?? "").trim().slice(0, HEAL_LIMITS.guest) || null;
  if (!l.characterId && !guest) return null;
  const groups = [...new Set(l.groups.filter(g => Number.isInteger(g) && g >= 1 && g <= HEAL_LIMITS.groups))].sort((a, b) => a - b);
  return {
    characterId: l.characterId, guest, cls: l.cls,
    tanks: [...new Set(l.tanks)].slice(0, HEAL_LIMITS.tanks),
    groups,
    dispels: DISPELS.filter(d => l.dispels.includes(d) && canDispel(l.cls, d)),
    note: l.note.slice(0, HEAL_LIMITS.note),
    dispelOnly: !!l.dispelOnly,
  };
}
function cleanPlan(p: HealPlan): HealPlan {
  const seen = new Set<string>();
  const lines: HealLine[] = [];
  for (const raw of p.lines) {
    const l = cleanLine(raw);
    if (!l || seen.has(lineKey(l)) || lines.length >= HEAL_LIMITS.lines) continue;
    seen.add(lineKey(l));
    lines.push(l);
  }
  return { lines, version: p.version };
}

/** Bornes et nettoyage : doublons, dissipations impossibles, groupes hors 1–8, consigne tronquée. */
export function sanitizeHeals(h: RaidHeals): RaidHeals {
  const seen = new Set<string>();
  const bosses: RaidHeals["bosses"] = [];
  for (const b of h.bosses) {
    const name = b.name.trim();
    const k = bossKey(name);
    if (!k || seen.has(k) || bosses.length >= HEAL_LIMITS.plans) continue;
    seen.add(k);
    bosses.push({ name, plan: cleanPlan(b.plan) });
  }
  return { base: cleanPlan(h.base), bosses, updatedAt: h.updatedAt };
}

/** Contenu d'un plan, indépendant de l'ordre des clés (Postgres range celles d'un jsonb à sa façon). */
const content = (p: HealPlan) => JSON.stringify(p.lines.map(l => [l.characterId, l.guest, l.cls, l.tanks, l.groups, l.dispels, l.note, l.dispelOnly]));
const sameLines = (a: HealPlan | undefined, b: HealPlan) => !!a && content(a) === content(b);

/** Versions posées par le serveur : un plan inchangé garde la sienne, un plan changé ou nouveau prend `now`. */
export function stampVersions(prev: RaidHeals, next: RaidHeals, now: number): RaidHeals {
  const before = new Map(prev.bosses.map(b => [bossKey(b.name), b.plan]));
  const stamp = (old: HealPlan | undefined, p: HealPlan): HealPlan => ({ lines: p.lines, version: sameLines(old, p) ? old!.version : now });
  return {
    base: stamp(prev.base, next.base),
    bosses: next.bosses.map(b => ({ name: b.name, plan: stamp(before.get(bossKey(b.name)), b.plan) })),
    updatedAt: next.updatedAt,
  };
}
