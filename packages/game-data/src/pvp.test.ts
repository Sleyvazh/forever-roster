import { describe, expect, it } from "vitest";
import { pvpEstimate, pvpLine, pvpMapName, pvpProgress, pvpTally, pvpTitle, PVP_REWARDS, PVP_TITLES, readPvpLine, type PvpExport } from "./pvp";

const STEPS = [750, 1650, 2700, 3900, 5250, 6750, 8400, 10200, 12150, 14250, 16600, 19100, 21750, 24750];
const PR = `PR;1;5;5725;14;14;${STEPS.join(",")}`;
const read = (...lines: string[]) => { const out: PvpExport = { summary: null, games: [] }; for (const l of lines) readPvpLine(l.split(";"), out); return out; };

describe("suivi JcJ", () => {
  it("14 titres par faction et 14 récompenses", () => {
    expect(PVP_TITLES.Horde).toHaveLength(14); expect(PVP_TITLES.Alliance).toHaveLength(14); expect(PVP_REWARDS).toHaveLength(14);
    expect(pvpTitle(5, "Horde", "fr")).toBe("Adjudant"); expect(pvpTitle(5, "Alliance", "en")).toBe("Sergeant Major"); expect(pvpTitle(0, "Horde", "fr")).toBeNull();
  });
  it("lit rang, passages, bilans et parties", () => {
    const o = read(PR, "PU;1;5:1798500000:49,4:1797800000:34", "PB;1;2;489:13:8:0,529:11:6:1", "PM;900;Îles Sombrelance", "PG;1798750000;1;489;w;840;180;100;412;1;2;1200;38200;0", "PG;1798760000;1;900;q;;;;;;;;;1");
    expect(o.summary).toMatchObject({ season: 1, level: 5, total: 5725, cap: 14, left: 2, maps: { 489: { w: 13, l: 8, d: 0 }, 529: { w: 11, l: 6, d: 1 } } });
    expect(o.summary!.ups).toEqual([{ rank: 5, at: 1798500000, games: 49 }, { rank: 4, at: 1797800000, games: 34 }]);
    expect(pvpTally(o.summary!.maps)).toEqual({ w: 24, l: 14, d: 1 });
    expect(o.games[0]).toEqual({ at: 1798750000, season: 1, map: 489, result: "w", duration: 840, wait: 180, points: 100, honor: 412, kills: 1, deaths: 2, damage: 1200, healing: 38200, cap: false });
    expect(o.games[1]).toMatchObject({ result: "q", points: null, cap: true });
    expect(pvpMapName(489, "en")).toBe("Warsong Gulch"); expect(pvpMapName(900, "fr", o.summary!.names)).toBe("Îles Sombrelance"); expect(pvpMapName(901, "fr")).toBe("?");
  });
  it("ignore ce qui est abîmé, en double, ou d'une autre saison", () => {
    expect(read("PR;1;15;5725;14;14;750").summary).toBeNull();
    expect(read("PR;1;5;-3;14;14;750").summary).toBeNull();
    expect(read("PR;1;5;10;14;14;750,700").summary).toBeNull();
    const bare = read("PR;1;5;5850;14;14;", "PB;1;0;489:2:1:0").summary!;
    expect(bare).toMatchObject({ level: 5, steps: [], maps: { 489: { w: 2 } } });
    expect(pvpProgress(bare)).toBe(0); expect(pvpEstimate(bare, [], 6)).toBeNull();
    expect(read(PR, "PU;2;5:1:1").summary!.ups).toEqual([]);
    expect(read("PB;1;0;489:1:1:1").summary).toBeNull();
    expect(read("PG;5;1;489;x", "PG;0;1;489;w", "PG;7;1;489;w", "PG;7;1;489;l").games.map(g => [g.at, g.result])).toEqual([[7, "w"]]);
  });
  it("estime comme l'addon", () => {
    const s = read(PR).summary!;
    expect(pvpEstimate(s, [], 6)).toEqual({ capped: false, games: 17, wins: 11, rough: true, beyond: false });
    const g = (result: "w" | "l" | "q", points: number | null, cap = false) => ({ result, points, cap });
    const five = [g("w", 100), g("w", 100), g("w", 100), g("l", 25), g("l", 25)];
    expect(pvpEstimate({ ...s, total: 6075 }, [g("q", null), g("w", 0, true), ...five], 6)).toEqual({ capped: false, games: 10, wins: 7, rough: false, beyond: false });
    expect(pvpEstimate(s, [], 5)).toBeNull();
    expect(pvpEstimate({ ...s, cap: 5 }, [], 6)).toEqual({ capped: true });
    expect(pvpEstimate({ ...s, cap: 8 }, [], 9)).toMatchObject({ beyond: true });
    expect(pvpProgress(s)).toBeCloseTo(0.317, 2); expect(pvpProgress({ ...s, level: 14, total: 24750 })).toBe(0);
  });
  it("ligne PV triée, sans doublon, vide quand personne n'a activé", () => {
    expect(pvpLine([{ name: "Orson", since: 20.7 }, { name: "Greta", since: 10 }, { name: "Greta", since: 11 }])).toBe("PV;Greta:11,Orson:20");
    expect(pvpLine([])).toBe("PV;");
  });
});
