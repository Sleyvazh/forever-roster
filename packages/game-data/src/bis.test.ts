import { describe, expect, it } from "vitest";
import { BIS_SOURCE_SEED } from "./bis-sources";
import { BIS_SOURCE_BY_NAME } from "./bis-sources-web";
import { BIS_PROFILES, bisProfile } from "./bis-profiles";
import { CLASS_SPECS, classCanUse } from "./core";
import { buildChoices, withBuild,
  effectPoints, effectValues, gearHit, itemEffects, hitCap, hitTalents, setBonuses, slotAccepts, WEIGHT_KEYS, itemFaction, sourceLabel, hasEffect, isObtainable, itemStats, mergeWeights, parseWeightsImport, proposeBis, rankAll, rankSlot, scoreItem, scoreSelection, talentHit, usable,
  type BisItem, type EffectRatings, type Weights,
} from "./bis";

// Objets réels de Forever (stats de la base du 24/11), réduits à ce qui compte pour le classement.
const item = (o: Partial<BisItem> & Pick<BisItem, "id" | "name" | "inventoryType">): BisItem => ({
  quality: 3, itemLevel: 60, reqLevel: 55, classId: 4, subclassId: 2, details: {}, seen: true, ...o,
});
const guise = item({ id: 284086, name: "Scarlet Executioner's Guise", inventoryType: 1, details: { stats: [[4, 24], [31, 15], [6, 17]] } });
const collar = item({ id: 279253, name: "Outlaw's Collar", quality: 4, inventoryType: 1, details: { stats: [[7, 31], [3, 21], [32, 21]] } });
const mask = item({ id: 13404, name: "Mask of the Unforgiven", inventoryType: 1, details: { stats: [[7, 13], [32, 14], [31, 20], [12, 6]] } });
const devourer = item({ id: 21693, name: "Guise of the Devourer", quality: 4, inventoryType: 1, seen: false, details: { stats: [[3, 19], [4, 17], [7, 36]] } });
const plate = item({ id: 1, name: "Plate Helm", inventoryType: 1, subclassId: 4, details: { stats: [[4, 40]] } });
const julio = item({ id: 19325, name: "Don Julio's Band", inventoryType: 11, subclassId: 0, seen: false, source: { kind: "reputation", faction: "Frostwolf Clan", standing: "exalted" }, details: { stats: [[7, 10], [32, 14], [31, 10], [38, 14]] } });
const circle = item({ id: 19432, name: "Circle of Applied Force", inventoryType: 11, subclassId: 0, details: { stats: [[4, 12], [3, 22], [7, 9]] } });
const blackfury = item({ id: 19167, name: "Blackfury", quality: 4, classId: 2, subclassId: 5, inventoryType: 17, details: { stats: [[4, 35], [7, 15], [32, 14]], dmg: { min: 105, max: 158, speed: 2.1, dps: 62.6 } } });
const force = item({ id: 19323, name: "The Unstoppable Force", quality: 4, classId: 2, subclassId: 5, inventoryType: 17, details: { stats: [[4, 18], [32, 28]], dmg: { min: 152, max: 255, speed: 3.6, dps: 56.6 }, effects: [{ trigger: 2, text: "Stuns target for 1 s." }] } });
const theramore = item({ id: 271955, name: "Theramore Pauldrons", quality: 4, inventoryType: 3, faction: "Alliance", details: { stats: [[3, 20], [4, 20]] } });
const darkspear = item({ id: 272105, name: "Darkspear Pauldrons", quality: 4, inventoryType: 3, faction: "Horde", details: { stats: [[3, 20], [4, 20]] } });
const pvpLegs = item({ id: 16564, name: "General's Leather Legguards", quality: 4, inventoryType: 7, pvpRank: 12, details: { stats: [[3, 20], [31, 20]] } });
const boeLegs = item({ id: 15065, name: "Warbear Woolies", inventoryType: 7, details: { bond: 2, stats: [[4, 28], [3, 18]] } });
const idol = item({ id: 220606, name: "Idol of the Dream", inventoryType: 28, subclassId: 8, details: { effects: [{ trigger: 1, text: "Increases the duration of Rip by 2 sec." }] } });

const cat = bisProfile("Druid", "Feral Cat")!;
// Poids simples, pour des comptes lisibles (les poids par défaut de la spé viennent de WowSims, bis-profiles.ts)
const w: Weights = { str: 2, agi: 2.1, ap: 1, fap: 1, crit: 22, hit: 20, wdps: 14, sta: 0, exp: 1.5 };
const all = [guise, collar, mask, devourer, plate, julio, circle, blackfury, force, theramore, darkspear, pvpLegs, boeLegs, idol];

describe("caractéristiques et score", () => {
  it("le toucher et le critique des objets passent en %", () => {
    expect(itemStats(mask.details)).toMatchObject({ sta: 13, crit: 1, hit: 2, def: 6 });
    expect(itemStats(blackfury.details).wdps).toBe(62.6);
  });

  it("le toucher ne compte que jusqu'au cap", () => {
    expect(scoreItem(mask, w, 4)).toMatchObject({ base: 22, hit: 2, total: 62 });
    expect(scoreItem(mask, w, 1)).toMatchObject({ total: 42 });
    expect(scoreItem(mask, w, 0).total).toBe(22);
  });

  it("classement de la tête : le toucher fait monter un objet tant qu'il en manque", () => {
    const short = rankSlot(all, "Head", cat, w, 2, { faction: "Horde" }).scored.map(r => r.item.name);
    expect(short).toEqual(["Scarlet Executioner's Guise", "Outlaw's Collar", "Mask of the Unforgiven"]);
    const capped = rankSlot(all, "Head", cat, w, 0, { faction: "Horde" }).scored.map(r => r.item.name);
    expect(capped[0]).toBe("Outlaw's Collar");
  });
});

describe("filtres", () => {
  it("plaques, objets jamais vus sans source, autre faction : écartés", () => {
    expect(usable(plate, cat)).toBe(false);
    expect(isObtainable(devourer)).toBe(false);
    expect(usable(devourer, cat)).toBe(false);
    expect(usable(devourer, cat, { includeUnobtainable: true })).toBe(true);
    expect(isObtainable(julio)).toBe(true);
    expect(usable(theramore, cat, { faction: "Horde" })).toBe(false);
    expect(usable(darkspear, cat, { faction: "Horde" })).toBe(true);
    expect(usable({ ...darkspear, unobtainable: true }, cat)).toBe(false);
  });

  it("armes d'hast : permises aux druides de Forever (Ice Barbed Spear de Tournicoti, capture de Flo du 10/12)", () => {
    const dreampiercer = item({ id: 278202, name: "Dreampiercer", quality: 4, itemLevel: 65, reqLevel: 60, classId: 2, subclassId: 6, inventoryType: 17,
      details: { stats: [[4, 21], [7, 18], [6, 14]], dmg: { min: 147, max: 222, speed: 3, dps: 61.5 } } });
    expect(usable(dreampiercer, cat)).toBe(true);
    expect(usable(dreampiercer, bisProfile("Druid", "Feral Bear")!)).toBe(true);
    expect(rankSlot([...all, dreampiercer], "Main Hand", cat, w, 4).scored.map(x => x.item.name)).toEqual(["Blackfury", "Dreampiercer"]);
  });

  it("PvP et BoE", () => {
    expect(usable(pvpLegs, cat, { pvp: "none" })).toBe(false);
    expect(usable(pvpLegs, cat, { pvp: 10 })).toBe(false);
    expect(usable(pvpLegs, cat, { pvp: 12 })).toBe(true);
    expect(usable(boeLegs, cat, { noBoe: true })).toBe(false);
    expect(usable(boeLegs, cat)).toBe(true);
  });

  it("objets à effet : classés à part, par ordre alphabétique", () => {
    expect(hasEffect(force)).toBe(true);
    expect(hasEffect(idol)).toBe(true);
    const r = rankSlot(all, "Main Hand", cat, w, 4);
    expect(r.scored.map(x => x.item.name)).toEqual(["Blackfury"]);
    expect(r.effects.map(x => x.item.name)).toEqual(["The Unstoppable Force"]);
    expect(rankSlot(all, "Ranged / Relic", cat, w, 4).effects.map(x => x.item.name)).toEqual(["Idol of the Dream"]);
  });
});

describe("proposition d'une BiS", () => {
  it("partage le toucher entre les emplacements", () => {
    const noTalent = proposeBis(all, cat, w, { hitHave: 0, filters: { faction: "Horde" } });
    expect(noTalent.slots.Head?.item.name).toBe("Scarlet Executioner's Guise");
    expect(noTalent.slots["Main Hand"]?.item.name).toBe("Blackfury");
    expect(noTalent.slots["Off Hand"]).toBeUndefined();
    expect(noTalent.slots.Shoulder?.item.name).toBe("Darkspear Pauldrons");
    const capped = proposeBis(all, cat, w, { hitHave: 8, filters: { faction: "Horde" } });
    expect(capped.slots.Head?.item.name).toBe("Outlaw's Collar");
    expect(capped.totalHit).toBe(8 + capped.gearHit);
  });

  it("le Druide ne porte pas d'arme en main gauche ; un emplacement sans objet utile reste vide", () => {
    const mace = item({ id: 2, name: "One-Hand Mace", classId: 2, subclassId: 4, inventoryType: 13, details: { dmg: { min: 50, max: 90, speed: 2, dps: 40 } } });
    const dagger = item({ id: 3, name: "Dagger", classId: 2, subclassId: 15, inventoryType: 13, details: { dmg: { min: 40, max: 70, speed: 1.8, dps: 38 } } });
    const orb = item({ id: 4, name: "Orb", subclassId: 0, inventoryType: 23, details: { stats: [[3, 10]] } });
    const healTrinket = item({ id: 5, name: "Healing Gem", subclassId: 0, inventoryType: 12, details: { stats: [[41, 30]] } });
    const p = proposeBis([mace, dagger, orb, healTrinket], cat, w, { hitHave: 4 });
    expect(p.slots["Main Hand"]?.item.id).toBe(2);
    expect(p.slots["Off Hand"]?.item.name).toBe("Orb");
    expect(p.slots["Trinket 1"]).toBeUndefined();
  });

  it("un même anneau ne va pas dans les deux doigts ; un objet imposé reste", () => {
    const p = proposeBis(all, cat, w, { hitHave: 4 });
    const rings = [p.slots["Finger 1"]?.item.id, p.slots["Finger 2"]?.item.id];
    expect(new Set(rings).size).toBe(2);
    const fixed = proposeBis(all, cat, w, { hitHave: 4, fixed: { Head: mask } });
    expect(fixed.slots.Head?.item.name).toBe("Mask of the Unforgiven");
  });
});

describe("poids", () => {
  it("défaut, puis guilde, puis joueur", () => {
    expect(mergeWeights(w, { hit: 18 }, { agi: 2.5, crit: Number.NaN })).toMatchObject({ hit: 18, agi: 2.5, crit: 22, str: 2 });
  });

  it("toucher des talents", () => {
    expect(talentHit("Druid", [{ name: "Nature's Reach", rank: 2 }, { name: "Ferocity", rank: 5 }])).toBe(4);
    expect(talentHit("Warrior", [{ name: "Nature's Reach", rank: 2 }])).toBe(0);
  });

  it("toucher des talents : seulement ceux de la spé, avec leur rang", () => {
    const priest = [{ name: "Shadow Focus", rank: 5 }, { name: "Holy Precision", rank: 3 }];
    expect(talentHit("Priest", priest, "Shadow")).toBe(5);
    expect(talentHit("Priest", priest, "Discipline DPS")).toBe(18);
    expect(talentHit("Priest", priest, "Holy")).toBe(0);
    expect(hitTalents("Mage", [{ name: "Precision", rank: 2 }], "Frost")).toEqual([{ name: "Precision", rank: 2, max: 3, hit: 4 }]);
    expect(talentHit("Rogue", [{ name: "Precision", rank: 3 }], "Combat")).toBe(3);
  });

  it("export Pawn de WowSims : pourcentages remis par point, main gauche entière, écoles et pénétration", () => {
    const r = parseWeightsImport('( Pawn: v1: "Fury Warrior WoWSims Weights": Class=Warrior,Strength=2.200,Ap=1.000,HitRating=24.100,CritRating=27.720,HasteRating=21.100,ExpertiseRating=26.200,ArmorPenetration=0.440,MeleeDps=10.520,OffHandDps=-6.320 )');
    expect(r).toMatchObject({ ok: true, ignored: [], weights: { str: 2.2, ap: 1, hit: 24.1, crit: 27.72, haste: 2.11, exp: 2.62, arp: 0.44, wdps: 10.52, odps: 4.2 } });
    expect(parseWeightsImport("SpellDamage=1, ShadowSpellDamage=1, SpellPenetration=2.49, DodgeRating=12, ParryRating=15, BlockRating=5, BlockValue=0.9, Rap=0.34, RangedDps=3")).toMatchObject({
      ignored: [], weights: { sp: 1, shadow: 1, spen: 2.49, dodge: 1, parry: 1, block: 1, bv: 0.9, rap: 0.34, rdps: 3 } });
  });

  it("import d'une chaîne Pawn", () => {
    const r = parseWeightsImport('( Pawn: v1: "Feral sim": Class=Druid, Spec=2, Strength=2.4, Agility=2.13, HitPercent=19.5, CritPercent=21, Ap=1, Dps=13.8, Foo=3 )');
    expect(r).toEqual({ ok: true, name: "Feral sim", weights: { str: 2.4, agi: 2.13, hit: 19.5, crit: 21, ap: 1, wdps: 13.8 }, ignored: ["Foo"] });
    expect(parseWeightsImport("Agility=2,1; Strength=2").ok).toBe(true);
    expect(parseWeightsImport("bonjour").ok).toBe(false);
    expect(parseWeightsImport("").ok).toBe(false);
  });
});

describe("provenances et faction", () => {
  it("libellés courts, en français et en anglais", () => {
    expect(sourceLabel(BIS_SOURCE_SEED[13340]!)).toBe("Stratholme · Baron Rivendare");
    expect(sourceLabel(BIS_SOURCE_SEED[19049]!)).toBe("Travail du cuir 300");
    expect(sourceLabel(BIS_SOURCE_SEED[19049]!, "en")).toBe("Leatherworking 300");
    expect(sourceLabel(BIS_SOURCE_SEED[272396]!)).toBe("Booty Bay · Pix Xizzix · 100 Tarnished Undermine Real");
    expect(sourceLabel(BIS_SOURCE_SEED[19325]!)).toBe("Stormpike Guard / Frostwolf Clan (exalté)");
    expect(sourceLabel(BIS_SOURCE_SEED[16710]!)).toBe("Butin du monde");
  });

  it("faction : masque de races, puis titres JcJ et paires vues en jeu", () => {
    expect(itemFaction("Ring", 1 | 4 | 8 | 64)).toBe("Alliance");
    expect(itemFaction("Ring", 2 | 16 | 32 | 128)).toBe("Horde");
    expect(itemFaction("Ring", -1)).toBeNull();
    expect(itemFaction("General's Leather Legguards", -1)).toBe("Horde");
    expect(itemFaction("Marshal's Leather Leggings")).toBe("Alliance");
    expect(itemFaction("Premier High Warlord's Pulverizer")).toBe("Horde");
    expect(itemFaction("Premier Knight-Champion's Beasthide Boots")).toBe("Alliance");
    expect(itemFaction("Theramore Pauldrons")).toBe("Alliance");
    expect(itemFaction("Darkspear Pauldrons")).toBe("Horde");
    expect(itemFaction("Cape of the Black Baron")).toBeNull();
  });
});

describe("lot 2 : cible, toucher de l'équipement, enchantements", () => {
  it("cap selon la cible : le donjon demande moins de toucher", () => {
    // 5 % de talents : contre un boss de donjon, l'anneau suffit ; contre un boss de raid, la tête doit en apporter
    const dungeon = proposeBis(all, cat, w, { hitHave: 5, hitCap: hitCap(cat, "dungeon"), filters: { faction: "Horde" } });
    expect(dungeon.slots.Head?.item.name).toBe("Outlaw's Collar");
    const raid = proposeBis(all, cat, w, { hitHave: 5, filters: { faction: "Horde" } });
    expect(raid.slots.Head?.item.name).toBe("Scarlet Executioner's Guise");
  });

  it("toucher apporté par une liste d'objets", () => {
    expect(gearHit([mask, julio, null, guise])).toBe(4.5);
  });

  it("enchantements conseillés du Félin", () => {
    expect(cat.enchants?.Wrist?.best.recipe).toBe("Enchant Bracer - Superior Agility");
    expect(cat.enchants?.Head?.best.item).toBe("Lesser Arcanum of Voracity");
    expect(bisProfile("Druid", "Feral Bear")!.enchants).toBeUndefined();
  });
});

describe("bonus de set (Feralheart Raiment, capture de Flo du 24/11)", () => {
  const SET = {
    id: 1667, name: "Feralheart Raiment",
    items: ["Feralheart Boots", "Feralheart Chest", "Feralheart Gloves", "Feralheart Helm", "Feralheart Legs", "Feralheart Shoulders", "Feralheart Waist", "Feralheart Bands"],
    bonuses: [
      { n: 2, text: "+8 All Resistances." }, { n: 3, text: "Restores 8 mana per 5 sec." },
      { n: 4, text: "Chance on spellcast to restore 200 Mana, on melee attack to regenerate 20 Energy over 5 sec, and when struck by a melee attack to generate 10 Rage." },
      { n: 5, text: "When struck in combat, has a 5% chance to increase your movement speed by 10% for 8 sec." },
      { n: 6, text: "+40 Attack Power." }, { n: 6, text: "Increases damage and healing done by magical spells and effects by up to 23." },
    ],
  };
  // Six pièces un peu moins fortes que les meilleures seules (comme les Feralheart Bands : 10 For, 8 Agi)
  const piece = (id: number, inv: number) => item({ id, name: `Feralheart ${id}`, inventoryType: inv, details: { stats: [[4, 10], [3, 8], [7, 9], [5, 9]], set: SET } });
  const fh = [piece(226788, 9), piece(226792, 1), piece(226795, 5), piece(226793, 10), piece(226797, 6), piece(226799, 7)];
  const rival = (id: number, inv: number) => item({ id, name: `Solo ${id}`, inventoryType: inv, details: { stats: [[4, 12], [3, 8]] } }); // 40,8 contre 36,8 : 6 × 4 = 24 < 40 PA
  const solos = [rival(1, 9), rival(2, 1), rival(3, 5), rival(4, 10), rival(5, 6), rival(6, 7)];

  it("bonus lus dans le texte : PA et dégâts des sorts chiffrés, résistances à zéro, effets non chiffrés", () => {
    const b = setBonuses(SET);
    expect(b.map(x => [x.n, x.stats])).toEqual([[2, {}], [3, { mp5: 8 }], [4, null], [5, null], [6, { ap: 40 }], [6, { sp: 23, heal: 23 }]]);
  });

  it("la BiS monte le set entier quand son bonus l'emporte", () => {
    const p = proposeBis([...fh, ...solos], cat, w, { hitHave: 8 });
    const names = ["Wrist", "Head", "Chest", "Hands", "Waist", "Legs"].map(s => p.slots[s as keyof typeof p.slots]?.item.name);
    expect(names.every(n => n?.startsWith("Feralheart"))).toBe(true);
    expect(p.sets[0]).toMatchObject({ name: "Feralheart Raiment", have: 6 });
    expect(p.unscored.map(b => b.n)).toEqual([4, 5]);
    // Sans le bonus de 40 PA (poids nul), les pièces seules gagnent
    const noAp = proposeBis([...fh, ...solos], cat, { ...w, ap: 0 }, { hitHave: 8 });
    expect(noAp.slots.Wrist?.item.name).toBe("Solo 1");
  });

  it("dans le classement, une pièce compte ce qu'elle débloque avec les autres", () => {
    const five = fh.slice(1, 6); // 5 pièces déjà dans l'objectif : les poignets débloquent le bonus de 6
    const r = rankSlot([fh[0]!, solos[0]!], "Wrist", cat, w, 0, {}, five);
    expect(r.scored[0]!.item.name).toBe("Feralheart 226788");
    expect(r.scored[0]!.score.set).toMatchObject({ have: 6, total: 8, next: null });
    expect(r.scored[0]!.score.total).toBe(76.8); // 36,8 + 40 PA
    const alone = rankSlot([fh[0]!, solos[0]!], "Wrist", cat, w, 0);
    expect(alone.scored[0]!.item.name).toBe("Solo 1");
    expect(alone.scored[1]!.score.set).toMatchObject({ have: 1, next: { n: 2 } });
  });
});

describe("effets des objets (25/11)", () => {
  const painweaver = item({ id: 13098, name: "Painweaver Band", inventoryType: 11, subclassId: 0, details: { stats: [[7, 9], [32, 14], [38, 12]] } });
  const hoj = item({ id: 11815, name: "Hand of Justice", inventoryType: 12, subclassId: 0, details: { stats: [[38, 12]], effects: [{ trigger: 1, text: "% chance on Melee hit to gain 1 extra attack." }] } });
  const mace = item({ id: 21407, name: "Mace of Unending Life", quality: 4, classId: 2, subclassId: 4, inventoryType: 21, details: { stats: [[4, 9]], dmg: { min: 50, max: 90, speed: 2, dps: 35 }, effects: [{ trigger: 1, text: "+140 Attack Power in Cat, Bear, and Dire Bear forms only." }] } });
  const lodestone = item({ id: 18537, name: "Counterattack Lodestone", inventoryType: 12, subclassId: 0, details: { effects: [{ trigger: 1, text: "+30 Attack Power, doubled against Mechanical units." }, { trigger: 0, text: "Energize the lodestone for 10 s." }] } });

  it("les « Équipé » exacts comptent, les déclenchements restent à part", () => {
    expect(hasEffect(painweaver)).toBe(false);
    expect(itemStats(mace.details)).toMatchObject({ fap: 140, str: 9 });
    expect(hasEffect(mace)).toBe(false);
    expect(scoreItem(mace, w, 0).base).toBeCloseTo(9 * 2 + 140 * 1 + 35 * 14);
    expect(itemEffects(lodestone.details)).toEqual({ stats: { ap: 30 }, rest: [{ trigger: 0, text: "Energize the lodestone for 10 s." }] });
    expect(hasEffect(lodestone)).toBe(true);
    expect(hasEffect(hoj)).toBe(true);
    // Le PA farouche ne vaut rien pour une spé qui n'a pas ce poids
    expect(scoreItem(mace, { ap: 1 }, 0).base).toBe(0);
  });

  // Avis du joueur sur un effet (24/12) : Ignorer, Utile (+20), Très utile (+40)
  it("l'avis du joueur ajoute ses points, seulement à un objet à effet", () => {
    expect(scoreItem(hoj, w, 0)).toMatchObject({ total: 12, fx: 0, effect: true });
    expect(scoreItem(hoj, w, 0, effectValues({ 11815: 0 }))).toMatchObject({ total: 12, fx: 0 });
    expect(scoreItem(hoj, w, 0, effectValues({ 11815: 1 }))).toMatchObject({ total: 32, fx: 20 });
    expect(scoreItem(hoj, w, 0, effectValues({ 11815: 2 }))).toMatchObject({ total: 52, fx: 40, effect: true });
    expect(effectPoints(painweaver, effectValues({ 13098: 2 }))).toBe(0);
    expect(scoreItem(painweaver, w, 0, effectValues({ 13098: 2 })).total).toBe(scoreItem(painweaver, w, 0).total);
    expect(scoreSelection([hoj, painweaver], w, 0, effectValues({ 11815: 1 })).total).toBe(scoreSelection([hoj, painweaver], w, 0).total + 20);
  });

  it("une seule liste : les objets à effet à leur place, l'avis change le rang", () => {
    const names = (r?: EffectRatings) => rankAll([hoj, lodestone, painweaver], "Trinket 1", cat, w, 0, {}, [], r && effectValues(r)).map(x => x.item.name);
    expect(names()).toEqual(["Counterattack Lodestone", "Hand of Justice"]);
    expect(names({ 11815: 1 })).toEqual(["Hand of Justice", "Counterattack Lodestone"]);
    expect(rankAll([force, blackfury], "Main Hand", cat, w, 0).map(x => x.item.name)).toEqual(["Blackfury", "The Unstoppable Force"]);
  });

  it("proposé seulement si le joueur l'a jugé utile, une seule fois, relique comprise", () => {
    const go = (ratings?: EffectRatings) => proposeBis([hoj, lodestone, idol, painweaver], cat, w, { hitHave: 8, fx: ratings && effectValues(ratings) });
    expect(go().slots).not.toHaveProperty("Trinket 1");
    expect(go({ 11815: 0, 220606: 0 }).slots).toEqual(go().slots);
    const p = go({ 11815: 1, 220606: 2 });
    expect([p.slots["Trinket 1"]?.item.name, p.slots["Trinket 2"]?.item.name]).toEqual(["Hand of Justice", undefined]);
    expect(p.slots["Ranged / Relic"]).toMatchObject({ item: { name: "Idol of the Dream" }, score: { total: 40, fx: 40 } });
    expect(p.total).toBeCloseTo(go().total + 32 + 40);
  });

  it("provenances croisées par nom : quêtes de donjon, Pix Xizzix, Tier 0.5", () => {
    expect(sourceLabel(BIS_SOURCE_BY_NAME["Bonecrusher"]!)).toBe("Dire Maul West · The Treasure of the Shen'dralar");
    expect(sourceLabel(BIS_SOURCE_BY_NAME["Howler's Furs"]!)).toBe("Booty Bay · Pix Xizzix · 75 Tarnished Undermine Real");
    expect(BIS_SOURCE_BY_NAME["Feralheart Cap"]).toMatchObject({ kind: "quest", npc: "Saving the Best for Last" });
    expect(BIS_SOURCE_BY_NAME["Feralheart Bands"]).toMatchObject({ kind: "quest", npc: "An Earnest Proposition" });
    expect(BIS_SOURCE_BY_NAME["Painweaver Band"]).toMatchObject({ kind: "drop", where: "Upper Blackrock Spire", npc: "General Drakkisath" });
    expect(BIS_SOURCE_BY_NAME["Blackhand's Breadth"]).toMatchObject({ kind: "quest", npc: "General Drakkisath's Demise" });
  });
});

describe("toutes les spés (27/12)", () => {
  const P = (cls: string, spec: string) => bisProfile(cls, spec)!;
  const weapon = (id: number, name: string, inventoryType: number, subclassId: number, dps: number, o: Partial<BisItem> = {}) =>
    item({ id, name, classId: 2, subclassId, inventoryType, details: { dmg: { min: 1, max: 2, speed: 2.6, dps }, ...o.details }, ...o, ...(o.details ? { details: { dmg: { min: 1, max: 2, speed: 2.6, dps }, ...o.details } } : {}) });

  it("chaque spé du site a un profil, une clé unique, une source et des poids lisibles", () => {
    const specs = Object.entries(CLASS_SPECS).flatMap(([cls, list]) => list.map(x => `${cls} ${x.name}`));
    expect(BIS_PROFILES.map(p => `${p.cls} ${p.spec}`).sort()).toEqual(specs.sort());
    expect(new Set(BIS_PROFILES.map(p => p.key)).size).toBe(BIS_PROFILES.length);
    for (const p of BIS_PROFILES) {
      expect(p.key, p.key).toMatch(/^[a-z-]{1,40}$/);
      expect(p.source.url, p.key).toMatch(/^https:/);
      expect(p.source.what.fr && p.source.what.en, p.key).toBeTruthy();
      for (const [k, v] of Object.entries(p.weights)) {
        expect(WEIGHT_KEYS, `${p.key} ${k}`).toContain(k);
        expect(v, `${p.key} ${k}`).toBeGreaterThanOrEqual(0);
        expect(v, `${p.key} ${k}`).toBeLessThan(100);
      }
      // Un soigneur vit de ses soins, un autre d'une puissance d'attaque ou des sorts ; le toucher suit
      if (p.hitKind === "none") expect([p.weights.heal, p.weights.hit], p.key).toEqual([1, undefined]);
      else expect(p.weights.hit, p.key).toBeGreaterThan(0);
    }
  });

  it("montages au choix : 25 spés, chaque classe en a au moins une ; mêmes contrôles que les poids par défaut", () => {
    const multi = BIS_PROFILES.filter(p => p.builds?.length);
    expect(multi.length).toBe(25);
    expect(new Set(multi.map(p => p.cls)).size).toBe(Object.keys(CLASS_SPECS).length);
    for (const p of multi) {
      const list = buildChoices(p);
      expect(list[0]!.key, p.key).toBe("default");
      expect(new Set(list.map(b => b.key)).size, p.key).toBe(list.length);
      for (const b of p.builds!) {
        const q = withBuild(p, b.key), at = `${p.key} ${b.key}`;
        expect(b.name.fr && b.name.en && b.source.what.fr && b.source.what.en, at).toBeTruthy();
        expect([q.key, q.weights, q.source], at).toEqual([p.key, b.weights, b.source]);
        expect(b.weights, at).not.toEqual(p.weights);
        for (const [k, v] of Object.entries(b.weights)) {
          expect(WEIGHT_KEYS, `${at} ${k}`).toContain(k);
          expect(v >= 0 && v < 100, `${at} ${k} = ${v}`).toBe(true);
        }
        if (p.hitKind === "none") expect(b.weights.heal, at).toBe(1); else expect(b.weights.hit, at).toBeGreaterThan(0);
        // L'API ne donne que les objets du profil : un montage ne peut pas en ajouter
        for (const w of b.weapons ?? []) expect(p.weapons, at).toContain(w);
        expect(q.target, at).toBe(b.key === "aoe" ? "dungeon" : undefined);
      }
    }
  });

  it("montage choisi : ses poids et ses armes ; inconnu ou par défaut : le profil", () => {
    const surv = P("Hunter", "Survival"), axe = weapon(1, "Axe", 13, 0, 50), great = weapon(4, "Greataxe", 17, 1, 70);
    const hands = (b: string | null) => [axe, great].map(w => slotAccepts("Main Hand", w, withBuild(surv, b)));
    expect([hands(null), hands("weave"), hands("ranged")]).toEqual([[true, false], [false, true], [true, true]]);
    expect(slotAccepts("Off Hand", axe, withBuild(surv, "weave"))).toBe(false);
    expect(withBuild(surv, "aoe")).toBe(surv);
    expect(usable(axe, withBuild(P("Rogue", "Combat"), "daggers"))).toBe(false);
    expect(withBuild(P("Warrior", "Protection"), "offensive").weights).toMatchObject({ sta: 1.15, bv: 1.1, hit: 6.8 });
    expect(withBuild(P("Druid", "Restoration"), "mana").weights).toMatchObject({ heal: 1, spi: 3.19, haste: 0.183 });
    expect(withBuild(P("Druid", "Feral Bear"), "hybrid").weights).toMatchObject({ sta: 0.51, armor: 0.101, hit: 6.705 });
    expect(buildChoices(P("Mage", "Frostfire"))).toEqual([]);
  });

  it("poids de WowSims recopiés : par 1 % pour le toucher et le critique, à l'unité de la puissance d'attaque", () => {
    expect(P("Warrior", "Fury").weights).toMatchObject({ str: 2.2, hit: 24.1, hit2: 5.7, crit: 27.72, haste: 2.11, wdps: 10.52, odps: 4.2 });
    expect(P("Priest", "Shadow").weights).toMatchObject({ sp: 1, shadow: 1, hit: 12, crit: 13.86, spen: 2.49 });
    expect(P("Druid", "Feral Cat").weights).toMatchObject({ str: 2.442, agi: 2.767, ap: 1, fap: 1, hit: 23.493, crit: 30.328, wdps: 8.856 });
    expect(P("Hunter", "Marksmanship").weights).toMatchObject({ agi: 2.941, ap: 1, rap: 1 });
    expect(P("Mage", "Arcane").weights).toMatchObject({ sp: 1, haste: 1.591, hit: 18.75, int: 1.03 });
  });

  it("caps : 8 % en mêlée, 17 % pour les sorts, rien pour un soigneur", () => {
    expect([hitCap(cat), hitCap(P("Mage", "Fire")), hitCap(P("Paladin", "Holy Heal"))]).toEqual([8, 17, 0]);
    expect([hitCap(cat, "dungeon"), hitCap(P("Mage", "Fire"), "dungeon")]).toEqual([6, 6]);
  });

  it("caractéristiques de Forever : écoles, pénétration, blocage, soins et dégâts comptés à part", () => {
    expect(itemStats({ stats: [[45, 30], [41, 12], [42, 4], [88, 54], [47, 5], [44, 20], [48, 14], [39, 10]] })).toEqual({ sp: 34, heal: 42, shadow: 54, spen: 5, arp: 20, bv: 14, rap: 10 });
    const text = (x: string) => itemStats({ effects: [{ trigger: 1, text: x }] });
    expect(text("Increases damage done by Shadow spells and effects by up to 54.")).toEqual({ shadow: 54 });
    expect(text("Increases healing done by up to 37 and damage done by up to 12 for all magical spells and effects.")).toEqual({ heal: 37, sp: 12 });
    expect(text("Increases your attack speed and casting speed by 1.5%.")).toEqual({ haste: 15 });
    expect(text("Reduces chance to be Dodged or Parried by 0.9%.")).toEqual({ exp: 9 });
    expect(text("Your spells pierce 5 Magical Resistance.")).toEqual({ spen: 5 });
    // Un bonus qui dépend du lieu ou de la cible reste un effet
    expect(text("Increases healing done by up to 18 and damage done by up to 6 for all magical spells and effects while in Mountainous areas.")).toEqual({});
  });

  it("deux armes : la même hache vaut moins en main gauche ; une arme à distance a son propre poids", () => {
    const fury = P("Warrior", "Fury"), axe = weapon(1, "Axe", 13, 0, 50), bow = weapon(2, "Bow", 15, 2, 40);
    expect(scoreItem(axe, fury.weights, 8, undefined, "Main Hand").total).toBe(526);
    expect(scoreItem(axe, fury.weights, 8, undefined, "Off Hand").total).toBe(210);
    expect(scoreItem(bow, fury.weights, 8, undefined, "Ranged / Relic").total).toBe(0);
    expect(scoreItem(bow, P("Hunter", "Beast Mastery").weights, 8).total).toBeGreaterThan(300);
    const p = proposeBis([axe, weapon(3, "Sword", 13, 7, 45), weapon(4, "Greataxe", 17, 1, 70)], fury, fury.weights, { hitHave: 0 });
    expect([p.slots["Main Hand"]?.item.name, p.slots["Off Hand"]?.item.name]).toEqual(["Axe", "Sword"]);
  });

  it("mains : deux mains pour Armes, une main et bouclier pour Protection, dagues pour Assassinat", () => {
    const great = weapon(4, "Greataxe", 17, 1, 70), axe = weapon(1, "Axe", 13, 0, 50), shield = item({ id: 5, name: "Shield", subclassId: 6, inventoryType: 14 });
    const main = (spec: string, it: BisItem) => slotAccepts("Main Hand", it, P("Warrior", spec));
    expect([main("Arms", great), main("Arms", axe), main("Protection", great), main("Protection", axe)]).toEqual([true, false, false, true]);
    expect([slotAccepts("Off Hand", shield, P("Warrior", "Protection")), slotAccepts("Off Hand", axe, P("Warrior", "Protection")), slotAccepts("Off Hand", axe, P("Warrior", "Fury"))]).toEqual([true, false, true]);
    expect([usable(shield, P("Warrior", "Protection")), usable(shield, P("Warrior", "Fury"))]).toEqual([true, false]);
    expect(usable(axe, P("Rogue", "Assassination"))).toBe(false);
  });

  it("toucher au-delà du cap : les coups blancs de deux armes en profitent encore, jusqu'à 19 %", () => {
    const ring = item({ id: 6, name: "Ring", subclassId: 0, inventoryType: 11, details: { stats: [[31, 20]] } });
    expect(scoreItem(ring, { hit: 24, hit2: 6 }, 1).total).toBe(24 + 6);
    expect(scoreItem(ring, { hit: 24 }, 1).total).toBe(24);
    expect(scoreSelection([item({ ...ring, details: { stats: [[31, 400]] } })], { hit: 24, hit2: 6 }, 8).total).toBe(8 * 24 + 19 * 6);
  });

  it("expertise : comptée jusqu'à 6,5 %, en tout", () => {
    const e = (id: number, exp: number) => item({ id, name: `E${id}`, subclassId: 0, inventoryType: 11, details: { stats: [[37, exp]] } });
    expect(scoreSelection([e(1, 40), e(2, 40)], { exp: 2 }, 0).total).toBe(130);
    expect(rankAll([e(2, 40)], "Finger 2", cat, { exp: 2 }, 0, {}, [e(1, 40)])[0]!.score.total).toBe(50);
  });

  it("objet réservé à d'autres classes : écarté", () => {
    const helm = item({ id: 7, name: "Rogue Cowl", inventoryType: 1, details: { classes: 8, stats: [[3, 20]] } });
    expect([usable(helm, cat), usable(helm, P("Rogue", "Combat"))]).toEqual([false, true]);
    expect([classCanUse(helm.details, "Druid"), classCanUse(helm.details, "Rogue"), classCanUse({}, "Druid"), classCanUse(helm.details, "")]).toEqual([false, true, true, true]);
  });

  it("avis sur un effet : à l'échelle des poids de la spé", () => {
    expect(effectValues({ 1: 2, 2: 1 }, P("Mage", "Fire"))).toEqual({ 1: 20, 2: 10 });
    expect(effectValues({ 1: 2 }, cat)).toEqual({ 1: 40 });
  });

  it("baguette, livre et arc : proposés sans avis pour qui n'a pas de relique", () => {
    const wand = weapon(8, "Wand", 26, 19, 80, { details: { stats: [[45, 14]] } }), mage = P("Mage", "Frost");
    expect(proposeBis([wand], mage, mage.weights, { hitHave: 0 }).slots["Ranged / Relic"]?.item.name).toBe("Wand");
  });
});
