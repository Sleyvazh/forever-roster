import { describe, expect, it } from "vitest";
import { groupAddonExport, MAX_SIGNUP_BYTES, type GroupExportExtras, signupsLine, type GroupExportBank, type GroupExportOuting, type GroupExportRaid, type GroupExportSignup } from "./addon";
import { buildRRG, type RosterGroupRaid } from "./roster-addon";
import { canonicalGroupBlock, groupBlockSignature, sealGroupBlock, splitGroupBlocks, type GroupBlockSigner } from "./share";
import { TEST_KEY_ID, testSigner, verifyWithTestKey } from "./test-signer";

/**
 * Partage entre joueurs (signature du site) : lignes M et Z des blocs RRG et FRG, forme canonique signée.
 * Noms fictifs. L'exemple FRG signé (addon/tests/sample.frg) est écrit ici pour les tests Lua de l'addon.
 */

type Fs = { writeFileSync(p: URL, s: string): void };
const fs = () => import(/* @vite-ignore */ ["node", "fs"].join(":")) as Promise<Fs>;
const sample = (name: string) => new URL(`../../../addon/tests/${name}`, import.meta.url);

const G1 = { id: "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b", name: "Les Veilleurs" };
const G2 = { id: "5a2f3e4d-c5b6-47a8-9b8c-7d6e5f4a3b2c", name: "Les Retardataires" };
const R1 = "6b3a4f5e-d6c7-48b9-ac9d-8e7f6a5b4c3d", R2 = "7c4b5a6f-e7d8-49ca-bdae-9f8a7b6c5d4e";
const AT = 1_794_000_000;
/** Liste des inscrits de l'échantillon (ligne Y) : Thalwen est porté par deux joueurs du groupe (« Thalwen? »). */
const SIGNUPS: GroupExportSignup[] = [
  { name: "Greta Coulé", status: "present", at: AT - 3600 },
  { name: "Thalwen", status: "late", at: AT - 1800, dup: true },
  { name: "Brindille", status: "tentative", at: AT - 600 },
];

/** FRG d'un joueur : `me` donne son inscription (statut, perso) à chaque raid. */
const frg = (me: [GroupExportRaid["status"], string | null][], sign?: GroupBlockSigner, outings: GroupExportOuting[] = [], bank?: GroupExportBank, extras?: GroupExportExtras) =>
  groupAddonExport(G1, AT, [
    { id: R1, name: "Molten Core", at: AT + 86400, status: me[0]![0], character: me[0]![1], lootMode: "softres", signups: SIGNUPS,
      reserves: [{ itemId: 18814, by: [{ name: "Greta Coulé", bonus: 10 }, { name: "Thalwen", bonus: 0 }] }] },
    { id: R2, name: "Onyxia", at: 0, status: me[1]![0], character: me[1]![1], lootMode: "council", council: ["Thalwen", "Brindille"], signups: SIGNUPS },
  ],
  [{ itemId: 15090, recipe: "Warbear Woolies", wanted: ["Greta Coulé"], known: ["Tournicoti"] }],
  [{ itemId: 16866, characters: ["Thalwen"] }],
  ["Thalwen"],
  { short: "saison", label: "depuis le 05/10/2026", entries: [{ names: ["Greta Coulé", "Brindille"], n: 2 }, { names: ["Thalwen"], n: 1 }] },
  { members: ["Thalwen", "Greta Coulé", "Brindille", "Tournicoti", "Greta Coulé"], sign }, outings, bank, extras);

/** Les deux sorties de l'échantillon du contrat (lignes X), mises dans sample.frg pour les tests Lua. */
const OUTINGS: GroupExportOuting[] = [
  { id: "0f6c1d2e-0000-4000-8000-000000000001", at: 1792105200, dungeon: "gnomeregan", title: "Gnomeregan", min: 29, max: 38, creator: "Pikou",
    places: { tank: 1, heal: 1, dps: 3 }, tanks: [{ name: "Bramm" }], heals: [{ name: "Kaelys" }],
    dps: [{ name: "Pikou" }, { name: "Tiblou" }, { name: "mirka", guest: true }], waiting: [{ role: "Heal", name: "Brindille" }],
    note: "Toutes les quêtes : prenez-les avant d'entrer." },
  { id: "0f6c1d2e-0000-4000-8000-000000000002", at: 0, dungeon: "other", title: "Élite de la Vallée", min: null, max: null, creator: "Torvin",
    places: { tank: 1, heal: 1, dps: 3 }, tanks: [{ name: "Torvin" }], heals: [], dps: [], waiting: [], note: "" },
];

/** Demandes de retrait (lignes Q) et banquier (ligne H) de l'échantillon du contrat, mises dans sample.frg pour les tests Lua. */
const BANK: GroupExportBank = {
  requests: [
    { id: "0b5a1c2d-0000-4000-8000-000000000001", who: "Nessa Flotsombre", itemId: 8170, quantity: 10, status: "pending", by: "" },
    { id: "0b5a1c2d-0000-4000-8000-000000000002", who: "Vex Ombrelame", itemId: 10940, quantity: 5, status: "prepared", by: "Kaeldra" },
  ],
  bankers: ["Gorrak Fendroc"],
};

/** BiS et quêtes en jeu (lignes W, V, J, K, addon 1.7.8) de l'échantillon du contrat, mises dans sample.frg pour les tests Lua. */
const EXTRAS: GroupExportExtras = {
  bisLists: [
    { name: "Thalwen", main: true, spec: "Feral Cat", slots: [
      { slot: "Head", bisId: 8345, curId: 8345, got: false }, { slot: "Back", bisId: 13340, curId: 15138, got: false },
      { slot: "Waist", bisId: 280051, curId: 16712, got: false }, { slot: "Trinket 2", bisId: 13965, curId: null, got: true }] },
    { name: "Brindille", main: true, spec: "Frost", slots: [{ slot: "Back", bisId: 13340, curId: 0, got: false }] },
  ],
  sources: [
    { itemId: 8345, kind: "craft", profession: "Leatherworking" },
    { itemId: 13340, kind: "drop", where: "Stratholme", npc: "Baron Rivendare", mapId: 329 },
    { itemId: 280051, kind: "quest", where: "Blackrock Spire", npc: "Feralheart" },
    { itemId: 13965, kind: "drop", where: "Upper Blackrock Spire", npc: "General Drakkisath", mapId: 229 },
  ],
  quests: [{
    id: "0c1d2e3f-0000-4000-8000-000000000001", type: "collect", title: "20 Cuir épais pour la guilde", giver: "Brisa Fendlune", reward: "5 po",
    dueAt: 1794086400, free: 1, places: 2, itemId: 8169, qty: 20, objective: "", minLevel: null,
    takers: [{ names: ["Thalwen"], state: "taken" }],
  }],
};

const rrgRaid = (status: RosterGroupRaid["status"], character: RosterGroupRaid["character"]): RosterGroupRaid =>
  ({ id: R1, name: "Flèche du Vide", at: AT + 86400, difficulty: "heroic", size: 20, status, character, lootMode: "council" });
const rrg = (raid: RosterGroupRaid, sign?: GroupBlockSigner) => buildRRG(G1, AT, [raid], {
  council: [{ name: "Kaeldra", realm: "Hyjal" }],
  members: [{ name: "Tharok", realm: "Conseil des Ombres" }, { name: "Kaeldra", realm: "Hyjal" }, { name: "kaëldra", realm: "hyjal" }, { name: "Vex", realm: "Kael'Thas" }],
}, sign);

describe("ligne M : persos du groupe", () => {
  it("FRG : prénoms en jeu comme la ligne O (sans doublon, triés), après toutes les lignes, hors du compte de END", () => {
    const lines = frg([["present", "Greta Coulé"], [null, null]]).split("\n");
    expect(lines.slice(-2)).toEqual(["M;Brindille,Greta,Thalwen,Tournicoti", "END;4"]);
    // Ancien addon : END compte les lignes R, P et B seulement
    expect(lines.filter(l => /^[RPB];/.test(l)).length).toBe(4);
    expect(lines.indexOf("M;Brindille,Greta,Thalwen,Tournicoti")).toBe(lines.length - 2);
  });

  it("RRG : Prénom-Royaume comme la ligne O, après D, hors du compte de END", () => {
    const lines = rrg(rrgRaid("present", { name: "Kaeldra", realm: "Hyjal" })).split("\n");
    expect(lines.slice(1)).toEqual([
      `R;${R1};${AT + 86400};Flèche du Vide;heroic;20;present;Kaeldra-Hyjal;council`,
      "O;Kaeldra-Hyjal",
      "M;Kaeldra-Hyjal,Tharok-ConseildesOmbres,Vex-Kael'Thas",
      "END;1",
    ]);
  });

  it("toujours là, même vide et même sans signature", () => {
    expect(groupAddonExport(G2, 1, [], []).split("\n")).toEqual([`FRG;1;${G2.id};1;Les Retardataires`, "M;", "END;0"]);
    expect(buildRRG(G2, 1, []).split("\n")).toEqual([`RRG;1;${G2.id};1;Les Retardataires`, "M;", "END;0"]);
  });
});

describe("ligne Y : liste des inscrits", () => {
  it("ligne Y : liste des inscrits, homonymes marqués, hors du compte de END", () => {
    expect(signupsLine(R1, [
      { name: "Greta Coulé", status: "present", at: 1794000100 },
      { name: "Thalwen", status: "late", at: 1794000200, dup: true },
    ])).toBe(`Y;${R1};Greta:present:1794000100,Thalwen?:late:1794000200`);
    // Une ligne Y présente veut dire « liste connue » : elle est écrite même vide
    expect(signupsLine(R2, [])).toBe(`Y;${R2};`);

    const lines = frg([["present", "Greta Coulé"], [null, null]]).split("\n");
    const y = lines.filter(l => l.startsWith("Y;"));
    // Une ligne Y par raid, dans l'ordre des lignes R, juste avant M ; END ne les compte pas
    expect(y).toEqual([
      `Y;${R1};Greta:present:${AT - 3600},Thalwen?:late:${AT - 1800},Brindille:tentative:${AT - 600}`,
      `Y;${R2};Greta:present:${AT - 3600},Thalwen?:late:${AT - 1800},Brindille:tentative:${AT - 600}`,
    ]);
    expect(lines.slice(-4, -2)).toEqual(y);
    expect(lines.slice(-2)).toEqual(["M;Brindille,Greta,Thalwen,Tournicoti", "END;4"]);
  });

  it("prénom en jeu sans « , : ? ; | » ; entrées sans prénom omises ; sans tableau, pas de ligne Y", () => {
    expect(signupsLine(R1, [
      { name: "Gre,ta|:; Coulé", status: "alt", at: 5 },
      { name: " ?;|,: ", status: "present", at: 6 },
      { name: "", status: "absent", at: 7 },
      { name: "Kae?lys", status: "bench", at: 8, dup: true },
    ])).toBe(`Y;${R1};Greta:alt:5,Kaelys?:bench:8`);
    const raid = (signups?: GroupExportSignup[]): GroupExportRaid => ({ id: R1, name: "Molten Core", at: 0, status: null, character: null, signups });
    expect(groupAddonExport(G1, AT, [raid()], []).split("\n").filter(l => l.startsWith("Y;"))).toEqual([]);
    expect(groupAddonExport(G1, AT, [raid([])], []).split("\n")).toEqual([
      `FRG;1;${G1.id};${AT};Les Veilleurs`, `R;${R1};0;Molten Core;;;`, `Y;${R1};`, "M;", "END;1",
    ]);
  });

  it("16 000 octets au plus de lignes Y, dans l'ordre des raids : les raids suivants n'en ont pas ; le bloc reste signé", async () => {
    const { sign } = await testSigner();
    const bytes = (l: string) => new TextEncoder().encode(l).length + 1; // octets UTF-8, saut de ligne compris
    // 120 inscrits aux prénoms accentués (la limite compte des octets, pas des caractères)
    const many: GroupExportSignup[] = Array.from({ length: 120 }, (_, i) => ({ name: `Élodïe${i}`, status: "present", at: AT + i }));
    // 15 raids : les 5 premiers avec 120 inscrits, les 10 suivants sans inscrit (leur ligne Y vide tiendrait encore)
    const raids: GroupExportRaid[] = Array.from({ length: 15 }, (_, i) => ({
      id: `7c4b5a6f-e7d8-49ca-bdae-${String(i).padStart(12, "0")}`, name: `Raid ${i}`, at: AT + i * 3600, status: null, character: null, signups: i < 5 ? many : [],
    }));
    const full = bytes(signupsLine(raids[0]!.id, many));
    expect(full * 4).toBeLessThanOrEqual(16_000);
    expect(full * 5).toBeGreaterThan(16_000);

    const text = groupAddonExport(G1, AT, raids, [], [], [], undefined, { members: ["Greta"], sign });
    const lines = text.split("\n");
    const y = lines.filter(l => l.startsWith("Y;"));
    // Les 4 premiers raids : le 5e dépasserait, et on s'arrête là (les lignes vides des suivants ne sont pas écrites)
    expect(y).toEqual(raids.slice(0, 4).map(r => signupsLine(r.id, many)));
    expect(y.reduce((n, l) => n + bytes(l), 0)).toBeLessThanOrEqual(MAX_SIGNUP_BYTES);
    expect(MAX_SIGNUP_BYTES).toBe(16_000);
    // Toutes les lignes R sont là ; le bloc est signé et la signature vaut
    expect(lines.filter(l => l.startsWith("R;"))).toHaveLength(15);
    const sig = groupBlockSignature(text);
    expect(sig?.keyId).toBe(TEST_KEY_ID);
    expect(await verifyWithTestKey(canonicalGroupBlock(text, "FRG"), sig!.signature)).toBe(true);
    // Sous la limite : toutes les lignes Y, comme avant
    const small = groupAddonExport(G1, AT, raids.map(r => ({ ...r, signups: SIGNUPS })), [], [], [], undefined, { members: ["Greta"], sign });
    expect(small.split("\n").filter(l => l.startsWith("Y;"))).toHaveLength(15);
  });

  it("signée : la liste fait partie de la forme canonique, sans champ personnel", async () => {
    const { sign } = await testSigner();
    const a = frg([["present", "Greta Coulé"], [null, null]], sign), b = frg([["absent", "Thalwen"], ["late", "Thalwen"]], sign);
    expect(canonicalGroupBlock(a, "FRG")).toContain(`\nY;${R1};Greta:present:${AT - 3600},`);
    expect(canonicalGroupBlock(a, "FRG")).toBe(canonicalGroupBlock(b, "FRG"));
    // Une inscription changée : la signature ne vaut plus
    const forged = a.replace(`Brindille:tentative:${AT - 600}`, `Brindille:present:${AT - 600}`);
    expect(forged).not.toBe(a);
    expect(await verifyWithTestKey(canonicalGroupBlock(a, "FRG"), groupBlockSignature(a)!.signature)).toBe(true);
    expect(await verifyWithTestKey(canonicalGroupBlock(forged, "FRG"), groupBlockSignature(a)!.signature)).toBe(false);
  });
});

describe("forme canonique (ce que le site signe)", () => {
  it("FRG : champs 5 et 6 des lignes R vidés (séparateurs gardés), sans Z ni END", async () => {
    const { sign } = await testSigner();
    const text = frg([["present", "Greta Coulé"], ["tentative", "Brindille"]], sign);
    const lines = text.split("\n");
    expect(lines.at(-2)).toMatch(/^Z;a3de5db8;[A-Za-z0-9+/]{342}==$/);
    const canonical = canonicalGroupBlock(text, "FRG");
    expect(canonical.split("\n")).toEqual(lines.slice(0, -2).map(l => l
      .replace(`;Molten Core;present;Greta;`, ";Molten Core;;;")
      .replace(";Onyxia;tentative;Brindille;", ";Onyxia;;;")));
    expect(canonical).toContain(`R;${R1};${AT + 86400};Molten Core;;;softres`);
    expect(canonical).not.toMatch(/\n(Z|END);|\n$/);
    // Déjà canonique : sa propre forme canonique
    expect(canonicalGroupBlock(canonical, "FRG")).toBe(canonical);
  });

  it("RRG : champs 7 et 8 des lignes R vidés", () => {
    const canonical = canonicalGroupBlock(rrg(rrgRaid("late", { name: "Tharok", realm: "Conseil des Ombres" })), "RRG");
    expect(canonical.split("\n")[1]).toBe(`R;${R1};${AT + 86400};Flèche du Vide;heroic;20;;;council`);
  });

  it("lignes nettoyées : « \\r », espaces et tabulations au bord, lignes vides ; le reste du texte ignoré", () => {
    const block = "RRG;1;g;5;G\nR;r;0;Raid;heroic;20;present;Kaeldra-Hyjal;journal\nO;Kaeldra-Hyjal\nM;Kaeldra-Hyjal\nZ;a3de5db8;QUJD\nEND;1";
    const messy = `bla\r\n  ${block.split("\n").join(" \t\r\n\r\n\t")}\r\nFRR;1;x;0;Raid\nEND;0`;
    expect(canonicalGroupBlock(messy, "RRG")).toBe("RRG;1;g;5;G\nR;r;0;Raid;heroic;20;;;journal\nO;Kaeldra-Hyjal\nM;Kaeldra-Hyjal");
    expect(canonicalGroupBlock(messy, "FRG")).toBe("");
    // Ligne R incomplète : seuls les champs présents sont vidés (le site écrit toujours tous les champs)
    expect(canonicalGroupBlock("FRG;1;g;5;G\nR;r;0;Raid;present\nEND;1", "FRG")).toBe("FRG;1;g;5;G\nR;r;0;Raid;");
  });

  it("deux joueurs aux inscriptions différentes : même forme canonique, même signature, vérifiée par Node", async () => {
    const { sign, keyId } = await testSigner();
    expect(keyId).toBe(TEST_KEY_ID);
    const a = frg([["present", "Greta Coulé"], [null, null]], sign), b = frg([["absent", "Thalwen"], ["late", "Thalwen"]], sign);
    expect(a).not.toBe(b);
    expect(canonicalGroupBlock(a, "FRG")).toBe(canonicalGroupBlock(b, "FRG"));
    const sa = groupBlockSignature(a), sb = groupBlockSignature(b);
    expect(sa).toEqual(sb);
    expect(sa!.keyId).toBe("a3de5db8");
    expect(await verifyWithTestKey(canonicalGroupBlock(a, "FRG"), sa!.signature)).toBe(true);
    // Une donnée du groupe changée (hors champs personnels) : la signature ne vaut plus
    expect(await verifyWithTestKey(canonicalGroupBlock(a.replace("Molten Core", "Molten Kore"), "FRG"), sa!.signature)).toBe(false);
    expect(await verifyWithTestKey(canonicalGroupBlock(a.replace("M;Brindille,", "M;Intrus,Brindille,"), "FRG"), sa!.signature)).toBe(false);

    const r1 = rrg(rrgRaid("present", { name: "Kaeldra", realm: "Hyjal" }), sign), r2 = rrg(rrgRaid(null, null), sign);
    expect(groupBlockSignature(r1)).toEqual(groupBlockSignature(r2));
    expect(await verifyWithTestKey(canonicalGroupBlock(r2, "RRG"), groupBlockSignature(r1)!.signature)).toBe(true);
  });

  it("Z en dernier avant END ; sans signataire (ou signataire sans clé) : pas de Z ; signature mal formée refusée", async () => {
    const { sign } = await testSigner();
    const lines = rrg(rrgRaid(null, null), sign).split("\n");
    expect(lines.map(l => l.split(";")[0])).toEqual(["RRG", "R", "O", "M", "Z", "END"]);
    expect(lines.at(-1)).toBe("END;1");
    expect(rrg(rrgRaid(null, null), () => null)).toBe(rrg(rrgRaid(null, null)));
    expect(rrg(rrgRaid(null, null))).not.toMatch(/\nZ;/);
    expect(() => sealGroupBlock("FRG", ["FRG;1;g;1;G"], 0, () => ({ keyId: "a3de5db8", signature: "AB;C" }))).toThrow();
    expect(() => sealGroupBlock("FRG", ["FRG;1;g;1;G"], 0, () => ({ keyId: "A3DE5DB8", signature: "QUJD" }))).toThrow();
  });
});

describe("plusieurs blocs à la suite", () => {
  it("splitGroupBlocks : un bloc par groupe, de l'en-tête à END ; signature de chacun", async () => {
    const { sign } = await testSigner();
    const one = frg([["present", "Greta Coulé"], [null, null]], sign), two = groupAddonExport(G2, AT, [], [], [], [], undefined, { members: ["Brindille"], sign });
    const blocks = splitGroupBlocks(`${one}\r\n\r\n${two}\n`, "FRG");
    expect(blocks).toEqual([one, two]);
    expect(splitGroupBlocks(`${one}\n${two}`, "RRG")).toEqual([]);
    for (const b of blocks) expect(await verifyWithTestKey(canonicalGroupBlock(b, "FRG"), groupBlockSignature(b)!.signature)).toBe(true);
    expect(groupBlockSignature(groupAddonExport(G2, AT, [], []))).toBeNull();
  });
});

describe("exemple partagé avec les tests Lua de l'addon", () => {
  it("écrit addon/tests/sample.frg : deux groupes signés avec la clé de test du site (déterministe)", async () => {
    const { sign } = await testSigner();
    const two = groupAddonExport(G2, AT, [{ id: R2, name: "Onyxia", at: 0, status: null, character: null, lootMode: "journal" }], [], [], [], undefined, { members: ["Brindille", "Tournicoti"], sign });
    const text = `${frg([["present", "Greta Coulé"], ["late", "Thalwen"]], sign, OUTINGS, BANK, EXTRAS)}\n${two}\n`;
    (await fs()).writeFileSync(sample("sample.frg"), text);
    expect(splitGroupBlocks(text, "FRG").length).toBe(2);
  });
});
