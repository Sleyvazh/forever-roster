/**
 * Plan de salle d'un boss (Journal de raid, addon 1.12.0) : des positions marquées par les marqueurs de raid du jeu, chacune
 * avec un nom, un rôle et des persos. Rangé avec le raid (`raids.plans`), un plan par boss du Journal ; partagé par l'API,
 * le site et l'export pour l'addon (lignes P et Q du bloc FRJ, rôle converti par PLAN_ROLE_LETTER).
 */

/** Plafonds du design : 8 positions par plan, nom de 24 caractères, 10 persos par position, 20 modèles par groupe. */
export const PLAN_LIMITS = { positions: 8, name: 24, characters: 10, templates: 20 } as const;

export const PLAN_ROLES = ["tank", "melee", "ranged", "heal", "all"] as const;
export type PlanRole = (typeof PLAN_ROLES)[number];
/** Lettre du rôle dans le bloc FRJ (ligne Q). */
export type PlanRoleLetter = "t" | "m" | "r" | "h" | "a";
export const PLAN_ROLE_LETTER: Record<PlanRole, PlanRoleLetter> = { tank: "t", melee: "m", ranged: "r", heal: "h", all: "a" };

/** Coordonnées du plan : entiers de 0 à 1000 dans le cadre carré de la salle. */
export const PLAN_SIZE = 1000;

export interface PlanPosition {
  /** Marqueur de raid du jeu, de 1 (étoile) à 8 (crâne) ; une seule fois par plan. */
  marker: number;
  name: string;
  role: PlanRole;
  x: number;
  y: number;
  characterIds: string[];
}
export interface BossPlan {
  /** Clé du Journal (« ony:onyxia »). */
  boss: string;
  positions: PlanPosition[];
  /** Secondes ; posée par le serveur quand le contenu de CE plan change (règle du plus récent, plan par plan). */
  version: number;
}
export interface RaidPlans {
  bosses: BossPlan[];
  /** ISO : version de l'ensemble (conflit entre deux officiers). */
  updatedAt: string | null;
}
export const EMPTY_PLANS: RaidPlans = { bosses: [], updatedAt: null };

/** Boss au plus dans les plans d'un raid (13 pour Hyjal Summit, de la marge pour un catalogue qui grandit). */
const MAX_BOSSES = 30;

const coord = (n: number) => (Number.isFinite(n) ? Math.min(PLAN_SIZE, Math.max(0, Math.round(n))) : PLAN_SIZE / 2);
const isRole = (r: string): r is PlanRole => (PLAN_ROLES as readonly string[]).includes(r);

/** Positions nettoyées : marqueurs de 1 à 8 sans doublon, 8 au plus, nom coupé, persos sans doublon, coordonnées bornées. */
export function sanitizePositions(list: PlanPosition[]): PlanPosition[] {
  const seen = new Set<number>();
  const out: PlanPosition[] = [];
  for (const p of list) {
    if (!Number.isInteger(p.marker) || p.marker < 1 || p.marker > 8 || seen.has(p.marker) || out.length >= PLAN_LIMITS.positions) continue;
    seen.add(p.marker);
    out.push({
      marker: p.marker,
      name: Array.from(String(p.name ?? "").trim()).slice(0, PLAN_LIMITS.name).join("").trim(),
      role: isRole(String(p.role)) ? p.role : "all",
      x: coord(p.x), y: coord(p.y),
      characterIds: [...new Set((p.characterIds ?? []).filter(id => typeof id === "string" && id))].slice(0, PLAN_LIMITS.characters),
    });
  }
  return out;
}

/** Bornes et nettoyage : un plan par boss (clé non vide), positions nettoyées. */
export function sanitizePlans(p: RaidPlans): RaidPlans {
  const seen = new Set<string>();
  const bosses: BossPlan[] = [];
  for (const b of p.bosses) {
    const boss = b.boss.trim();
    if (!boss || seen.has(boss) || bosses.length >= MAX_BOSSES) continue;
    seen.add(boss);
    bosses.push({ boss, positions: sanitizePositions(b.positions), version: Number.isFinite(b.version) ? b.version : 0 });
  }
  return { bosses, updatedAt: p.updatedAt };
}

/** Contenu d'un plan, indépendant de l'ordre des clés (Postgres range celles d'un jsonb à sa façon). */
const content = (b: BossPlan) => JSON.stringify(b.positions.map(p => [p.marker, p.name, p.role, p.x, p.y, p.characterIds]));

/** Versions posées par le serveur : un plan inchangé garde la sienne, un plan changé ou nouveau prend `now`. */
export function stampPlanVersions(prev: RaidPlans, next: RaidPlans, now: number): RaidPlans {
  const before = new Map(prev.bosses.map(b => [b.boss, b]));
  return {
    bosses: next.bosses.map(b => {
      const old = before.get(b.boss);
      return { boss: b.boss, positions: b.positions, version: old && content(old) === content(b) ? old.version : now };
    }),
    updatedAt: next.updatedAt,
  };
}

/** Joueur de la compo pour « Remplir d'après la compo ». */
export interface PlanPerson { characterId: string; role: "tank" | "heal" | "dps" | null; dps: "melee" | "ranged" | "caster" | null }

const roleOf = (p: PlanPerson): PlanRole => {
  if (p.role === "tank") return "tank";
  if (p.role === "heal") return "heal";
  if (p.role === "dps" && p.dps === "melee") return "melee";
  if (p.role === "dps" && (p.dps === "ranged" || p.dps === "caster")) return "ranged";
  return "all";
};

/**
 * « Remplir d'après la compo » : une proposition que le chef corrige. Les persos du plan sont remplacés ; chacun va dans
 * la première position de son rôle qui a de la place (un lanceur de sorts en Distance), sinon dans la première position
 * « Tous » ; sans l'une ni l'autre, il n'est pas placé.
 */
export function fillPlanFromCompo(plan: BossPlan, people: PlanPerson[]): BossPlan {
  const positions = plan.positions.map(p => ({ ...p, characterIds: [] as string[] }));
  const placed = new Set<string>();
  for (const person of people) {
    if (placed.has(person.characterId)) continue;
    const role = roleOf(person);
    const room = (r: PlanRole) => positions.find(p => p.role === r && p.characterIds.length < PLAN_LIMITS.characters);
    const target = room(role) ?? (role === "all" ? undefined : room("all"));
    if (!target) continue;
    target.characterIds.push(person.characterId);
    placed.add(person.characterId);
  }
  return { ...plan, positions };
}

/**
 * « Copier vers… » : le plan du boss `from` (positions et joueurs, copie profonde) recopié sur les boss `targets` ; chaque
 * cible garde sa version (le serveur la change si le contenu change). Une cible égale à la source est ignorée ; sans
 * plan pour la source, rien ne change.
 */
export function copyPlan(plans: RaidPlans, from: string, targets: string[]): RaidPlans {
  const src = plans.bosses.find(b => b.boss === from);
  if (!src) return plans;
  let bosses = plans.bosses;
  for (const boss of targets) {
    if (boss === from) continue;
    const old = bosses.find(b => b.boss === boss);
    const copy: BossPlan = { boss, positions: structuredClone(src.positions), version: old?.version ?? 0 };
    bosses = old ? bosses.map(b => (b.boss === boss ? copy : b)) : [...bosses, copy];
  }
  return { ...plans, bosses };
}
