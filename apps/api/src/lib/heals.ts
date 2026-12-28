import { bossKey, EMPTY_HEALS, groupInComp, knownBosses, specDef, type GroupExportHeals, type HealPerson, type RaidHeals, type RaidPrep } from "@forever/game-data";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { characters, groupCharacters, raidSignups, type RaidSlot } from "../db/schema";
import { groupNames } from "./prep";

/**
 * Plan des soins (addon 1.8.0) : qui on peut placer dans le plan (compo du raid, sinon les inscrits qui viennent), droits,
 * et export pour l'addon (lignes G et A, raids de la soirée seulement).
 */

type Raid = { id: string; groupId: string; createdBy: string | null; slots: RaidSlot[] };
const COMING = ["present", "late", "tentative"] as const;

export const canEditHeals = (role: string, raid: { createdBy: string | null }, userId: string) => role !== "member" || raid.createdBy === userId;

/** Joueurs à placer : la compo (persos et invités Discord, dans l'ordre des groupes), sinon les inscrits qui viennent. */
export async function healPeople(db: Db, raid: Raid): Promise<{ people: HealPerson[]; tanks: string[] }> {
  const signups = await db.select({ id: raidSignups.id, characterId: raidSignups.characterId, displayName: raidSignups.displayName, cls: raidSignups.cls, spec: raidSignups.spec, status: raidSignups.status })
    .from(raidSignups).where(eq(raidSignups.raidId, raid.id));
  const slots = [...raid.slots].sort((a, b) => a.group - b.group || a.pos - b.pos);
  const fromSlots = slots.length > 0;
  const wanted = fromSlots
    ? slots.map(s => ({ group: s.group as number | null, characterId: s.characterId ?? signups.find(x => x.id === s.signupId)?.characterId ?? null, signup: s.signupId ? signups.find(x => x.id === s.signupId) : signups.find(x => x.characterId && x.characterId === s.characterId) }))
    : signups.filter(s => (COMING as readonly string[]).includes(s.status)).map(s => ({ group: null as number | null, characterId: s.characterId, signup: s }));
  const ids = [...new Set(wanted.map(w => w.characterId).filter((x): x is string => !!x))];
  // Seulement les persos encore rangés dans le groupe (comme l'onglet Compo)
  const chars = ids.length ? await db.select({ id: characters.id, name: characters.name, cls: characters.cls, spec1: characters.spec1 }).from(characters)
    .innerJoin(groupCharacters, and(eq(groupCharacters.characterId, characters.id), eq(groupCharacters.groupId, raid.groupId)))
    .where(inArray(characters.id, ids)) : [];
  const byId = new Map(chars.map(c => [c.id, c]));
  const people: HealPerson[] = [];
  const seen = new Set<string>();
  for (const w of wanted) {
    const c = w.characterId ? byId.get(w.characterId) : undefined;
    const guest = !c && w.signup && !w.signup.characterId ? w.signup.displayName.trim().slice(0, 40) : null;
    if (!c && !guest) continue;
    const key = c ? c.id : `guest:${guest}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cls = (c ? c.cls : w.signup?.cls) || w.signup?.cls || "";
    const spec = (w.signup?.spec || (c ? c.spec1 : "")) ?? "";
    people.push({ key, characterId: c ? c.id : null, guest, name: c ? c.name : guest!, cls, spec, role: specDef(cls, spec)?.role ?? null, group: w.group });
  }
  return { people, tanks: people.filter(p => p.role === "Tank").map(p => p.key) };
}

/** Lignes (et tanks) dont le perso a quitté le groupe : retirées, comme les persos des fiches de boss. */
export function withoutStrangers(h: RaidHeals, inGroup: Set<string>): RaidHeals {
  const ok = (key: string) => key.startsWith("guest:") || inGroup.has(key);
  const plan = (p: RaidHeals["base"]) => ({ version: p.version, lines: p.lines.filter(l => !l.characterId || inGroup.has(l.characterId)).map(l => ({ ...l, tanks: l.tanks.filter(ok) })) });
  return { base: plan(h.base), bosses: h.bosses.map(b => ({ name: b.name, plan: plan(b.plan) })), updatedAt: h.updatedAt };
}

const isEmpty = (h: RaidHeals) => !h.base.lines.length && !h.bosses.some(b => b.plan.lines.length);

/** Fenêtre d'export : raids de la soirée (de 12 h avant à 24 h après maintenant). */
export const HEAL_EXPORT_BEFORE_MS = 12 * 3600e3;
export const HEAL_EXPORT_AFTER_MS = 24 * 3600e3;

/** Plans des soins à envoyer à l'addon (prénoms en jeu, groupes aux numéros du jeu), par raid ; seulement les raids de la fenêtre et non vides. */
export async function exportHeals(db: Db, groupId: string, rows: { id: string; scheduledAt: Date | null; size: number; comps: number; heals: RaidHeals; prep: RaidPrep }[], now: Date): Promise<Map<string, GroupExportHeals>> {
  const out = new Map<string, GroupExportHeals>();
  const inWindow = rows.filter(r => r.scheduledAt && r.scheduledAt.getTime() >= now.getTime() - HEAL_EXPORT_BEFORE_MS
    && r.scheduledAt.getTime() <= now.getTime() + HEAL_EXPORT_AFTER_MS && !isEmpty(r.heals ?? EMPTY_HEALS));
  if (!inWindow.length) return out;
  const { byId } = await groupNames(db, groupId);
  const nameOf = (key: string) => (key.startsWith("guest:") ? key.slice(6) : byId.get(key) ?? "");
  for (const r of inWindow) {
    const h = withoutStrangers(r.heals, new Set(byId.keys()));
    const sheets = [...knownBosses(r.prep.instance), ...r.prep.bosses];
    const plan = (n: number, boss: string, p: RaidHeals["base"]) => {
      const sheet = boss ? sheets.find(s => bossKey(s.name) === bossKey(boss)) : undefined;
      return {
        n, boss, encounterId: sheet?.encounterId ?? null, npcIds: sheet?.npcIds ?? [], version: p.version,
        lines: p.lines.map(l => ({ name: l.characterId ? byId.get(l.characterId) ?? "" : l.guest ?? "", tanks: l.tanks.map(nameOf).filter(Boolean), groups: [...new Set(l.groups.map(g => groupInComp(g, r)))], dispels: l.dispels, dispelOnly: l.dispelOnly, note: l.note }))
          .filter(l => l.name),
      };
    };
    out.set(r.id, { plans: [plan(0, "", h.base), ...h.bosses.map((b, i) => plan(i + 1, b.name, b.plan))] });
  }
  return out;
}
