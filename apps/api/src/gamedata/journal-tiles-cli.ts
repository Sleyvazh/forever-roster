/**
 * Tuiles des cartes du Journal de raid : numéros relevés dans `JOURNAL_SHEETS` (le paquet de données embarqué dans ce
 * programme, jamais une seconde liste), téléchargés depuis les fichiers du jeu (wago.tools, format BLP) puis rangés en PNG.
 *
 *   node dist/journal-tiles.js --list                       numéros des tuiles, un par ligne (rien : aucune tuile relevée)
 *   node dist/journal-tiles.js /out < numéros               un `<numéro>.png` par tuile dans le dossier /out
 *
 * Seuls les numéros de `JOURNAL_SHEETS` sont acceptés. Lancé par scripts/fetch-journal-tiles.sh.
 * Adresse : `https://wago.tools/api/casc/<numéro>?download&branch=<branche>` (`fetchBlp`), branche `wowf` (Forever) en
 * premier ; forme et branche vérifiées sur les tuiles d'Onyxia (relevé du 20/12/2026). Le PNG garde l'image telle que
 * le jeu la range (nord à gauche pour une tuile WMO) : c'est la page du site qui la tourne, d'après `rot` de la feuille.
 * Chaque PNG est écrit en `<numéro>.png.part` puis renommé : un fichier coupé en route n'est jamais pris pour une tuile.
 */
import { JOURNAL_SHEETS } from "@forever/game-data";
import { realpathSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BlpRefused, blpToPng, fetchBlp } from "./blp";

/** Branches de wago.tools essayées dans l'ordre (même ordre que le relevé : Forever d'abord). */
export const TILE_BRANCHES = ["wowf", "wow_classic_era", "wow_classic", "wow"];

/** Numéros de toutes les tuiles des feuilles relevées, sans doublon, triés. */
export const knownTiles = (): number[] =>
  [...new Set(Object.values(JOURNAL_SHEETS).flatMap(sheets => sheets.flatMap(s => s.tiles.map(t => t.file))))].sort((a, b) => a - b);

/** Garde, dans le texte reçu, les lignes qui sont un numéro de `known` (rien d'autre ne sert d'URL ni de nom de fichier). */
export const wantedTiles = (text: string, known: number[]): number[] => {
  const ok = new Set(known);
  return text.split("\n").map(l => l.trim()).filter(l => /^\d{1,9}$/.test(l)).map(Number).filter(n => ok.has(n));
};

/** PNG écrit d'un coup : `<n>.png.part` puis renommage (atomique sur un même disque). */
export async function writeTileAtomically(out: string, n: number, png: Buffer): Promise<void> {
  const final = path.join(out, `${n}.png`), part = `${final}.part`;
  try {
    await writeFile(part, png);
    await rename(part, final);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

export interface TilesReport { ok: number; absent: number[]; refused: number[]; broken: string[] }

/**
 * Télécharge et convertit `jobs` dans `out`, deux à la fois (wago.tools refuse, 429, quand on en demande trop).
 * `fetch` : remplacé par les tests (`fetchBlp` par défaut, avec ses nouveaux essais sur 429/5xx).
 */
export async function downloadTiles(
  jobs: number[],
  out: string,
  fetch: (n: number) => Promise<Buffer | null> = n => fetchBlp(n, (process.env.WAGO_BRANCHES ?? TILE_BRANCHES.join(",")).split(",")),
): Promise<TilesReport> {
  const report: TilesReport = { ok: 0, absent: [], refused: [], broken: [] };
  const queue = [...jobs];
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      try {
        const blp = await fetch(job);
        if (!blp) { report.absent.push(job); continue; }
        await writeTileAtomically(out, job, await blpToPng(blp));
        report.ok++;
      } catch (err) {
        if (err instanceof BlpRefused) report.refused.push(job);
        else report.broken.push(`${job} (${(err as Error).message})`);
      }
    }
  }));
  return report;
}

export function reportLine(r: TilesReport): string {
  const ex = (list: (number | string)[]) => `ex. ${list.slice(0, 3).join(", ")}`;
  return [
    `Tuiles : ${r.ok} converties`,
    r.absent.length ? `${r.absent.length} absentes de wago.tools (${ex(r.absent)})` : null,
    r.refused.length ? `${r.refused.length} refusées par wago.tools : relancer \`bash scripts/fetch-journal-tiles.sh\` plus tard (${ex(r.refused)})` : null,
    r.broken.length ? `${r.broken.length} illisibles (${ex(r.broken)})` : null,
  ].filter(Boolean).join(", ") + ".";
}

async function main() {
  const known = knownTiles();
  if (process.argv[2] === "--list") {
    for (const n of known) console.log(n);
    return;
  }
  const out = process.argv[2];
  if (!out) throw new Error("dossier de destination manquant");
  const input: Buffer[] = [];
  for await (const c of process.stdin) input.push(c as Buffer);
  const report = await downloadTiles(wantedTiles(Buffer.concat(input).toString("utf8"), known), out);
  console.log(reportLine(report));
}

// Lancé comme programme (dist/journal-tiles.js), pas importé par un test
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(path.resolve(entry))).href) await main();
