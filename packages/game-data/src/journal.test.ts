import { describe, expect, it } from "vitest";
import {
  BASE_TACTICS, journalBosses, journalBossKey, journalLua, JOURNAL_RAIDS, matchJournalBoss, mergeTactic, sanitizeTacticBlock,
  TACTIC_BLOCKS, TACTIC_LIMITS, type Tactic,
} from "./journal";
import { RAID_TOKENS } from "./raid-loot";

/** Catalogue du Journal de raid. L'exemple Lua de l'addon (JournalData.lua) est écrit ici, vérifié par la CI. */

type Fs = { writeFileSync(p: URL, s: string): void };
const fs = () => import(/* @vite-ignore */ ["node", "fs"].join(":")) as Promise<Fs>;

const tactic = (over: Partial<Tactic> = {}): Tactic => ({ phases: ["P1"], tank: ["a"], heal: ["b"], melee: ["c"], ranged: ["d"], spells: ["Souffle : feu"], ...over });

describe("catalogue du Journal", () => {
  it("trois raids, 9 + 13 + 1 boss, dans l'ordre du catalogue", () => {
    expect(JOURNAL_RAIDS.map(k => journalBosses(k).length)).toEqual([9, 13, 1]);
    expect(journalBosses("ony")[0]).toMatchObject({ key: "ony:onyxia", encounterId: 1084, npcIds: [10184] });
    expect(journalBosses("bd")[0]!.name).toBe("Chillhowl");
    expect(journalBosses("zzz")).toEqual([]);
    expect(journalBosses("mc")).toEqual([]);
  });

  it("le butin d'Onyxia : la table du site puis le jeton de tête", () => {
    const loot = journalBosses("ony")[0]!.loot;
    expect(loot.slice(0, 2)).toEqual([17064, 17068]);
    const heads = Object.entries(RAID_TOKENS).filter(([, t]) => t.slot === "Head").map(([id]) => Number(id));
    expect(heads).toHaveLength(3);
    expect(loot.slice(-3)).toEqual(heads);
  });

  it("Umbrinoth, le boss caché de Barrow Deeps : dernier de la liste, avec sa table de butin", () => {
    const boss = journalBosses("bd").at(-1)!;
    expect(boss).toMatchObject({ key: "bd:umbrinoth", name: "Umbrinoth" });
    expect(boss.loot).toHaveLength(23);
    expect(boss.loot).toContain(278913); // Umbrinoth's Heart
    expect(matchJournalBoss("bd", "Umbrinoth")).toBe("bd:umbrinoth");
  });

  it("un alias retrouve le boss, un nom inconnu rend null", () => {
    const aliases = { "ony:onyxia": ["Onyxia the Brood Mother"] };
    expect(journalBossKey("ony", "Onyxia")).toBe("ony:onyxia");
    expect(matchJournalBoss("ony", "ONYXIA")).toBe("ony:onyxia");
    expect(matchJournalBoss("ony", "Onyxia the Brood Mother")).toBeNull();
    expect(matchJournalBoss("ony", "Onyxia the Brood Mother", aliases)).toBe("ony:onyxia");
    expect(matchJournalBoss("ony", "Zzz")).toBeNull();
    expect(matchJournalBoss("mc", "Ragnaros")).toBeNull();
  });
});

describe("tactiques", () => {
  it("chaque tactique de base respecte les plafonds, a ses deux langues, une référence https et une date", () => {
    for (const [key, t] of Object.entries(BASE_TACTICS)) {
      expect(journalBosses(key.split(":")[0]!).some(b => b.key === key)).toBe(true);
      expect(t.ref).toMatch(/^https:\/\//);
      expect(t.at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const lang of [t.fr, t.en]) {
        expect(lang.phases.length).toBeGreaterThan(0);
        expect(lang.phases.length).toBeLessThanOrEqual(TACTIC_LIMITS.phases);
        for (const p of lang.phases) expect(p.length).toBeLessThanOrEqual(TACTIC_LIMITS.phase);
        for (const block of TACTIC_BLOCKS) {
          const max = block === "spells" ? TACTIC_LIMITS.spells : TACTIC_LIMITS.points;
          expect(lang[block].length).toBeGreaterThan(0);
          expect(lang[block].length).toBeLessThanOrEqual(max);
          for (const line of lang[block]) {
            expect(line.length).toBeLessThanOrEqual(TACTIC_LIMITS.point);
            expect(line).not.toMatch(/[;|\n]/);
          }
        }
        expect(lang.spells.every(s => s.includes(" : ") || s.includes(": "))).toBe(true);
      }
      expect(t.fr.phases.length).toBe(t.en.phases.length);
    }
  });

  it("au moins 18 des 23 boss ont une tactique", () => {
    const keys = JOURNAL_RAIDS.flatMap(r => journalBosses(r).map(b => b.key));
    expect(keys).toHaveLength(23);
    expect(keys.filter(k => BASE_TACTICS[k]).length).toBeGreaterThanOrEqual(18);
    expect(Object.keys(BASE_TACTICS).every(k => keys.includes(k))).toBe(true);
  });

  it("mergeTactic : un bloc retouché remplace le bloc de base, les autres restent", () => {
    const base = tactic();
    const merged = mergeTactic(base, { tank: ["Greta tient le boss"] });
    expect(merged).toEqual({ ...base, tank: ["Greta tient le boss"] });
    expect(mergeTactic(base, {})).toEqual(base);
    expect(mergeTactic(null, { heal: ["x"] })).toEqual({ phases: [], tank: [], heal: ["x"], melee: [], ranged: [], spells: [] });
    expect(mergeTactic(base, { melee: [] }).melee).toEqual([]);
  });

  it("mergeTactic rend des tableaux neufs : y ajouter ne touche ni la base ni la tactique vide", () => {
    const base = tactic();
    const out = mergeTactic(base, {});
    for (const k of ["phases", ...TACTIC_BLOCKS] as const) { expect(out[k]).not.toBe(base[k]); out[k].push("ajout"); }
    expect(base).toEqual(tactic());
    const real = BASE_TACTICS["ony:onyxia"]!.fr;
    const before = JSON.stringify(real);
    mergeTactic(real, {}).tank.push("ajout");
    expect(JSON.stringify(real)).toBe(before);
    mergeTactic(null, {}).heal.push("ajout");
    expect(mergeTactic(null, {}).heal).toEqual([]);
  });

  it("sanitizeTacticBlock coupe à 5 points de 160 caractères et retire ; | et les retours à la ligne", () => {
    const six = ["1", "2", "3", "4", "5", "6"];
    expect(sanitizeTacticBlock(six, "tank")).toEqual(["1", "2", "3", "4", "5"]);
    expect(sanitizeTacticBlock(Array.from({ length: 10 }, (_, i) => `s${i} : x`), "spells")).toHaveLength(8);
    expect(sanitizeTacticBlock(["a".repeat(200)], "heal")[0]).toHaveLength(160);
    expect(sanitizeTacticBlock(["un;deux|trois\nquatre", "  ", ""], "melee")).toEqual(["un deux trois quatre"]);
  });
});

describe("fichier Lua pour l'addon", () => {
  it("JournalData.lua est à jour", async () => {
    const lua = journalLua();
    expect(lua).toContain("ns.JournalData = ");
    expect(lua).toContain("ne pas modifier");
    expect(lua).toContain('key = "ony:onyxia"');
    expect(lua).toContain("mapId = 249");
    expect(lua.match(/\{ key = "[a-z]+:/g)).toHaveLength(23);
    (await fs()).writeFileSync(new URL("../../../addon/ForeverRoster/JournalData.lua", import.meta.url), lua);
  });
});
