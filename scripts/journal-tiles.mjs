#!/usr/bin/env node
// Journal de raid : relevé des tuiles de la carte d'un raid et assemblage en feuille.
//   node scripts/journal-tiles.mjs <clé du raid> [--listfile <dossier cloné ou world-minimaps.csv>] [--groupes groupes.json]
//                                  [--taille 256] [--dossier <dossier du jeu>] [--sortie <dossier>] [--apercu] [--verifier-sortie]
//   --verifier-sortie : dit seulement si --sortie serait acceptée avec --apercu (code 0) ou refusée (code 1), sans rien écrire
//   ni ouvrir de connexion.
//   --apercu : seul réglage qui ouvre une connexion (téléchargement des tuiles sur wago.tools, puis aperçu). Sans lui,
//   le script ne touche jamais au réseau et n'écrit que le JSON. --sortie : dossier d'écriture ; par défaut un dossier neuf
//   sous le dossier temporaire du système (affiché à la fin). Avec --apercu, une sortie dans le dépôt est refusée (les
//   tuiles du jeu ne doivent jamais finir dans Git) ; le JSON seul peut aller n'importe où.
//
// ÉTAT : la lecture de la liste des fichiers et l'assemblage ont été lancés (Onyxia : 26 tuiles .blp dans 18 groupes ;
// les 26 autres des 52 fichiers de la liste sont des `.blp.meta`). La partie jeu (`partieJeu()`, option --apercu) a été
// essayée UNE fois depuis l'environnement de Claude : son réseau a refusé wago.tools, rien n'a été reçu, donc elle n'a
// JAMAIS abouti. L'adresse de téléchargement (`/api/casc/<n>`) et le format des fichiers reçus (lisibles par un
// navigateur ?) sont des suppositions NON VÉRIFIÉES. Le lecteur du fichier racine (WMO) qui donnerait la place de chaque
// groupe n'est PAS écrit (disposition binaire inconnue, rien n'est inventé) : on donne les origines à la main avec
// --groupes.
//
// Étapes :
//  1. liste des fichiers (git clone --depth 1 https://github.com/wowdev/wow-listfile ; `parts/world-minimaps.csv`,
//     lignes `<numéro>;<chemin>`), dossier du raid, noms lus par parseTileName (journal-maps.ts) ;
//  2. origines des groupes, en pixels de la feuille : `--groupes groupes.json` = { "000": { "x": 0, "y": 0 }, "A_004": … } ;
//  3. assembleSheets → `<sortie>/journal-<raid>.json` = { sheets: MapSheet[] } à reporter dans JOURNAL_SHEETS ;
//  4. seulement avec --apercu : aperçu `apercu-<raid>-<feuille>.html` (tuiles posées ; jamais abouti : voir partieJeu).
// Sans --groupes, le script s'arrête après l'étape 1 en disant ce qu'il manque.
//
// Le dossier de la liste vient de --listfile ou de la variable WOW_LISTFILE. Le dossier du jeu d'Onyxia est connu ;
// pour bd et hyjal, donner --dossier (nom d'instance de la tâche 1), p. ex. `World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/`.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOTE = "wago.tools";
const DOSSIERS = { ony: "World/Minimaps/WMO/Dungeon/KL_OnyxiasLair/" };

const fin = (msg, code = 1) => { console.error(msg); process.exit(code); };

/** journal-maps.ts n'importe rien : on le transpile en mémoire pour réutiliser parseTileName et assembleSheets. */
async function chargerCarte() {
  const ts = createRequire(import.meta.url)("typescript");
  const src = readFileSync(path.join(root, "packages/game-data/src/journal-maps.ts"), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}

/** Lignes `<numéro>;<chemin>` de la liste des minicartes dont le chemin commence par `dossier` (casse ignorée). */
function lireListe(source, dossier) {
  let fichier = source;
  if (existsSync(source) && statSync(source).isDirectory()) fichier = path.join(source, "parts", "world-minimaps.csv");
  if (!existsSync(fichier)) fin(`Liste des fichiers introuvable : ${fichier}\nClonez-la : git clone --depth 1 https://github.com/wowdev/wow-listfile <dossier>`);
  const bas = dossier.toLowerCase();
  const out = [];
  for (const ligne of readFileSync(fichier, "utf8").split(/\r?\n/)) {
    const i = ligne.indexOf(";");
    if (i < 1) continue;
    const chemin = ligne.slice(i + 1);
    const file = Number(ligne.slice(0, i));
    if (Number.isInteger(file) && chemin.toLowerCase().startsWith(bas)) out.push({ file, chemin });
  }
  return out;
}

/** Chemin de sortie résolu UNE fois : absolu, `..` réduits, puis chemin réel (liens suivis) du plus long préfixe existant. */
function resoudreSortie(cible) {
  let p = path.resolve(cible);
  const reste = [];
  while (!existsSync(p) && path.dirname(p) !== p) { reste.unshift(path.basename(p)); p = path.dirname(p); }
  return path.join(realpathSync(p), ...reste);
}

/** Vrai si `reel` (sortie de resoudreSortie) est le dépôt ou dedans. Un dossier `..cache` du dépôt est bien dedans. */
function dansLeDepot(reel) {
  const rel = path.relative(realpathSync(root), reel);
  return rel === "" || !(rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel));
}

/**
 * PARTIE JAMAIS ABOUTIE (une seule tentative, refusée par le réseau de l'environnement de Claude : rien reçu) : télécharge les tuiles de la feuille et écrit un
 * aperçu HTML (tuiles posées en absolu). Adresse `https://wago.tools/api/casc/<numéro>` et format lisible par un
 * navigateur : NON VÉRIFIÉS ; si les fichiers restent en .blp, il faut les convertir avant d'ouvrir l'aperçu.
 */
async function partieJeu(raid, feuille, index, sortie) {
  const dossier = path.join(sortie, `tuiles-${raid}`);
  mkdirSync(dossier, { recursive: true });
  for (const t of feuille.tiles) {
    let rep;
    try {
      rep = await fetch(`https://${HOTE}/api/casc/${t.file}`);
    } catch (e) {
      fin(`Impossible de joindre ${HOTE} (${e instanceof Error ? e.message : e}).\nAutorisez ce site dans les réglages réseau, ou lancez le script sur le serveur ; le JSON de la feuille est déjà écrit.`);
    }
    if (!rep.ok) fin(`${HOTE} a répondu ${rep.status} pour le fichier ${t.file}.\nSi c'est un 403, le site est bloqué par le réseau d'ici : lancez le script sur le serveur ; le JSON de la feuille est déjà écrit.`);
    writeFileSync(path.join(dossier, `${t.file}.img`), Buffer.from(await rep.arrayBuffer()));
  }
  const imgs = feuille.tiles.map(t => `<img src="tuiles-${raid}/${t.file}.img" style="position:absolute;left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px">`).join("\n");
  const html = `<!doctype html><meta charset="utf-8"><title>${feuille.name}</title><body style="margin:0;background:#222"><div style="position:relative;width:${feuille.w}px;height:${feuille.h}px">\n${imgs}\n</div>`;
  const fichier = path.join(sortie, `apercu-${raid}-${index + 1}.html`);
  writeFileSync(fichier, html);
  console.log(`Aperçu écrit : ${fichier}`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { listfile: { type: "string" }, groupes: { type: "string" }, taille: { type: "string", default: "256" }, dossier: { type: "string" }, sortie: { type: "string" }, apercu: { type: "boolean", default: false }, "verifier-sortie": { type: "boolean", default: false } },
  });
  const raid = positionals[0];
  if (!raid) fin("Usage : node scripts/journal-tiles.mjs <clé du raid : bd, hyjal ou ony> [--listfile …] [--groupes groupes.json] [--apercu]");
  const dossier = values.dossier ?? DOSSIERS[raid];
  if (!dossier) fin(`Dossier des tuiles inconnu pour « ${raid} » : donnez --dossier <dossier du jeu, p. ex. World/Minimaps/WMO/Dungeon/…/>.`);
  const source = values.listfile ?? process.env.WOW_LISTFILE;
  if (!source) fin("Donnez la liste des fichiers : --listfile <dossier cloné de wowdev/wow-listfile> ou la variable WOW_LISTFILE.");
  const taille = Number(values.taille);
  if (!Number.isInteger(taille) || taille <= 0) fin("--taille : un entier positif (pixels d'une tuile).");

  // Sortie résolue une seule fois : le dossier vérifié est celui où l'on écrit
  const sortieDemandee = values.sortie === undefined ? undefined : resoudreSortie(values.sortie);
  if (values["verifier-sortie"]) {
    if (sortieDemandee === undefined) fin("--verifier-sortie demande --sortie.");
    if (dansLeDepot(sortieDemandee)) fin(`Refusée avec --apercu : ${sortieDemandee} est dans le dépôt.`);
    console.log(`Acceptée avec --apercu : ${sortieDemandee} est hors du dépôt.`);
    process.exit(0);
  }
  if (values.apercu && sortieDemandee !== undefined && dansLeDepot(sortieDemandee)) {
    fin(`--apercu télécharge des fichiers du jeu : refusé dans le dépôt (${sortieDemandee}). Choisissez un dossier hors du dépôt, ou omettez --sortie (dossier temporaire).`);
  }
  const { parseTileName, assembleSheets } = await chargerCarte();
  const tuiles = [];
  const ignores = [];
  for (const { file, chemin } of lireListe(source, dossier)) {
    const n = parseTileName(chemin);
    if (n) tuiles.push({ file, ...n }); else ignores.push(chemin);
  }
  const groupes = [...new Set(tuiles.map(t => t.group))].sort();
  console.log(`${raid} : ${tuiles.length} tuiles trouvées dans ${groupes.length} groupes (${ignores.length} fichiers ignorés : pas des tuiles).`);
  console.log(`Groupes : ${groupes.join(", ")}`);
  if (tuiles.length === 0) fin("Aucune tuile : vérifiez le dossier du jeu.");

  if (!values.groupes) {
    fin(`Origines des groupes manquantes. Le lecteur du fichier racine (WMO) n'est pas écrit : donnez --groupes groupes.json\n(un objet { "<groupe>": { "x": px, "y": px } } pour chacun des ${groupes.length} groupes ci-dessus).`, 2);
  }
  const origines = JSON.parse(readFileSync(values.groupes, "utf8"));
  const feuilles = assembleSheets(tuiles, origines, taille, "Carte");
  const sortie = sortieDemandee ?? mkdtempSync(path.join(tmpdir(), `journal-tiles-${raid}-`));
  mkdirSync(sortie, { recursive: true });
  const json = path.join(sortie, `journal-${raid}.json`);
  writeFileSync(json, JSON.stringify({ sheets: feuilles }, null, 2) + "\n");
  console.log(`Feuilles écrites : ${json} (${feuilles.map(f => `${f.w} × ${f.h}`).join(", ")})`);
  if (values.apercu) for (const [i, f] of feuilles.entries()) await partieJeu(raid, f, i, sortie);
  else console.log("Sans --apercu : aucune connexion ouverte, aucune tuile téléchargée.");
  console.log(`Dossier de sortie : ${sortie}`);
}

main().catch(e => fin(e instanceof Error ? e.message : String(e)));
