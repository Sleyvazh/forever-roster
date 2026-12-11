/**
 * Icônes absentes du serveur d'images de Blizzard : téléchargées depuis les fichiers du jeu (wago.tools, format BLP)
 * par leur identifiant de fichier, puis converties en JPEG 56×56 comme les autres.
 *
 *   entrée standard : une ligne « <identifiant> <nom> » par icône ; argument : dossier de destination
 *   docker compose run --rm --no-deps -T -v "$PWD/icons/items:/out" api node dist/blp-icons.js /out < liste
 *
 * Le nom ne sert qu'au nom du fichier : seuls a-z, 0-9, « _ » et « - » sont acceptés.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { BlpRefused, blpToJpeg, fetchBlp as fetchFrom } from "./blp";

const BRANCHES = (process.env.WAGO_BRANCHES ?? "wowf,wow_classic_beta,wow_classic,wow_classic_era").split(",");
const out = process.argv[2];
if (!out) throw new Error("dossier de destination manquant");

const fetchBlp = (fid: number) => fetchFrom(fid, BRANCHES);

const input: Buffer[] = [];
for await (const c of process.stdin) input.push(c as Buffer);
const jobs = Buffer.concat(input).toString("utf8").split("\n").map(l => l.trim().split(/\s+/))
  .filter(([fid, name]) => /^\d{1,9}$/.test(fid ?? "") && /^[a-z0-9_-]{1,100}$/.test(name ?? ""));

let ok = 0; const absent: string[] = [], refused: string[] = [], broken: string[] = [];
const queue = [...jobs];
// Deux téléchargements à la fois : wago.tools refuse (429) quand on en demande trop (10/12/2026)
await Promise.all(Array.from({ length: 2 }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const [fid, name] = job as [string, string];
    try {
      const blp = await fetchBlp(Number(fid));
      if (!blp) { absent.push(name); continue; }
      await writeFile(path.join(out, `${name}.jpg`), await blpToJpeg(blp));
      ok++;
    } catch (err) {
      if (err instanceof BlpRefused) refused.push(name);
      else broken.push(`${name} (${(err as Error).message})`);
    }
  }
}));
const ex = (list: string[]) => `ex. ${list.slice(0, 3).join(", ")}`;
console.log([
  `Fichiers du jeu : ${ok} icônes converties`,
  absent.length ? `${absent.length} absentes de wago.tools (${ex(absent)})` : null,
  refused.length ? `${refused.length} refusées par wago.tools : relancer \`bash scripts/fetch-item-icons.sh\` plus tard (${ex(refused)})` : null,
  broken.length ? `${broken.length} illisibles (${ex(broken)})` : null,
].filter(Boolean).join(", ") + ".");
