/**
 * Tuiles des cartes du Journal de raid : numéros relevés dans `JOURNAL_SHEETS` (le paquet de données embarqué dans ce
 * programme, jamais une seconde liste), téléchargés depuis les fichiers du jeu (wago.tools, format BLP) puis rangés en PNG.
 *
 *   node dist/journal-tiles.js --list                       numéros des tuiles, un par ligne (rien : aucune tuile relevée)
 *   node dist/journal-tiles.js /out < numéros               un `<numéro>.png` par tuile dans le dossier /out
 *
 * Seuls les numéros de `JOURNAL_SHEETS` sont acceptés. Lancé par scripts/fetch-journal-tiles.sh.
 */
import { JOURNAL_SHEETS } from "@forever/game-data";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { BlpRefused, blpToPng, fetchBlp as fetchFrom } from "./blp";

const known = [...new Set(Object.values(JOURNAL_SHEETS).flatMap(sheets => sheets.flatMap(s => s.tiles.map(t => t.file))))].sort((a, b) => a - b);

if (process.argv[2] === "--list") {
  for (const n of known) console.log(n);
  process.exit(0);
}

const BRANCHES = (process.env.WAGO_BRANCHES ?? "wowf,wow_classic_beta,wow_classic,wow_classic_era").split(",");
const out = process.argv[2];
if (!out) throw new Error("dossier de destination manquant");

const input: Buffer[] = [];
for await (const c of process.stdin) input.push(c as Buffer);
const wanted = new Set(known);
const jobs = Buffer.concat(input).toString("utf8").split("\n").map(l => l.trim()).filter(l => /^\d{1,9}$/.test(l)).map(Number).filter(n => wanted.has(n));

let ok = 0; const absent: number[] = [], refused: number[] = [], broken: string[] = [];
const queue = [...jobs];
// Deux téléchargements à la fois : wago.tools refuse (429) quand on en demande trop
await Promise.all(Array.from({ length: 2 }, async () => {
  for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
    try {
      const blp = await fetchFrom(job, BRANCHES);
      if (!blp) { absent.push(job); continue; }
      await writeFile(path.join(out, `${job}.png`), await blpToPng(blp));
      ok++;
    } catch (err) {
      if (err instanceof BlpRefused) refused.push(job);
      else broken.push(`${job} (${(err as Error).message})`);
    }
  }
}));
const ex = (list: (number | string)[]) => `ex. ${list.slice(0, 3).join(", ")}`;
console.log([
  `Tuiles : ${ok} converties`,
  absent.length ? `${absent.length} absentes de wago.tools (${ex(absent)})` : null,
  refused.length ? `${refused.length} refusées par wago.tools : relancer \`bash scripts/fetch-journal-tiles.sh\` plus tard (${ex(refused)})` : null,
  broken.length ? `${broken.length} illisibles (${ex(broken)})` : null,
].filter(Boolean).join(", ") + ".");
