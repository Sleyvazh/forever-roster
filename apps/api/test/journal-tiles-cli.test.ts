import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { JOURNAL_SHEETS } from "@forever/game-data";
import { BlpRefused } from "../src/gamedata/blp";
import { downloadTiles, knownTiles, reportLine, TILE_BRANCHES, wantedTiles, writeTileAtomically } from "../src/gamedata/journal-tiles-cli";

/** Téléchargement des tuiles des cartes du Journal (serveur) : filtre des numéros, conversion, écriture atomique. */

/** BLP2 DXT1 4 × 8 (deux blocs : rouge en haut, bleu en bas), comme les tuiles du jeu (compression 2, alpha 1 bit). */
function tinyBlp() {
  const head = Buffer.alloc(148 + 1024);
  head.write("BLP2", 0, "latin1"); head.writeUInt32LE(1, 4);
  head.writeUInt8(2, 8); head.writeUInt8(1, 9); head.writeUInt8(0, 10);
  head.writeUInt32LE(4, 12); head.writeUInt32LE(8, 16);
  const data = Buffer.alloc(16);
  data.writeUInt16LE(0xf800, 0); data.writeUInt16LE(0x0000, 2); // c0 > c1 : 4 couleurs, indices 0 → rouge
  data.writeUInt16LE(0x001f, 8); data.writeUInt16LE(0x0000, 10);
  head.writeUInt32LE(head.length, 20); head.writeUInt32LE(data.length, 84);
  return Buffer.concat([head, data]);
}

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), "journal-tiles-cli-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("tuiles des cartes : programme du serveur", () => {
  it("adresse et branches : wowf d'abord (forme vérifiée sur les fichiers du jeu)", () => {
    expect(TILE_BRANCHES[0]).toBe("wowf");
  });

  it("ne garde que des numéros relevés dans JOURNAL_SHEETS (aujourd'hui les 11 tuiles d'Onyxia ; aucune feuille : rien)", () => {
    expect(knownTiles()).toEqual([213045, 213046, 213047, 213048, 213049, 213050, 213051, 213052, 213053, 213054, 213055]);
    const avant = JOURNAL_SHEETS.ony;
    try {
      JOURNAL_SHEETS.ony = [];
      expect(knownTiles()).toEqual([]); // bd et hyjal sont vides : plus aucun numéro
      JOURNAL_SHEETS.ony = [{ name: "Essai", w: 512, h: 256, tiles: [
        { file: 213046, x: 256, y: 0, w: 256, h: 256, rot: 90 }, { file: 213045, x: 0, y: 0, w: 256, h: 256, rot: 90 },
      ] }];
      expect(knownTiles()).toEqual([213045, 213046]);
    } finally { JOURNAL_SHEETS.ony = avant!; }
    expect(wantedTiles("213045\n213046\n", [])).toEqual([]);
    expect(wantedTiles("213045\n 213046 \n../x\n1e3\n999\n-4\n", [213045, 213046])).toEqual([213045, 213046]);
  });

  it("convertit en PNG à la taille d'origine, SANS rotation, et range <numéro>.png", async () => {
    const out = tmp();
    const report = await downloadTiles([7, 8, 9], out, async n => (n === 8 ? null : n === 9 ? Promise.reject(new BlpRefused(9, "HTTP 429")) : tinyBlp()));
    expect(report).toEqual({ ok: 1, absent: [8], refused: [9], broken: [] });
    expect(readdirSync(out)).toEqual(["7.png"]);
    const meta = await sharp(readFileSync(path.join(out, "7.png"))).raw().toBuffer({ resolveWithObject: true });
    expect([meta.info.width, meta.info.height]).toEqual([4, 8]); // pas tournée : 4 de large, 8 de haut
    expect([...meta.data.subarray(0, 3)]).toEqual([255, 0, 0]); // rouge en haut
    expect(reportLine(report)).toMatch(/^Tuiles : 1 converties, 1 absentes de wago.tools \(ex. 8\), 1 refusées/);
  });

  it("un fichier illisible ne laisse ni PNG ni .part", async () => {
    const out = tmp();
    const report = await downloadTiles([5], out, async () => Buffer.from("BLP2 tronqué"));
    expect(report.broken).toHaveLength(1);
    expect(readdirSync(out)).toEqual([]);
  });

  it("écriture atomique : <n>.png.part puis renommage ; un échec en route ne laisse aucun fichier", async () => {
    const out = tmp();
    await writeTileAtomically(out, 12, Buffer.from("png"));
    expect(readdirSync(out)).toEqual(["12.png"]);
    // Dossier de destination absent : l'écriture échoue, rien n'est laissé (ni .png ni .part)
    const gone = path.join(out, "absent");
    await expect(writeTileAtomically(gone, 13, Buffer.from("png"))).rejects.toThrow();
    expect(existsSync(path.join(gone, "13.png.part"))).toBe(false);
    expect(existsSync(path.join(gone, "13.png"))).toBe(false);
  });

  // Vraie tuile du jeu (BLP d'Onyxia mis en cache par le relevé, hors du dépôt) : seulement si le cache est là.
  const cache = process.env.JOURNAL_TILES_CACHE;
  it.skipIf(!cache || !existsSync(path.join(cache, "213050.bin")))("vraies tuiles d'Onyxia (cache du relevé) : 256 × 128 et 64 × 64, PNG non tournés", async () => {
    const out = tmp();
    const report = await downloadTiles([213050, 213051], out, async n => readFileSync(path.join(cache!, `${n}.bin`)));
    expect(report).toEqual({ ok: 2, absent: [], refused: [], broken: [] });
    expect(readdirSync(out).sort()).toEqual(["213050.png", "213051.png"]);
    const a = await sharp(readFileSync(path.join(out, "213050.png"))).metadata();
    const b = await sharp(readFileSync(path.join(out, "213051.png"))).metadata();
    expect([a.width, a.height, b.width, b.height]).toEqual([256, 128, 64, 64]);
  });
});
