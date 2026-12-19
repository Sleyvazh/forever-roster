import { describe, expect, it } from "vitest";
import { journalAddonExport, MAX_JOURNAL_BYTES, type JournalExport } from "./journal-export";
import { canonicalGroupBlock, groupBlockSignature, splitGroupBlocks } from "./share";
import { testSigner, verifyWithTestKey } from "./test-signer";

/**
 * Bloc du Journal de raid (FRJ, addon 1.12.0) : plans de salle (P, Q), place des boss (K), chances (C), retouches de la
 * tactique (E), persos de la guilde (M) et signature (Z). Noms fictifs. L'exemple signé addon/tests/sample.frj est écrit
 * ici pour les tests Lua de l'addon (même clé de test et même guilde que sample.frg).
 */

type Fs = { writeFileSync(p: URL, s: string): void };
const fs = () => import(/* @vite-ignore */ ["node", "fs"].join(":")) as Promise<Fs>;
const sample = (name: string) => new URL(`../../../addon/tests/${name}`, import.meta.url);

const G1 = { id: "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b", name: "Les Veilleurs" };
const R1 = "6b3a4f5e-d6c7-48b9-ac9d-8e7f6a5b4c3d", R2 = "7c4b5a6f-e7d8-49ca-bdae-9f8a7b6c5d4e";
const AT = 1_794_000_000;
/** Mêmes persos que le premier groupe de sample.frg. */
const MEMBERS = ["Thalwen", "Greta Coulé", "Brindille", "Tournicoti", "Greta Coulé"];
const EMPTY: JournalExport = { plans: [], edits: [], places: [], chances: [] };
const bytes = (s: string) => new TextEncoder().encode(s).length;

const SAMPLE: JournalExport = {
  plans: [{ raidId: R2, at: AT + 86400, bosses: [{ boss: "ony:onyxia", version: 1765000000, positions: [
    { marker: 1, role: "t", x: 500, y: 120, name: "Tank d'Onyxia", names: ["Gorrak"] },
    { marker: 2, role: "t", x: 520, y: 760, name: "Adds de l'entrée", names: ["Brakka"] },
    { marker: 3, role: "h", x: 480, y: 300, name: "Soins", names: ["Ysalis Lunevive", "Thalion"] },
    { marker: 4, role: "r", x: 250, y: 400, name: "Distance gauche", names: ["Vex", "Pikou", "Orvane"] },
    { marker: 5, role: "m", x: 560, y: 180, name: "Mêlée au flanc", names: ["Greta Coulé", "Nyssaël"] },
  ] }] }],
  edits: [
    { boss: "ony:onyxia", block: "tank", version: 1765000100, lines: ["Gorrak tient Onyxia dos au mur", "Phase 3 : la ramener au nord"] },
    { boss: "ony:onyxia", block: "spells", version: 1765000200, lines: ["Souffle de flammes : jamais devant elle"] },
  ],
  places: [{ boss: "ony:onyxia", sheet: 1, x: 512, y: 430, frame: { x: 300, y: 250, w: 420, h: 360 } }],
  chances: [{ boss: "ony:onyxia", kills: 12, items: { 18205: 3, 17078: 1 } }],
};

describe("bloc du Journal (FRJ)", () => {
  it("écrit P, Q, K, C, E et compte END ; écrit addon/tests/sample.frj (1 plan de 5 positions, 2 retouches, 1 place, 1 chance)", async () => {
    const { sign } = await testSigner();
    const text = journalAddonExport(G1, AT, SAMPLE, { members: MEMBERS, sign });
    const lines = text.split("\n");
    expect(lines[0]).toBe(`FRJ;1;${G1.id};${AT};Les Veilleurs`);
    expect(lines.slice(1, -2)).toEqual([
      `P;${R2};1;ony:onyxia;1765000000`,
      `Q;${R2};1;1;t;500;120;Tank d'Onyxia;Gorrak`,
      `Q;${R2};1;2;t;520;760;Adds de l'entrée;Brakka`,
      `Q;${R2};1;3;h;480;300;Soins;Ysalis,Thalion`,
      `Q;${R2};1;4;r;250;400;Distance gauche;Vex,Pikou,Orvane`,
      `Q;${R2};1;5;m;560;180;Mêlée au flanc;Greta,Nyssaël`,
      "K;ony:onyxia;1;512;430;300;250;420;360",
      "C;ony:onyxia;12;17078:1,18205:3",
      "E;ony:onyxia;tank;1765000100;Gorrak tient Onyxia dos au mur|Phase 3 : la ramener au nord",
      "E;ony:onyxia;spells;1765000200;Souffle de flammes : jamais devant elle",
      "M;Brindille,Greta,Thalwen,Tournicoti",
    ]);
    expect(lines.at(-2)).toMatch(/^Z;a3de5db8;[A-Za-z0-9+/]+={0,2}$/);
    expect(lines.at(-1)).toBe("END;10");
    // Signature vérifiable sur la forme canonique (celle que Sh.Parse calcule avec kind = "FRJ")
    expect(await verifyWithTestKey(canonicalGroupBlock(text, "FRJ"), groupBlockSignature(text)!.signature)).toBe(true);
    expect(canonicalGroupBlock(text, "FRJ")).toBe(lines.slice(0, -2).join("\n"));
    // Le FRJ placé avant les FRG ne gêne pas leur découpe
    expect(splitGroupBlocks(`${text}\nFRG;1;g;1;G\nEND;0`, "FRJ")).toEqual([text]);
    (await fs()).writeFileSync(sample("sample.frj"), `${text}\n`);
  });

  it("place sans cadre : quatre champs vides ; coordonnées entières de 0 à 1000 ; marqueur de 1 à 8", () => {
    const text = journalAddonExport(G1, AT, { ...EMPTY,
      places: [{ boss: "hyjal:archimonde", sheet: 2, x: 1200.4, y: -3, frame: null }],
      plans: [{ raidId: R1, at: AT, bosses: [{ boss: "hyjal:archimonde", version: 1, positions: [{ marker: 12, role: "a", x: 33.6, y: 1001, name: "Puits", names: [] }] }] }] }, {});
    expect(text.split("\n")).toContain("K;hyjal:archimonde;2;1000;0;;;;");
    expect(text.split("\n")).toContain(`Q;${R1};1;8;a;34;1000;Puits;`);
    expect(text.split("\n").at(-1)).toBe("END;3");
    expect(text).not.toContain("\nZ;");
  });

  it("rien à dire → chaîne vide", () => {
    expect(journalAddonExport(G1, AT, EMPTY, { members: MEMBERS })).toBe("");
    expect(journalAddonExport(G1, AT, { ...EMPTY, plans: [{ raidId: R1, at: AT, bosses: [] }] }, { members: MEMBERS })).toBe("");
  });

  it("un point ou un nom de position avec ; ou | est nettoyé", () => {
    const text = journalAddonExport(G1, AT, { ...EMPTY,
      plans: [{ raidId: R1, at: AT, bosses: [{ boss: "ony:onyxia", version: 1, positions: [
        { marker: 1, role: "m", x: 1, y: 2, name: "Gauche;|cffff0000rouge|r\nici", names: ["Vex;Pikou", "Or,vane|x"] }] }] }],
      edits: [{ boss: "ony:onyxia", block: "heal", version: 2, lines: ["Soigner; vite|fort", "  ", "Deux\nlignes"] }],
      chances: [{ boss: "ony:onyxia", kills: 3, items: {} }] }, {});
    const lines = text.split("\n");
    const q = lines.find(l => l.startsWith("Q;"))!;
    expect(q.split(";")).toHaveLength(9);
    expect(q).not.toContain("|");
    expect(q.split(";")[7]!.length).toBeLessThanOrEqual(24);
    expect(q.split(";")[8]).toBe("Vex,Orvane");
    expect(lines).toContain("E;ony:onyxia;heal;2;Soigner vite fort|Deux lignes");
    expect(lines).toContain("C;ony:onyxia;3;");
  });

  it("un bloc de tactique vidé part comme une retouche vide (« E;<boss>;<bloc>;<version>; ») : l'addon n'affiche alors pas la base", () => {
    const text = journalAddonExport(G1, AT, { ...EMPTY, edits: [{ boss: "ony:onyxia", block: "tank", version: 3, lines: [] }] }, {});
    expect(text.split("\n")).toContain("E;ony:onyxia;tank;3;");
  });

  it("débordement : 13 plans à 40 joueurs + 110 retouches → sous 59 000 octets, plans du raid le plus proche complets, signature valide", async () => {
    const { sign } = await testSigner();
    const people = Array.from({ length: 40 }, (_, i) => `Personnage${i + 1}`);
    const plan = (boss: string, version: number) => ({ boss, version, positions: Array.from({ length: 8 }, (_, m) => ({
      marker: m + 1, role: (["t", "h", "m", "r", "a"] as const)[m % 5]!, x: 100 * m, y: 50 * m, name: `Position numéro ${m + 1}`,
      names: people.slice(m * 5, m * 5 + 5) })) });
    const NEAR = "00000000-0000-4000-8000-00000000000a", FAR = "00000000-0000-4000-8000-00000000000b", OTHER = "00000000-0000-4000-8000-00000000000c";
    const data: JournalExport = {
      // Ordre donné : le plus lointain d'abord, pour vérifier que le plus proche de generatedAt passe en premier
      plans: [
        { raidId: FAR, at: AT + 7 * 86400, bosses: Array.from({ length: 4 }, (_, i) => plan(`bd:boss ${i}`, 10 + i)) },
        { raidId: NEAR, at: AT + 3600, bosses: Array.from({ length: 5 }, (_, i) => plan(`hyjal:boss ${i}`, 20 + i)) },
        { raidId: OTHER, at: AT + 2 * 86400, bosses: Array.from({ length: 4 }, (_, i) => plan(`ony:boss ${i}`, 30 + i)) },
      ],
      edits: Array.from({ length: 110 }, (_, i) => ({ boss: `hyjal:boss ${i % 22}`, block: (["tank", "heal", "melee", "ranged", "spells"] as const)[i % 5]!,
        version: 1000 + i, lines: Array.from({ length: 5 }, (_, k) => `Point ${k + 1} de la retouche ${i} : `.padEnd(160, "x")) })),
      places: Array.from({ length: 22 }, (_, i) => ({ boss: `hyjal:boss ${i}`, sheet: 1, x: i, y: i, frame: { x: 1, y: 2, w: 3, h: 4 } })),
      chances: Array.from({ length: 22 }, (_, i) => ({ boss: `hyjal:boss ${i}`, kills: 10 + i, items: { 30000: 1, 30001: 2 } })),
    };
    const text = journalAddonExport(G1, AT, data, { members: people, sign });
    expect(bytes(text)).toBeLessThanOrEqual(MAX_JOURNAL_BYTES);
    const lines = text.split("\n");
    const p = lines.filter(l => l.startsWith("P;")), q = lines.filter(l => l.startsWith("Q;"));
    // Plans du raid le plus proche : tous, entiers (8 positions chacun)
    expect(p.filter(l => l.includes(NEAR))).toHaveLength(5);
    for (let n = 1; n <= 5; n++) expect(q.filter(l => l.startsWith(`Q;${NEAR};${n};`))).toHaveLength(8);
    // Jamais un plan coupé : chaque P a ses 8 Q
    for (const l of p) { const [, raid, n] = l.split(";"); expect(q.filter(x => x.startsWith(`Q;${raid};${n};`))).toHaveLength(8); }
    // Places et chances passent avant les retouches ; les retouches remplissent le reste ; plans lointains laissés de côté
    expect(lines.filter(l => l.startsWith("K;"))).toHaveLength(22);
    expect(lines.filter(l => l.startsWith("C;"))).toHaveLength(22);
    const e = lines.filter(l => l.startsWith("E;"));
    expect(e.length).toBeGreaterThan(0);
    expect(e.length).toBeLessThan(110);
    expect(e[0]).toContain(";1000;");
    expect(p.filter(l => !l.includes(NEAR))).toHaveLength(0);
    expect(lines.at(-1)).toBe(`END;${lines.filter(l => /^[PQKCE];/.test(l)).length}`);
    expect(await verifyWithTestKey(canonicalGroupBlock(text, "FRJ"), groupBlockSignature(text)!.signature)).toBe(true);
    // Sans retouches, les plans des autres raids passent, le plus proche d'abord
    const fewer = journalAddonExport(G1, AT, { ...data, edits: [] }, { members: people, sign }).split("\n").filter(l => l.startsWith("P;")).map(l => l.split(";")[1]);
    expect([...new Set(fewer)]).toEqual([NEAR, OTHER, FAR]);
  });
});
