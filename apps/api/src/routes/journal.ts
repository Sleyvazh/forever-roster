import { JOURNAL_RAIDS, JOURNAL_SHEETS, journalBosses, RAID_INSTANCES, type JournalPlace, type MapSheet } from "@forever/game-data";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { journalPlaces } from "../db/schema";
import { audit } from "../lib/audit";
import { journalPlaceList } from "../lib/journal";
import { badRequest, forbidden, notFound, parse } from "../lib/http";
import { N } from "../lib/i18n";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Cartes des raids du Journal : les admins du site posent chaque boss sur la carte de son raid et tracent le cadre de sa
 * salle ; l'addon s'en sert pour sa carte et comme fond des plans de salle (lignes K du bloc FRJ). Les tuiles viennent du
 * dossier `JOURNAL_TILES_DIR` (scripts/fetch-journal-tiles.sh), jamais de Git.
 */

/** Côté du carré de la carte : toutes les coordonnées sont des entiers de 0 à 1000 (comme le format FRJ). */
const SIDE = 1000;
const coord = z.number().int().min(0).max(SIDE);
const placeInput = z.object({
  sheet: z.number().int().min(1),
  x: coord,
  y: coord,
  frame: z.object({ x: coord, y: coord, w: coord, h: coord }).nullable(),
}).nullable();

/** Raid du Journal d'un boss du catalogue (null : clé inconnue). */
const raidOfBoss = (boss: string) => JOURNAL_RAIDS.find(r => journalBosses(r).some(b => b.key === boss)) ?? null;

/** Fichiers présents dans le dossier des tuiles, d'un seul relevé (vide si le dossier manque ou n'est pas réglé). */
async function presentFiles(dir: string): Promise<Set<string>> {
  if (!dir) return new Set();
  try { return new Set(await readdir(dir)); } catch { return new Set(); }
}

export async function journalRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);
  const onlyAdmin = (req: FastifyRequest) => {
    const u = currentUser(req);
    if (!u.siteAdmin) throw forbidden("Réservé aux admins du site.");
    return u;
  };

  /** Raids du Journal avec leurs feuilles (et combien de tuiles de chacune sont sur le serveur) et leurs boss avec leur place. */
  app.get("/journal/maps", async () => {
    const files = await presentFiles(app.ctx.cfg.JOURNAL_TILES_DIR);
    const places = new Map((await journalPlaceList(db)).map(p => [p.boss, p]));
    return {
      raids: JOURNAL_RAIDS.map(key => ({
        key,
        name: RAID_INSTANCES.find(i => i.key === key)?.name ?? key,
        sheets: (JOURNAL_SHEETS[key] ?? []).map((s: MapSheet) => ({ ...s, present: s.tiles.filter(t => files.has(`${t.file}.png`)).length })),
        bosses: journalBosses(key).map(b => ({ key: b.key, name: b.name, place: places.get(b.key) ?? null as JournalPlace | null })),
      })),
    };
  });

  /** Une tuile : seulement un numéro de fichier d'une feuille de JOURNAL_SHEETS (jamais un chemin libre), cache long. */
  app.get("/journal/tiles/:file.png", async (req, reply) => {
    const { file } = req.params as { file: string };
    if (!/^\d{1,9}$/.test(file)) throw notFound();
    const n = Number(file);
    const known = Object.values(JOURNAL_SHEETS).some(sheets => sheets.some(s => s.tiles.some(t => t.file === n)));
    const dir = app.ctx.cfg.JOURNAL_TILES_DIR;
    if (!known || !dir) throw notFound();
    let png: Buffer;
    try { png = await readFile(path.join(dir, `${n}.png`)); } catch { throw notFound(); }
    reply.header("Content-Type", "image/png").header("Cache-Control", "private, max-age=31536000, immutable");
    return png;
  });

  /**
   * Pose un boss sur la carte (`{ sheet, x, y, frame }`, frame : `{ x, y, w, h }` ou null) ; corps `null` : retire la place.
   * `sheet` : rang (à partir de 1) de la feuille dans la liste du raid, 1 seulement tant qu'aucune feuille n'est relevée.
   * Le point du boss peut sortir de son cadre (certaines salles s'abordent de l'extérieur) ; le cadre doit tenir dans la carte.
   * Noté dans le journal du compte de l'admin.
   */
  app.put("/admin/journal/places/:boss", async req => {
    const admin = onlyAdmin(req);
    const { boss } = parse(z.object({ boss: z.string().min(1).max(80) }), req.params);
    const raid = raidOfBoss(boss);
    if (!raid) throw badRequest(N("Boss inconnu."));
    const body = parse(placeInput, req.body);
    if (!body) {
      const gone = await db.delete(journalPlaces).where(eq(journalPlaces.boss, boss)).returning({ boss: journalPlaces.boss });
      if (gone.length) await audit(db, req, "journal_place_removed", { userId: admin.id, meta: { boss } });
      return { place: null };
    }
    const sheets = Math.max(1, (JOURNAL_SHEETS[raid] ?? []).length);
    if (body.sheet > sheets) throw badRequest(N("Cette feuille de carte n'existe pas."));
    const f = body.frame;
    if (f && (f.w <= 0 || f.h <= 0 || f.x + f.w > SIDE || f.y + f.h > SIDE)) throw badRequest(N("Le cadre doit avoir une taille et tenir dans la carte."));
    const values = { sheet: body.sheet, x: body.x, y: body.y, frame: f, updatedBy: admin.id, updatedAt: new Date() };
    await db.insert(journalPlaces).values({ boss, ...values }).onConflictDoUpdate({ target: journalPlaces.boss, set: values });
    await audit(db, req, "journal_place_set", { userId: admin.id, meta: { boss, sheet: body.sheet } });
    return { place: { boss, sheet: body.sheet, x: body.x, y: body.y, frame: f } satisfies JournalPlace };
  });
}
