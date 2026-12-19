import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { BlpRefused, blpToJpeg, blpToPng, decodeBlp, fetchBlp } from "../src/gamedata/blp";
import { cropBox, findRoleAtlases } from "../src/gamedata/roles";

const here = path.dirname(fileURLToPath(import.meta.url));

/** En-tête BLP2 de 148 octets + palette (1024) + données du premier niveau. */
function blp(compression: number, alphaDepth: number, alphaType: number, w: number, h: number, data: Buffer) {
  const head = Buffer.alloc(148 + 1024);
  head.write("BLP2", 0, "latin1"); head.writeUInt32LE(1, 4);
  head.writeUInt8(compression, 8); head.writeUInt8(alphaDepth, 9); head.writeUInt8(alphaType, 10);
  head.writeUInt32LE(w, 12); head.writeUInt32LE(h, 16);
  head.writeUInt32LE(head.length, 20); head.writeUInt32LE(data.length, 84);
  return Buffer.concat([head, data]);
}
const px = (img: { width: number; data: Buffer }, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe("textures BLP du jeu", () => {
  it("lit une image à palette (fichier écrit par Pillow)", () => {
    const img = decodeBlp(readFileSync(path.join(here, "fixtures/icon-palette.blp")));
    expect([img.width, img.height]).toEqual([8, 8]);
    expect(px(img, 0, 0)).toEqual([10, 120, 250, 255]);
    expect(px(img, 7, 7)).toEqual([200, 30, 40, 255]);
  });

  it("lit un bloc DXT1 (4 couleurs interpolées)", () => {
    // c0 = rouge pur, c1 = bleu pur ; indices : ligne 0 → 0, ligne 1 → 1, ligne 2 → 2, ligne 3 → 3
    const block = Buffer.alloc(8);
    block.writeUInt16LE(0xf800, 0); block.writeUInt16LE(0x001f, 2);
    block[4] = 0x00; block[5] = 0x55; block[6] = 0xaa; block[7] = 0xff;
    const img = decodeBlp(blp(2, 0, 0, 4, 4, block));
    expect(px(img, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(img, 3, 1)).toEqual([0, 0, 255, 255]);
    expect(px(img, 0, 2)).toEqual([170, 0, 85, 255]);
    expect(px(img, 0, 3)).toEqual([85, 0, 170, 255]);
  });

  it("lit l'alpha DXT5 et refuse ce qui n'est pas un BLP2", () => {
    const block = Buffer.alloc(16);
    block[0] = 255; block[1] = 0; // a0 opaque, a1 transparent ; tous les indices à 0 sauf le premier pixel à 1
    block[2] = 1;
    block.writeUInt16LE(0xffff, 8); block.writeUInt16LE(0x0000, 10);
    const img = decodeBlp(blp(2, 8, 7, 4, 4, block));
    expect(px(img, 0, 0)).toEqual([255, 255, 255, 0]);
    expect(px(img, 1, 0)).toEqual([255, 255, 255, 255]);
    expect(() => decodeBlp(Buffer.from("<html>pas une image</html>"))).toThrow("pas un fichier BLP2");
  });

  it("convertit en JPEG 56×56", async () => {
    const jpg = await blpToJpeg(readFileSync(path.join(here, "fixtures/icon-palette.blp")));
    expect([...jpg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(await sharp(jpg).metadata()).toMatchObject({ width: 56, height: 56, format: "jpeg" });
  });

  it("convertit en PNG à la taille d'origine (tuiles des cartes du Journal)", async () => {
    const src = readFileSync(path.join(here, "fixtures/icon-palette.blp"));
    const { width, height } = decodeBlp(src);
    const png = await blpToPng(src);
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(await sharp(png).metadata()).toMatchObject({ width, height, format: "png" });
  });
});

describe("icônes de rôle du jeu", () => {
  const members = [
    { ID: "1", CommittedName: "UI-LFG-RoleIcon-Tank", UiTextureAtlasID: "7", CommittedLeft: "0", CommittedRight: "64", CommittedTop: "64", CommittedBottom: "128" },
    { ID: "2", CommittedName: "ui-lfg-roleicon-healer", UiTextureAtlasID: "7", CommittedLeft: "64", CommittedRight: "128", CommittedTop: "0", CommittedBottom: "64" },
    { ID: "3", CommittedName: "UI-LFG-RoleIcon-DPS-Disabled", UiTextureAtlasID: "7", CommittedLeft: "0", CommittedRight: "64", CommittedTop: "0", CommittedBottom: "64" },
  ];
  const atlases = [{ ID: "7", FileDataID: "1234567", AtlasWidth: "256", AtlasHeight: "256" }];

  it("trouve les atlas des rôles (casse ignorée), sans confondre les variantes", () => {
    const crops = findRoleAtlases(members, atlases);
    expect(crops.tank).toEqual({ fileDataId: 1234567, atlasWidth: 256, atlasHeight: 256, left: 0, right: 64, top: 64, bottom: 128 });
    expect(crops.heal?.left).toBe(64);
    expect(crops.dps).toBeUndefined();
  });

  it("découpe à l'échelle de la texture réelle, sans sortir de l'image", () => {
    const tank = findRoleAtlases(members, atlases).tank!;
    expect(cropBox(tank, 256, 256)).toEqual({ left: 0, top: 64, width: 64, height: 64 });
    expect(cropBox(tank, 128, 128)).toEqual({ left: 0, top: 32, width: 32, height: 32 });
    expect(cropBox({ ...tank, right: 300 }, 256, 256).width).toBe(256);
  });
});

describe("téléchargement des fichiers BLP (wago.tools)", () => {
  const BLP = Buffer.concat([Buffer.from("BLP2"), Buffer.alloc(200)]);
  const BR = ["wowf", "wow_classic_beta", "wow_classic", "wow_classic_era"];
  /** Réponses par branche, dans l'ordre des appels ; le reste : 404. */
  const fake = (plan: Record<string, (number | [number, Record<string, string>])[]>) => {
    const calls: string[] = [];
    const impl = (async (url: string) => {
      const branch = new URL(url).searchParams.get("branch")!;
      calls.push(branch);
      const next = plan[branch]?.shift() ?? 404;
      if (next === -1) throw new TypeError("fetch failed");
      // -2 : réponse 200 dont le corps n'arrive pas (délai dépassé pendant le téléchargement)
      if (next === -2) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")) };
      const [status, headers] = Array.isArray(next) ? next : [next, {}];
      return new Response(status === 200 ? BLP : "non", { status, headers });
    }) as unknown as typeof fetch;
    return { impl, calls };
  };
  const waits = () => { const list: number[] = []; return { list, wait: async (ms: number) => { list.push(ms); } }; };

  it("réessaie après un refus (429) avec une pause de 2 s", async () => {
    const f = fake({ wowf: [429, 200] }), w = waits();
    expect((await fetchBlp(1, BR, f.impl, w.wait))?.toString("latin1", 0, 4)).toBe("BLP2");
    expect(w.list).toEqual([2000]);
  });
  it("suit Retry-After (au plus 30 s)", async () => {
    const f = fake({ wowf: [[429, { "Retry-After": "7" }], 200] }), w = waits();
    expect(await fetchBlp(1, BR, f.impl, w.wait)).not.toBeNull();
    expect(w.list).toEqual([7000]);
    const g = fake({ wowf: [[503, { "Retry-After": "120" }], 200] }), v = waits();
    await fetchBlp(1, BR, g.impl, v.wait);
    expect(v.list).toEqual([30000]);
  });
  it("absent partout (404) : null, sans pause", async () => {
    const f = fake({}), w = waits();
    expect(await fetchBlp(1, BR, f.impl, w.wait)).toBeNull();
    expect(w.list).toEqual([]);
    expect(f.calls).toEqual(BR);
  });
  it("refusé trois fois et absent ailleurs : BlpRefused", async () => {
    const f = fake({ wowf: [503, 503, 503] }), w = waits();
    await expect(fetchBlp(1, BR, f.impl, w.wait)).rejects.toBeInstanceOf(BlpRefused);
    expect(w.list).toEqual([2000, 4000]);
    const n = fake({ wowf: [-1, -1, -1] });
    await expect(fetchBlp(1, BR, n.impl, waits().wait)).rejects.toBeInstanceOf(BlpRefused);
  });
  it("corps coupé en cours de téléchargement : nouvel essai, puis BlpRefused (pas « illisible »)", async () => {
    const f = fake({ wowf: [-2, 200] }), w = waits();
    expect(await fetchBlp(1, BR, f.impl, w.wait)).not.toBeNull();
    expect(w.list).toEqual([2000]);
    const g = fake({ wowf: [-2, -2, -2] });
    await expect(fetchBlp(1, BR, g.impl, waits().wait)).rejects.toBeInstanceOf(BlpRefused);
  });
  it("absent d'une branche, présent dans une autre", async () => {
    const f = fake({ wow_classic: [200] }), w = waits();
    expect(await fetchBlp(1, BR, f.impl, w.wait)).not.toBeNull();
    expect(f.calls).toEqual(["wowf", "wow_classic_beta", "wow_classic"]);
  });
  it("refusé sur une branche mais présent dans une autre : le fichier", async () => {
    const f = fake({ wowf: [500, 500, 500], wow_classic_beta: [200] });
    expect(await fetchBlp(1, BR, f.impl, waits().wait)).not.toBeNull();
  });
});
