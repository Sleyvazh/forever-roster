import { CLASS_ID, type ItemDetails } from "@forever/game-data";
import type { DetailTables, ItemRow } from "./extract";

/**
 * Calcul des infobulles à l'import. Le client ne stocke pas « +5 Agilité » : il stocke une part
 * (sur 10 000) d'un budget qui dépend du niveau d'objet, de la qualité et de l'emplacement
 * (RandPropPoints). L'armure et les dégâts des armes viennent de barèmes par niveau d'objet.
 * Formules vérifiées sur des objets connus (Serpent's Shoulders : 68 armure, +5 Agilité ;
 * Arcanite Reaper : 153-256 ; Nightfall : 187-282).
 */

type Row = Record<string, string>;
const I = (s: string | undefined) => { const n = Number.parseInt(s ?? "", 10); return Number.isFinite(n) ? n : 0; };
const F = (s: string | undefined) => { const n = Number.parseFloat(s ?? ""); return Number.isFinite(n) ? n : 0; };

/** Données brutes d'un objet, lues dans les tables ou dans le cache du client. */
export interface RawItem {
  itemLevel: number; quality: number; inventoryType: number; classId: number; subclassId: number;
  bonding: number; maxCount: number; sellPrice: number; delay: number; variance: number; itemSet: number;
  /** [type, part du budget sur 10 000] */
  stats: [number, number][];
  /** Module BiS : rang JcJ requis (valeur du jeu : rang + 4), réputation requise, masque des races (-1 : toutes). */
  pvpRank?: number; minFaction?: number; minReputation?: number; races?: number;
  /** Masque des classes (-1 : toutes) et drapeaux d'arme de lanceur (ItemSparse.Flags_4). */
  classes?: number; flags4?: number;
}

export function rawFromSparse(s: Row): Omit<RawItem, "classId" | "subclassId" | "inventoryType"> & { inventoryType: number } {
  const stats: [number, number][] = [];
  for (let k = 0; k < 10; k++) {
    const t = I(s[`StatModifier_bonusStat_${k}`]), a = I(s[`StatPercentEditor_${k}`]);
    if (t > 0 && a) stats.push([t, a]);
  }
  return {
    itemLevel: I(s.ItemLevel), quality: I(s.OverallQualityID), inventoryType: I(s.InventoryType),
    bonding: I(s.Bonding), maxCount: I(s.MaxCount), sellPrice: I(s.SellPrice), delay: I(s.ItemDelay), variance: F(s.DmgVariance),
    itemSet: I(s.ItemSet), stats,
    pvpRank: I(s.RequiredPVPRank), minFaction: I(s.MinFactionID), minReputation: I(s.MinReputation),
    races: s.AllowableRace_0 === undefined || s.AllowableRace_0 === "" ? -1 : I(s.AllowableRace_0),
    classes: s.AllowableClass === undefined || s.AllowableClass === "" ? -1 : I(s.AllowableClass), flags4: I(s.Flags_4),
  };
}

/** Barèmes du jeu (tables RandPropPoints, ItemArmor*, ArmorLocation, ItemDamage*). */
export interface Scales {
  budget: Map<number, Row>; armorTotal: Map<number, Row>; armorQuality: Map<number, Row>; armorLocation: Map<number, Row>;
  shield: Map<number, Row>; oneHand: Map<number, Row>; twoHand: Map<number, Row>;
  /** Armes à distance : arcs, arbalètes et fusils ; armes de jet ; baguettes. */
  ranged: Map<number, Row>; thrown: Map<number, Row>; wand: Map<number, Row>;
}
export function buildScales(t: { RandPropPoints?: Row[]; ItemArmorTotal?: Row[]; ItemArmorQuality?: Row[]; ArmorLocation?: Row[]; ItemArmorShield?: Row[]; ItemDamageOneHand?: Row[]; ItemDamageTwoHand?: Row[]; ItemDamageRanged?: Row[]; ItemDamageThrown?: Row[]; ItemDamageWand?: Row[] }): Scales {
  const by = (rows: Row[] | undefined, key: string) => new Map((rows ?? []).map(r => [I(r[key]), r]));
  return {
    budget: by(t.RandPropPoints, "ID"), armorTotal: by(t.ItemArmorTotal, "ItemLevel"), armorQuality: by(t.ItemArmorQuality, "ID"),
    armorLocation: by(t.ArmorLocation, "ID"), shield: by(t.ItemArmorShield, "ItemLevel"),
    oneHand: by(t.ItemDamageOneHand, "ItemLevel"), twoHand: by(t.ItemDamageTwoHand, "ItemLevel"),
    ranged: by(t.ItemDamageRanged, "ItemLevel"), thrown: by(t.ItemDamageThrown, "ItemLevel"), wand: by(t.ItemDamageWand, "ItemLevel"),
  };
}

/** Masque de toutes les classes de Forever : un objet permis à toutes n'est pas restreint. */
const ALL_CLASSES = Object.values(CLASS_ID).reduce((m, id) => m | (1 << (id - 1)), 0);

/** Colonne du budget selon l'emplacement (0 : tête, torse, jambes, deux mains ; 1 : épaules, taille, pieds, mains, bijou ; …). */
const BUDGET_SLOT: Record<number, number> = {
  1: 0, 5: 0, 20: 0, 7: 0, 17: 0, 3: 1, 6: 1, 8: 1, 10: 1, 12: 1,
  2: 2, 9: 2, 11: 2, 16: 2, 23: 2, 14: 2, 13: 3, 21: 3, 22: 3, 15: 4, 25: 4, 26: 4, 28: 4,
};
const budgetColumn = (q: number) => (q >= 4 ? "EpicF" : q === 3 ? "SuperiorF" : "GoodF");
const ARMOR_COLUMN: Record<number, [string, string]> = { 1: ["Cloth", "Clothmodifier"], 2: ["Leather", "Leathermodifier"], 3: ["Mail", "Chainmodifier"], 4: ["Plate", "Platemodifier"] };
const ARMOR = 4, WEAPON = 2, SHIELD = 6;
/**
 * Armes de lanceur (drapeaux d'ItemSparse.Flags_4, relevés par WowSims Forever) : le jeu leur ajoute une puissance des sorts, ou
 * des soins et un tiers en dégâts, qu'aucune ligne de caractéristique n'écrit, et baisse leurs dégâts.
 */
const REDUCED_CASTER_DPS = 0x100, CASTER_SPELL_POWER = 0x200, CASTER_HEALING_POWER = 0x400;
const CASTER_DPS_SHARE = { oneHand: 2 / 3, twoHand: 29 / 39 };
const SPELL_POWER = 45, HEALING = 41, SPELL_DAMAGE = 42;
/** Barème de dégâts d'une arme : par emplacement, et par type pour les armes à distance. */
const RANGED_TABLE: Record<number, "ranged" | "thrown" | "wand"> = { 2: "ranged", 3: "ranged", 18: "ranged", 16: "thrown", 19: "wand" };
const weaponTable = (inv: number, subclassId: number) =>
  inv === 17 ? "twoHand" as const : [13, 21, 22].includes(inv) ? "oneHand" as const : [15, 25, 26].includes(inv) ? RANGED_TABLE[subclassId] ?? null : null;

export function computeDetails(raw: RawItem, sc: Scales): ItemDetails {
  const d: ItemDetails = {};
  if (raw.bonding) d.bond = raw.bonding;
  if (raw.maxCount === 1) d.unique = true;
  if (raw.sellPrice > 0) d.sell = raw.sellPrice;
  // Module BiS : rang JcJ (le jeu range les rangs 1 à 14 de 5 à 18), réputation, races autorisées si restreintes
  if ((raw.pvpRank ?? 0) > 4) d.pvpRank = Math.min(14, raw.pvpRank! - 4);
  if ((raw.minFaction ?? 0) > 0) d.rep = { factionId: raw.minFaction!, standing: Math.max(0, Math.min(7, raw.minReputation ?? 0)) };
  if (raw.races !== undefined && raw.races !== -1 && raw.races !== 0) d.races = raw.races;
  if (raw.classes !== undefined && raw.classes > 0 && (raw.classes & ALL_CLASSES) !== ALL_CLASSES) d.classes = raw.classes & ALL_CLASSES;
  const q = Math.min(raw.quality, 6);
  const inv = raw.inventoryType === 20 ? 5 : raw.inventoryType; // robe = torse

  // Caractéristiques
  const slot = BUDGET_SLOT[raw.inventoryType];
  const b = sc.budget.get(raw.itemLevel);
  if (raw.stats.length && b && slot !== undefined) {
    const points = F(b[`${budgetColumn(q)}_${slot}`]);
    const stats = raw.stats.map(([t, a]) => [t, Math.round((a * points) / 10000)] as [number, number]).filter(([, v]) => v !== 0);
    if (stats.length) d.stats = stats;
  }
  const flags = raw.classId === WEAPON ? raw.flags4 ?? 0 : 0;
  if (b && flags & (CASTER_SPELL_POWER | CASTER_HEALING_POWER)) {
    const budget = F(b[`${budgetColumn(q)}_0`]);
    const add = (type: number, v: number) => {
      const stats = d.stats ??= [], cur = stats.find(([t]) => t === type);
      if (cur) cur[1] += v; else stats.push([type, v]);
    };
    if (flags & CASTER_HEALING_POWER) { const heal = Math.floor(budget * 3.76); add(HEALING, heal); add(SPELL_DAMAGE, Math.floor(heal / 3)); }
    else add(SPELL_POWER, Math.floor(budget * 2));
  }

  // Armure
  if (raw.classId === ARMOR) {
    let armor = 0;
    const col = ARMOR_COLUMN[raw.subclassId];
    if (col) {
      const total = F(sc.armorTotal.get(raw.itemLevel)?.[col[0]]);
      const loc = F(sc.armorLocation.get(inv)?.[col[1]]);
      const qual = F(sc.armorQuality.get(raw.itemLevel)?.[`Qualitymod_${q}`]);
      armor = Math.round(total * loc * qual);
    } else if (raw.subclassId === SHIELD) {
      armor = I(sc.shield.get(raw.itemLevel)?.[`Quality_${q}`]);
    }
    if (armor > 0) d.armor = armor;
  }

  // Armes
  if (raw.classId === WEAPON && raw.delay > 0) {
    const table = weaponTable(inv, raw.subclassId);
    const share = flags & REDUCED_CASTER_DPS && (table === "oneHand" || table === "twoHand") ? CASTER_DPS_SHARE[table] : 1;
    const dps = table ? F(sc[table].get(raw.itemLevel)?.[`Quality_${q}`]) * share : 0;
    const speed = raw.delay / 1000;
    if (dps > 0) {
      const v = raw.variance;
      d.dmg = { min: Math.floor(dps * speed * (1 - v / 2)), max: Math.floor(dps * speed * (1 + v / 2) + 0.5), speed, dps: Math.round(dps * 10) / 10 };
    }
  }
  return d;
}

/* ---------- Effets (sorts) et sets ---------- */

export interface SpellTexts { describe(spellId: number): string | null }

/**
 * Descriptions de sorts avec leurs valeurs : $s1 / $m1 (points de l'effet 1), $t1 (période), $x1 (cibles), $d (durée),
 * $lsingulier:pluriel; et $gil:elle;. Ce qui ne peut pas être calculé est retiré proprement.
 */
export function buildSpellTexts(t: { Spell?: Row[]; SpellEffect?: Row[]; SpellMisc?: Row[]; SpellDuration?: Row[] }): SpellTexts {
  const desc = new Map((t.Spell ?? []).map(r => [I(r.ID), r.Description_lang ?? ""]));
  const effects = new Map<number, Map<number, Row>>();
  for (const e of t.SpellEffect ?? []) {
    const sid = I(e.SpellID);
    if (I(e.DifficultyID)) continue;
    (effects.get(sid) ?? effects.set(sid, new Map()).get(sid)!).set(I(e.EffectIndex), e);
  }
  const durationById = new Map((t.SpellDuration ?? []).map(r => [I(r.ID), I(r.Duration)]));
  const durationOf = new Map((t.SpellMisc ?? []).map(r => [I(r.SpellID), durationById.get(I(r.DurationIndex)) ?? 0]));
  const fmtDuration = (ms: number) => {
    const s = Math.round(ms / 1000);
    if (s >= 3600 && s % 3600 === 0) return `${s / 3600} h`;
    if (s >= 60 && s % 60 === 0) return `${s / 60} min`;
    return `${s} s`;
  };

  function resolve(text: string, sid: number, depth = 0): string {
    const eff = effects.get(sid);
    const val = (n: number) => { const e = eff?.get(n - 1); return e ? Math.abs(Math.round(F(e.EffectBasePointsF))) : null; };
    const num = (x: number, decimals?: string) => {
      const d = decimals ? Number(decimals) : Number.isInteger(x) ? 0 : 1;
      return x.toFixed(d).replace(/\.0+$/, "");
    };
    let out = text
      // Expressions : ${$s1/10}.1 → valeur calculée, avec le nombre de décimales demandé
      .replace(/\$\{([^}]*)\}(?:\.(\d))?/g, (_m, expr: string, dec?: string) => {
        const e = expr.replace(/\$[sSmM](\d)/g, (_x, n: string) => String(val(Number(n)) ?? "NaN"));
        const v = evaluate(e);
        return v === null ? "" : num(v, dec);
      })
      // $/10;s1 → points divisés par 10
      .replace(/\$\/(\d+);(\d*)[sSmM](\d)/g, (_m, div: string, other: string, n: string) => {
        if (other) return "";
        const v = val(Number(n)); return v === null ? "" : num(v / Number(div));
      })
      // « pendant $d » sans durée connue : on retire toute la tournure
      .replace(/\s+(?:for|over)\s+\$[dD]\b/g, m => (durationOf.get(sid) ? m : ""))
      // Référence à un autre sort : $12345s1
      .replace(/\$(\d+)([sSmMdtxo])(\d?)/g, (_m, id: string, k: string, n: string) => depth ? "" : resolve(`$${k}${n}`, Number(id), 1))
      .replace(/\$[sSmM](\d)/g, (_m, n: string) => String(val(Number(n)) ?? ""))
      .replace(/\$[tT](\d)/g, (_m, n: string) => { const p = I(eff?.get(Number(n) - 1)?.EffectAuraPeriod); return p ? String(p / 1000) : ""; })
      .replace(/\$[xX](\d)/g, (_m, n: string) => String(I(eff?.get(Number(n) - 1)?.EffectChainTargets) || ""))
      .replace(/\$[oO](\d)/g, (_m, n: string) => {
        const e = eff?.get(Number(n) - 1); const p = I(e?.EffectAuraPeriod), dur = durationOf.get(sid) ?? 0;
        return e && p && dur ? String(Math.abs(Math.round(F(e.EffectBasePointsF))) * Math.floor(dur / p)) : "";
      })
      .replace(/\$[dD]\b/g, () => { const ms = durationOf.get(sid); return ms && ms > 0 ? fmtDuration(ms) : ""; })
      .replace(/\$[lL]([^:;]*):([^;]*);/g, (_m, one: string, many: string) => many || one)
      .replace(/\$[gG]([^:;]*):([^;]*);/g, (_m, a: string) => a)
      .replace(/\$\{[^}]*\}/g, "")
      .replace(/\$[a-zA-Z]+\d*/g, "");
    out = out.replace(/\s+([.,])/g, "$1").replace(/\s{2,}/g, " ").trim();
    return out;
  }
  return { describe: sid => { const d = desc.get(sid); return d ? resolve(d, sid) : null; } };
}

/** Effets d'objets (ItemEffect par ItemXItemEffect) : Utiliser, Équipé, Chances quand vous touchez. */
export function itemEffects(t: { ItemEffect?: Row[]; ItemXItemEffect?: Row[] }, spells: SpellTexts) {
  const effect = new Map((t.ItemEffect ?? []).map(r => [I(r.ID), r]));
  const out = new Map<number, { trigger: number; text: string }[]>();
  for (const x of t.ItemXItemEffect ?? []) {
    const e = effect.get(I(x.ItemEffectID));
    const trigger = I(e?.TriggerType);
    if (!e || trigger > 2) continue; // 6 : « apprendre » (patrons), traité ailleurs
    const text = spells.describe(I(e.SpellID));
    if (!text) continue;
    const item = I(x.ItemID);
    (out.get(item) ?? out.set(item, []).get(item)!).push({ trigger, text });
  }
  return out;
}

/** Sets : nom, pièces (noms résolus plus tard) et bonus par nombre de pièces. */
export function itemSets(t: { ItemSet?: Row[]; ItemSetSpell?: Row[] }, spells: SpellTexts) {
  const bonuses = new Map<number, { n: number; text: string }[]>();
  for (const r of t.ItemSetSpell ?? []) {
    const text = spells.describe(I(r.SpellID));
    if (!text) continue;
    const id = I(r.ItemSetID);
    (bonuses.get(id) ?? bonuses.set(id, []).get(id)!).push({ n: I(r.Threshold), text });
  }
  const sets = new Map<number, { name: string; itemIds: number[]; bonuses: { n: number; text: string }[] }>();
  for (const r of t.ItemSet ?? []) {
    const itemIds = Array.from({ length: 17 }, (_, k) => I(r[`ItemID_${k}`])).filter(Boolean);
    sets.set(I(r.ID), { name: r.Name_lang ?? "", itemIds, bonuses: (bonuses.get(I(r.ID)) ?? []).sort((a, b) => a.n - b.n) });
  }
  return sets;
}

/** Petit évaluateur arithmétique (+ - * / parenthèses) : jamais d'eval sur des données externes. */
export function evaluate(expr: string): number | null {
  const src = expr.replace(/\s+/g, "");
  if (!/^[0-9.+\-*/()]+$/.test(src)) return null;
  let i = 0;
  const peek = () => src[i];
  const factor = (): number => {
    if (peek() === "-") { i++; return -factor(); }
    if (peek() === "(") { i++; const v = sum(); if (src[i++] !== ")") throw new Error(); return v; }
    const m = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (!m) throw new Error();
    i += m[0].length; return Number(m[0]);
  };
  const product = (): number => {
    let v = factor();
    while (peek() === "*" || peek() === "/") { const op = src[i++]; const r = factor(); v = op === "*" ? v * r : v / r; }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (peek() === "+" || peek() === "-") { const op = src[i++]; const r = product(); v = op === "+" ? v + r : v - r; }
    return v;
  };
  try { const v = sum(); return i === src.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

/**
 * Calcule l'infobulle de chaque objet (stats, armure, dégâts, effets, set) à partir des données brutes.
 * Les noms des pièces de set sont pris dans la liste finale des objets.
 */
export function addDetails(items: ItemRow[], t: DetailTables & { ItemEffect?: Row[]; ItemXItemEffect?: Row[]; SpellEffect?: Row[]; Faction?: Row[] }) {
  const factionName = new Map((t.Faction ?? []).map(r => [I(r.ID), r.Name_lang ?? ""]));
  const scales = buildScales(t);
  const spells = buildSpellTexts(t);
  const effects = itemEffects(t, spells);
  const sets = itemSets(t, spells);
  const nameOf = new Map(items.map(i => [i.id, i.name]));
  for (const it of items) {
    const d: ItemDetails = it.raw ? computeDetails(it.raw, scales) : {};
    if (d.rep) { const n = factionName.get(d.rep.factionId); if (n) d.rep.name = n; }
    const fx = effects.get(it.id);
    if (fx?.length) d.effects = fx;
    const set = it.raw?.itemSet ? sets.get(it.raw.itemSet) : undefined;
    if (set) d.set = { id: it.raw!.itemSet, name: set.name, items: set.itemIds.map(id => nameOf.get(id)).filter((n): n is string => !!n), bonuses: set.bonuses };
    it.details = d;
  }
}

/** Noms des icônes (listfile communautaire : « 135039;interface/icons/inv_shoulder_08.blp »), lus au fil du téléchargement. */
export async function iconNames(fileIds: Set<number>, lines: AsyncIterable<string>): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for await (const line of lines) {
    const i = line.indexOf(";");
    if (i < 0) continue;
    const id = Number(line.slice(0, i));
    if (!fileIds.has(id)) continue;
    const m = /interface\/icons\/([a-z0-9_\-]+)\.blp$/i.exec(line.slice(i + 1).trim());
    if (m) out.set(id, m[1]!.toLowerCase());
    if (out.size === fileIds.size) break;
  }
  return out;
}

/**
 * Icône par l'apparence : beaucoup d'objets (surtout ceux ajoutés par Forever) ont Item.IconFileDataID = 0,
 * et le jeu prend alors l'icône de leur apparence (ItemModifiedAppearance → ItemAppearance.DefaultIconFileDataID).
 * On garde l'apparence de plus petit OrderIndex (celle de base).
 */
export function appearanceIcons(tables: Pick<DetailTables, "ItemModifiedAppearance" | "ItemAppearance">) {
  const icon = new Map<number, number>();
  for (const r of tables.ItemAppearance ?? []) { const f = Number(r.DefaultIconFileDataID); if (f > 0) icon.set(Number(r.ID), f); }
  const best = new Map<number, { order: number; fid: number }>();
  for (const r of tables.ItemModifiedAppearance ?? []) {
    const fid = icon.get(Number(r.ItemAppearanceID)); if (!fid) continue;
    const item = Number(r.ItemID), order = Number(r.OrderIndex) || 0;
    const cur = best.get(item);
    if (!cur || order < cur.order) best.set(item, { order, fid });
  }
  return new Map([...best].map(([k, v]) => [k, v.fid]));
}

/* ---------- Talents de Forever (système C_Traits) ---------- */

const CLASS_BY_MASK: Record<number, string> = { 1: "Warrior", 2: "Paladin", 4: "Hunter", 8: "Rogue", 16: "Priest", 64: "Shaman", 128: "Mage", 256: "Warlock", 1024: "Druid" };
/**
 * Un arbre de classe contient les 3 spécialisations côte à côte, sur une grille de 600 unités :
 * x ≈ 1020 / 5020 / 9080 pour la 1re colonne de chaque spé, y ≈ 2130 pour le 1er palier.
 * Les nœuds hors de cette zone (cachés ou de test) sont ignorés.
 */
const SPEC_BASE_X = [1020, 5020, 9080], TIER0_Y = 2130, STEP = 600;

export interface TalentRow {
  id: number; cls: string; tree: number; tier: number; col: number; maxRank: number; name: string; spellId: number;
  /** Position dans le lien du calculateur ForeverChanges : palier puis colonne, dans chaque spé. */
  linkIndex: number;
  iconId: number | null; icon?: string;
  /** Talent requis (flèche de l'arbre). */
  prereq: number | null;
  description: string;
}

export function buildForeverTalents(
  t: { TraitNode?: Row[]; TraitNodeEntry?: Row[]; TraitDefinition?: Row[]; TraitNodeXTraitNodeEntry?: Row[]; TraitEdge?: Row[]; SpellMisc?: Row[] },
  main: { SpellName: Row[]; SkillLineAbility: Row[] }, spells: SpellTexts,
): TalentRow[] {
  if (!t.TraitNode?.length || !t.TraitNodeEntry || !t.TraitDefinition || !t.TraitNodeXTraitNodeEntry) return [];
  const entry = new Map(t.TraitNodeEntry.map(r => [I(r.ID), r]));
  const def = new Map(t.TraitDefinition.map(r => [I(r.ID), r]));
  const firstEntry = new Map<number, { index: number; entry: number }>();
  for (const r of t.TraitNodeXTraitNodeEntry) {
    const node = I(r.TraitNodeID), index = I(r._Index), cur = firstEntry.get(node);
    if (!cur || index < cur.index) firstEntry.set(node, { index, entry: I(r.TraitNodeEntryID) });
  }
  const spellName = new Map(main.SpellName.map(r => [I(r.ID), r.Name_lang ?? ""]));
  const icon = new Map((t.SpellMisc ?? []).map(r => [I(r.SpellID), I(r.SpellIconFileDataID)]));
  const classOfSpell = new Map<number, string>();
  for (const r of main.SkillLineAbility) { const c = CLASS_BY_MASK[I(r.ClassMask)]; if (c) classOfSpell.set(I(r.Spell), c); }
  const prereq = new Map((t.TraitEdge ?? []).map(r => [I(r.RightTraitNodeID), I(r.LeftTraitNodeID)]));

  // Nœuds par arbre, avec leur sort
  type N = { id: number; tree: number; x: number; y: number; maxRank: number; spellId: number; name: string; iconId: number };
  const byTree = new Map<number, N[]>();
  for (const r of t.TraitNode) {
    const e = entry.get(firstEntry.get(I(r.ID))?.entry ?? 0), d = e ? def.get(I(e.TraitDefinitionID)) : undefined;
    if (!e || !d) continue;
    const spellId = I(d.SpellID);
    const n: N = { id: I(r.ID), tree: I(r.TraitTreeID), x: I(r.PosX), y: I(r.PosY), maxRank: I(e.MaxRanks), spellId,
      name: d.OverrideName_lang || spellName.get(spellId) || "", iconId: I(d.OverrideIcon) || icon.get(spellId) || 0 };
    (byTree.get(n.tree) ?? byTree.set(n.tree, []).get(n.tree)!).push(n);
  }
  // Classe de chaque arbre : celle de la majorité de ses sorts ; on garde l'arbre le plus fourni par classe
  const best = new Map<string, { tree: number; size: number }>();
  for (const [tree, list] of byTree) {
    const votes = new Map<string, number>();
    for (const n of list) { const c = classOfSpell.get(n.spellId); if (c) votes.set(c, (votes.get(c) ?? 0) + 1); }
    const top = [...votes].sort((a, b) => b[1] - a[1])[0];
    if (!top || list.length < 20) continue;
    const cur = best.get(top[0]);
    if (!cur || list.length > cur.size) best.set(top[0], { tree, size: list.length });
  }
  const out: TalentRow[] = [];
  for (const [cls, { tree }] of best) {
    const placed = byTree.get(tree)!.flatMap(n => {
      const spec = n.x < 4000 ? 0 : n.x < 8000 ? 1 : 2;
      const col = Math.round((n.x - SPEC_BASE_X[spec]!) / STEP), tier = Math.round((n.y - TIER0_Y) / STEP);
      return col >= 0 && col < 4 && tier >= 0 && tier < 9 ? [{ n, spec, col, tier }] : [];
    });
    for (let spec = 0; spec < 3; spec++) {
      placed.filter(p => p.spec === spec).sort((a, b) => a.tier - b.tier || a.col - b.col).forEach((p, linkIndex) => {
        out.push({
          id: p.n.id, cls, tree: spec, tier: p.tier, col: p.col, maxRank: p.n.maxRank, name: p.n.name, spellId: p.n.spellId, linkIndex,
          iconId: p.n.iconId || null, prereq: prereq.get(p.n.id) ?? null, description: spells.describe(p.n.spellId) ?? "",
        });
      });
    }
  }
  return out;
}
