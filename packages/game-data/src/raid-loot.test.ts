import { describe, expect, it } from "vitest";
import { sourceLabel } from "./bis";
import { RAID_LOOT, RAID_TOKENS, raidSource, TIER1_SETS, tierSource } from "./raid-loot";

describe("butin relevé des nouveaux raids", () => {
  it("donne raid · boss avec la page de référence", () => {
    expect(raidSource(278202)).toEqual({ kind: "raid", where: "Hyjal Summit", npc: "Bandalar", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" });
    expect(raidSource(278992)).toEqual({ kind: "raid", where: "Barrow Deeps", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot" }); // trash
    expect(raidSource(17064)?.npc).toBe("Onyxia");
    expect(raidSource(278240)?.ref).toBe("https://umbralmarket.com/forever/guides/hyjal-summit"); // une seule source : Umbral
    expect(raidSource(1)).toBeNull();
    expect(raidSource(279503)).toMatchObject({ where: "Barrow Deeps", npc: "Sonya Darkhallow" }); // relevé du 21/12
    expect(raidSource(278678)).toMatchObject({ where: "Barrow Deeps", npc: "Umbrinoth" }); // boss caché
    expect(raidSource(278913)).toEqual({ kind: "raid", where: "Barrow Deeps", npc: "Umbrinoth", ref: "https://www.method.gg/wow-forever/raids/the-barrow-deeps/umbrinoth" }); // relevé du 23/12
    expect(RAID_LOOT.filter(e => e.boss === "Umbrinoth").flatMap(e => e.items)).toHaveLength(23);
    expect(raidSource(278948)).toBeNull(); // Destructive Bindings : aucun site ne donne le boss
    expect(raidSource(278411)?.npc).toBe("Council of Thorns"); // Method et wowtbc.gg contre CoachCarry
  });

  it("donne le jeton et son boss pour une pièce du Tier 1", () => {
    expect(tierSource(280455, 1)).toMatchObject({ kind: "raid", where: "Onyxia's Lair", npc: "Onyxia", token: "Corrupted Helm of the Warden" });
    expect(tierSource(280450, 20)?.token).toBe("Corrupted Chestguard of the Warden"); // robe
    expect(tierSource(280450, 5)?.token).toBe("Corrupted Chestguard of the Warden");
    expect(tierSource(280450, 20)).toMatchObject({ where: "Hyjal Summit", npc: "The Wild King", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" });
    expect(tierSource(280997, 10)).toMatchObject({ where: "Barrow Deeps", npc: "Ravus and Darlissa", token: "Corrupted Gloves of the Warden" });
    expect(tierSource(280995, 7)).toMatchObject({ where: "Barrow Deeps", npc: "Sonya Darkhallow", token: "Corrupted Leggings of the Warden" });
    expect(tierSource(280903, 3)).toMatchObject({ where: "Hyjal Summit", npc: "Kathris the Haunted", token: "Corrupted Pauldrons of the Harbinger" });
    expect(tierSource(280996, 8)).toMatchObject({ npc: "Tracker Stillwind", token: "Corrupted Boots of the Warden" });
    expect(tierSource(280995, 7)?.token).toBe("Corrupted Leggings of the Warden");
    expect(tierSource(280931, 10)?.token).toBe("Corrupted Gloves of the Sentinel");
    expect(tierSource(278202, 1)).toBeNull(); // pas une pièce de set
    expect(tierSource(280455, 13)).toBeNull(); // emplacement sans jeton
  });

  it("tables cohérentes : un objet sous un seul boss, ni jeton ni pièce de set dans le butin des boss", () => {
    const all = RAID_LOOT.flatMap(e => e.items);
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter(id => RAID_TOKENS[id] || TIER1_SETS.some(s => s.items.includes(id)))).toEqual([]);
    expect(RAID_LOOT.every(e => e.ref.startsWith("https://"))).toBe(true);
    expect(TIER1_SETS).toHaveLength(18);
    expect(TIER1_SETS.every(s => s.items.length === 6)).toBe(true);
    expect(Object.keys(RAID_TOKENS)).toHaveLength(18);
  });

  it("affiche le jeton dans le libellé de la provenance", () => {
    expect(sourceLabel(tierSource(280455, 1)!)).toBe("Onyxia's Lair · Onyxia · jeton Corrupted Helm of the Warden");
    expect(sourceLabel(tierSource(280455, 1)!, "en")).toBe("Onyxia's Lair · Onyxia · token Corrupted Helm of the Warden");
  });
});
