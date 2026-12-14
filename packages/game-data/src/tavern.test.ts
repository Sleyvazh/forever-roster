import { describe, expect, test } from "vitest";
import { checkDuelRolls, duelLine, MAX_TAVERN_BYTES, nextTavernGrant, tavernGrantTimes, tavernLines, type DuelReport, type TavernExport } from "./tavern";
import { groupAddonExport, MAX_SHARED_BYTES, type GroupExportRaid } from "./addon";
import { GEAR_SLOTS } from "./core";
import { parseCharacterExport } from "./charexport";
import { sealText } from "./seal";

const r: DuelReport = { groupId: "g", duelId: "Vesper1a2b3", loser: "Gorrak", loserGuid: null, winner: "Vesper", winnerGuid: null,
  challenger: "w", stake: 200, start: 1000, rolls: [523, 87, 12, 9, 4, 1], rollCount: 6, endedAt: 1790000000 };

describe("calendrier des versements", () => {
  test("mercredi 5 h de Paris, heure d'hiver et d'été", () => {
    const w = tavernGrantTimes(new Date("2027-03-22T00:00:00Z"), new Date("2027-04-08T00:00:00Z"));
    expect(w.map(d => d.toISOString())).toEqual(["2027-03-24T04:00:00.000Z", "2027-03-31T03:00:00.000Z", "2027-04-07T03:00:00.000Z"]);
    expect(nextTavernGrant(new Date("2027-10-27T03:00:00Z")).toISOString()).toBe("2027-11-03T04:00:00.000Z");
    expect(tavernGrantTimes(new Date("2027-03-24T04:00:00Z"), new Date("2027-03-24T04:00:00Z"))).toEqual([]);
  });
  test("le prochain versement est strictement après l'instant donné", () => {
    expect(nextTavernGrant(new Date("2027-03-24T04:00:00Z")).toISOString()).toBe("2027-03-31T03:00:00.000Z");
    expect(nextTavernGrant(new Date("2027-10-27T02:59:59Z")).toISOString()).toBe("2027-10-27T03:00:00.000Z");
  });
});

describe("jets", () => {
  test("le perdant a fait le 1", () => {
    expect(checkDuelRolls(1000, [523, 87, 12, 9, 4, 1], "w")).toBe(true);
    expect(checkDuelRolls(1000, [523, 87, 12, 9, 4, 1], "l")).toBe(false);
    expect(checkDuelRolls(1000, [523, 600, 1], "l")).toBe(false);
    expect(checkDuelRolls(1000, [523, 87], "l")).toBe(false);
  });
  test("bords : départ, 1 en cours de route, liste vide", () => {
    expect(checkDuelRolls(1000, [1000, 1], "w")).toBe(true);
    expect(checkDuelRolls(1000, [1001, 1], "w")).toBe(false);
    expect(checkDuelRolls(1000, [5, 1, 1], "l")).toBe(false);
    expect(checkDuelRolls(1000, [], "l")).toBe(false);
    expect(checkDuelRolls(1000, [1], "l")).toBe(true);
  });
});

describe("ligne DL", () => {
  test("base 36, et ~nombre au-delà de 255 octets", () => {
    expect(duelLine(r)).toBe("DL;g;Vesper1a2b3;Gorrak;;Vesper;;w;200;1000;ej,2f,c,9,4,1;1790000000");
    const long = { ...r, rolls: Array.from({ length: 80 }, (_, i) => 999_999 - i).concat(1), rollCount: 81 };
    expect(duelLine(long).split(";")[10]).toBe("~81");
    expect(duelLine({ ...r, rolls: null, rollCount: 9 }).split(";")[10]).toBe("~9");
  });
  test("noms nettoyés", () => {
    expect(duelLine({ ...r, loser: "Gor;rak|x,y" }).split(";")[3]).toBe("Gor");
  });
});

describe("TB et TC", () => {
  test("soldes, homonymes, accusé", () => {
    const l = tavernLines({ season: 2, seasonStart: 1789000000, nextGrant: 1790100000,
      players: [{ names: ["Vesper", "Vespa"], balance: 2350, duels: 11 }, { names: ["Greta"], balance: 1000, duels: 0, dup: true }],
      counted: ["a1", "b2"], refused: ["c3"], ackSince: 1788500000 });
    expect(l).toEqual(["TB;2;1789000000;1790100000;Vesper+Vespa:2350:11,Greta?:1000:0", "TC;a1,b2;c3;1788500000"]);
  });
  test("rien à écrire : TB sans joueur et TC vide", () => {
    expect(tavernLines({ season: 1, seasonStart: 5, nextGrant: 6, players: [], counted: [], refused: [], ackSince: 4 })).toEqual(["TB;1;5;6;", "TC;;;4"]);
  });
  test("le budget coupe les derniers joueurs", () => {
    const players = Array.from({ length: 50 }, (_, i) => ({ names: [`Joueur${i}`], balance: 1000, duels: 1 }));
    const l = tavernLines({ season: 1, seasonStart: 5, nextGrant: 6, players, counted: [], refused: [], ackSince: 4 }, 200);
    expect(l[0]!.length).toBeLessThanOrEqual(200);
    expect(l[0]).toContain("Joueur0:1000:1");
    expect(l[0]).not.toContain("Joueur49");
    expect(l[0]!.endsWith(",")).toBe(false);
  });
  test("TC n'est jamais coupée : le budget ne limite que TB ; TB sans joueur et TC qui ne tiennent pas : aucune ligne", () => {
    const ids = Array.from({ length: 400 }, (_, i) => `Vesper${i.toString(36)}abcdef`);
    const players = Array.from({ length: 50 }, (_, i) => ({ names: [`Joueur${i}`], balance: 1000, duels: 1 }));
    const t = { season: 1, seasonStart: 5, nextGrant: 6, players, counted: ids, refused: [], ackSince: 4 };
    const tc = `TC;${ids.join(",")};;4`;
    const fit = new TextEncoder().encode(tc).length + 1 + "TB;1;5;6;".length;
    expect(tavernLines(t, fit)).toEqual(["TB;1;5;6;", tc]);
    expect(tavernLines(t, fit + 20)).toEqual(["TB;1;5;6;Joueur0:1000:1", tc]);
    expect(tavernLines(t, fit - 1)).toEqual([]);
    expect(tavernLines(t, 500)).toEqual([]);
  });
});

describe("bloc FRG", () => {
  const G = { id: "g", name: "Les Veilleurs" };
  const t = { season: 1, seasonStart: 5, nextGrant: 6, players: [{ names: ["Vesper"], balance: 1000, duels: 0 }], counted: [], refused: [], ackSince: 4 };
  test("TB et TC juste avant M, END inchangé, rien sans extras.tavern", () => {
    const base = groupAddonExport(G, 1, [], [], [], [], undefined, {}, [], undefined, { consumableSharers: ["Greta"] }).split("\n");
    const withT = groupAddonExport(G, 1, [], [], [], [], undefined, {}, [], undefined, { consumableSharers: ["Greta"], tavern: t }).split("\n");
    const m = withT.findIndex(x => x.startsWith("M;"));
    expect(withT.slice(m - 2, m)).toEqual(tavernLines(t));
    expect(withT[m - 3]).toBe("U;Greta");
    expect(withT.find(x => x.startsWith("END"))).toBe(base.find(x => x.startsWith("END")));
    expect(base.some(x => x.startsWith("TB;") || x.startsWith("TC;"))).toBe(false);
  });

  // Toutes les sections à leur plafond (Y, D, W/V, plan des soins) : la Taverne passe après (gestion de guilde d'abord)
  const enc = (s: string) => new TextEncoder().encode(s).length;
  const raids: GroupExportRaid[] = Array.from({ length: 20 }, (_, k) => ({
    id: `raid-${k}`, name: `Raid ${k}`, at: 100 + k * 3600, status: null, character: null, keepEmptySheets: true,
    signups: Array.from({ length: 40 }, (_, i) => ({ name: `Inscrit${k}x${i}`, status: "present" as const, at: 1790000000 })),
    bosses: Array.from({ length: 5 }, (_, b) => ({ name: `Boss ${b}`, encounterId: 600 + b, npcIds: [1000 + b], rows: [], strat: ["r".repeat(100), "s".repeat(100), "t".repeat(100)] })),
    heals: { plans: [{ n: 0, boss: "", encounterId: null, npcIds: [], version: 1, lines: Array.from({ length: 24 }, (_, i) => ({
      name: `Soigneur${i}`, tanks: ["Tank1", "Tank2"], groups: [1, 2], dispels: [], dispelOnly: false, note: "note de soin" })) }] },
  }));
  const bisLists = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Perso${i}`, main: true, spec: "Holy",
    slots: GEAR_SLOTS.map((slot, j) => ({ slot, bisId: 20000 + i * 100 + j, curId: 30000 + j, got: false })) }));
  const players = Array.from({ length: 300 }, (_, i) => ({ names: [`Joueur${i}`, `Alt${i}`], balance: 1000 + i, duels: i % 7 }));
  const block = (bis: number, tavern?: TavernExport) => groupAddonExport(G, 1, raids, [], [], [], undefined, { members: ["Vesper"] }, [], undefined, { bisLists: bisLists(bis), tavern });
  const kinds = (text: string, ...p: string[]) => text.split("\n").filter(l => p.some(x => l.startsWith(x)));
  const tavernOf = (n: number): TavernExport => ({ season: 1, seasonStart: 5, nextGrant: 6, players, ackSince: 4, refused: [],
    counted: Array.from({ length: n }, (_, i) => `Vesper${(1_000_000 + i).toString(36)}`) });

  test("toutes les sections au plafond : bloc sous MAX_SHARED_BYTES, plan des soins inchangé, ni TB ni TC faute de place", () => {
    const t = tavernOf(268); // TC de près de 3 000 octets, comme le site au plus
    expect(enc(tavernLines(t)[1]!)).toBeGreaterThan(2900);
    expect(enc(tavernLines(t)[1]!)).toBeLessThanOrEqual(3000);
    const off = block(200), on = block(200, t);
    expect(kinds(off, "W;").reduce((n, l) => n + enc(l) + 1, 0)).toBeGreaterThan(23_000); // BiS au plafond
    expect(kinds(off, "Y;").length).toBeGreaterThan(0);
    expect(enc(on)).toBeLessThanOrEqual(MAX_SHARED_BYTES);
    expect(kinds(on, "G;", "A;")).toEqual(kinds(off, "G;", "A;"));
    expect(kinds(on, "G;", "A;").length).toBeGreaterThan(0);
    expect(kinds(on, "TB;", "TC;")).toEqual([]);
    expect(on).toBe(off);
  });

  test("place pour TC mais pas pour tout TB : TC entière, TB coupé, plan des soins inchangé", () => {
    const off = block(50);
    const free = MAX_SHARED_BYTES - enc(off);
    // réglage du cas : de la place pour TC, moins que pour TB et TC sous MAX_TAVERN_BYTES
    expect(free).toBeGreaterThan(3500);
    expect(free).toBeLessThan(MAX_TAVERN_BYTES - 500);
    const t = tavernOf(268);
    const on = block(50, t);
    expect(enc(on)).toBeLessThanOrEqual(MAX_SHARED_BYTES);
    expect(MAX_SHARED_BYTES - enc(on)).toBeLessThan(60); // TB coupé par la place du bloc, pas par MAX_TAVERN_BYTES
    expect(kinds(on, "G;", "A;")).toEqual(kinds(off, "G;", "A;"));
    const [tb, tc] = kinds(on, "TB;", "TC;");
    expect(tc).toBe(tavernLines(t)[1]);
    expect(tb!.startsWith("TB;1;5;6;Joueur0+Alt0:1000:0")).toBe(true);
    expect(tb!.split(";")[4]!.split(",").length).toBeLessThan(players.length);
  });

  test("assez de place : TB et TC comme tavernLines, le reste du bloc inchangé", () => {
    const t = tavernOf(20);
    const off = block(0), on = block(0, t);
    expect(kinds(on, "TB;", "TC;")).toEqual(tavernLines(t));
    expect(on.split("\n").filter(l => !l.startsWith("TB;") && !l.startsWith("TC;"))).toEqual(off.split("\n"));
  });
});

describe("lecture de DL (FRC)", () => {
  const frc = (...dl: string[]) => {
    const p = parseCharacterExport(sealText(["FRC;2;Vesper;Forever EU;DRUID;Tauren;12;Horde;1790000000;1.10.0;;", ...dl, `END;${dl.length}`].join("\n")));
    if (!p.ok) throw new Error(p.error);
    return p.data.duels;
  };
  const good = "DL;g;Vesper1a2b3;Gorrak;;Vesper;;w;200;1000;ej,2f,c,9,4,1;1790000000";
  test("ligne valide", () => {
    expect(frc(good)).toEqual([r]);
  });
  test("lignes invalides ignorées", () => {
    const bad = [
      good.replace(";200;", ";0;"), good.replace(";1000;ej", ";1;ej"), good.replace(";1000;ej", ";1000001;ej"),
      good.replace("Gorrak", ""), good.replace("Vesper;;w", ";;w"), good.replace(";w;", ";x;"),
      good.replace("ej,2f,c,9,4,1", "~0"), good.replace("ej,2f,c,9,4,1", "ej,0"), good.replace("ej,2f,c,9,4,1", "e!"),
      good.replace("1790000000", "0"), good.replace("1790000000", "abc"),
      good.replace("Vesper1a2b3", "Ves,per"), good.replace("Vesper1a2b3", "Ves per"), good.replace("Vesper1a2b3", "V".repeat(41)),
      good.replace(";200;", ";1000000001;"), good.replace(";200;", ";99999999999;"),
      good.replace("ej,2f,c,9,4,1", "~201"), good.replace("ej,2f,c,9,4,1", "ej,zzzzzz,1"), good.replace("ej,2f,c,9,4,1", "ej,rt,1"),
    ];
    for (const b of bad) expect(frc(b)).toEqual([]);
  });
  test("bornes : mise 1 000 000 000, identifiant de 40 signes, ~200, jet égal au départ", () => {
    expect(frc(good.replace(";200;", ";1000000000;"))).toHaveLength(1);
    expect(frc(good.replace("Vesper1a2b3", "a-B_9".repeat(8)))).toHaveLength(1);
    expect(frc(good.replace("ej,2f,c,9,4,1", "~200"))).toHaveLength(1);
    expect(frc(good.replace("ej,2f,c,9,4,1", "rs,1"))).toHaveLength(1); // 1000 = « rs »
  });
  test("~n : jets inconnus, GUID lu, doublon écarté", () => {
    const d = frc("DL;g;d1;Gorrak;Player-4453-0A1B2C3D;Vesper;;l;50;1000;~7;1790000000", "DL;g;d1;Gorrak;;Vesper;;l;50;1000;~7;1790000000");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ rolls: null, rollCount: 7, challenger: "l", stake: 50 });
    expect(d[0]!.loserGuid).not.toBeNull();
  });
  test("50 duels au plus", () => {
    expect(frc(...Array.from({ length: 60 }, (_, i) => good.replace("Vesper1a2b3", `d${i}`)))).toHaveLength(50);
  });
});
