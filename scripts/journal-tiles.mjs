#!/usr/bin/env node
// Journal de raid : relevé de la carte d'un raid à partir des tuiles de minicarte du jeu → feuille nord en haut + aperçu.
//
//   node scripts/journal-tiles.mjs <clé du raid> --listfile <dossier cloné de wowdev/wow-listfile>
//        [--racine <nom de la racine WMO> | --carte <dossier de terrain>] [--nom <nom de la feuille>]
//        [--cache <dossier>] [--sortie <dossier>] [--reseau] [--max-requetes 100] [--verifier-sortie]
//
//   Donjon (WMO) : --racine, p. ex. KL_OnyxiasLair_B (racine que place la WDT de la carte d'Onyxia ; c'est la valeur par
//   défaut pour `ony`). Carte extérieure (terrain, tuiles map<col>_<row>.blp) : --carte, p. ex. HyjalPast.
//   Écrit `<sortie>/journal-<raid>.json` = { sheets: [MapSheet] } (à reporter dans JOURNAL_SHEETS après validation) et
//   `<sortie>/apercu-<raid>.png` (la feuille composée, tuiles tournées comme l'indique `rot`).
//
// Réseau : --reseau est le SEUL réglage qui ouvre une connexion (fichiers du jeu sur wago.tools : la racine WMO et les
// tuiles). Sans lui, le script lit seulement le cache disque et s'arrête en listant les numéros qui manquent. Requêtes
// une à la fois, 0,5 s d'écart, 429/5xx redemandés après une pause, `--max-requetes` au plus (100 par défaut).
// Cache : --cache, par défaut `<dossier temporaire du système>/forever-journal-tiles-cache` (gardé d'un lancement à
// l'autre : rien n'est téléchargé deux fois ; fichiers `<numéro>.bin`, comme le relevé du 20/12/2026). Sortie : --sortie,
// par défaut un dossier neuf sous le dossier temporaire du système (affiché à la fin). Cache et sortie DANS le dépôt sont
// refusés (la sortie par défaut aussi, si le dossier temporaire du système est dans le dépôt) : les fichiers du jeu et
// l'aperçu qui en est fait ne doivent jamais finir dans Git.
//   --verifier-sortie : dit seulement si --sortie serait acceptée (code 0) ou refusée (code 1), sans rien écrire ni
//   ouvrir de connexion.
//
// VÉRIFIÉ sur les fichiers du jeu (relevé du 20/12/2026, Onyxia ; puis ce script lancé sur Onyxia, feuille identique à
// celle du relevé) :
//  - adresse `https://wago.tools/api/casc/<numéro>?download&branch=<branche>`, branche `wowf` (Forever) d'abord ;
//    404 = absent de cette branche, on essaie `wow_classic_era`, `wow_classic`, `wow` ;
//  - liste des fichiers en CRLF : `parts/world-minimaps.csv` (tuiles), `parts/world-wmo.csv` (racines) ;
//  - la racine `<racine>.wmo` porte les boîtes des groupes (blocs MOHD/MOGI, `readWmoGroupBoxes`) ; la taille réelle de
//    chaque tuile est lue dans l'en-tête du BLP (largeur à l'octet 12, hauteur à l'octet 16) ;
//  - assemblage nord en haut (`assembleWmoSheet`, recette dans packages/game-data/src/journal-maps.ts).
// SUPPOSÉ : quelle racine est la bonne pour Barrow Deeps et quelle carte pour Hyjal Summit (candidats du relevé, à faire
// confirmer par Flo) ; nord en haut pour un WMO posé dans un terrain et pour une carte de terrain.
//
// Décodage BLP → PNG et composition : `apps/api/src/gamedata/blp.ts` et sharp (déjà installé pour l'API), chargés sans
// rien ajouter au dépôt. S'ils ne se chargent pas (dépendances non installées), le script écrit le JSON seul et le dit.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOTE = "wago.tools";
const BRANCHES = ["wowf", "wow_classic_era", "wow_classic", "wow"];
const RACINES = { ony: "KL_OnyxiasLair_B" };
const PAUSE_MS = 500;

const fin = (msg, code = 1) => { console.error(msg); process.exit(code); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const require = createRequire(import.meta.url);

/** Transpile un module TypeScript du dépôt en mémoire ; `remplacer` réécrit les imports (chemin → URL de fichier). */
async function chargerTs(fichier, remplacer = {}) {
  const ts = require("typescript");
  let js = ts.transpileModule(readFileSync(path.join(root, fichier), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const [de, vers] of Object.entries(remplacer)) js = js.replaceAll(`from "${de}"`, `from "${vers}"`);
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}

/** Décodeur BLP du projet + sharp (dépendance de l'API, déjà installée) ; null s'ils ne se chargent pas. */
async function chargerImages() {
  try {
    const sharpUrl = pathToFileURL(createRequire(path.join(root, "apps/api/package.json")).resolve("sharp")).href;
    const blp = await chargerTs("apps/api/src/gamedata/blp.ts", { sharp: sharpUrl });
    const sharp = (await import(sharpUrl)).default;
    return { blpToPng: blp.blpToPng, sharp };
  } catch (e) {
    console.warn(`Décodeur BLP ou sharp introuvable (${e instanceof Error ? e.message : e}) : pas d'aperçu PNG, le JSON seul est écrit.`);
    return null;
  }
}

/** Lignes `<numéro>;<chemin>` (CRLF accepté) d'un ou plusieurs fichiers de la liste. */
function lireListe(fichiers) {
  const out = [];
  for (const f of fichiers) {
    for (const ligne of readFileSync(f, "utf8").split(/\r?\n/)) {
      const i = ligne.indexOf(";");
      if (i < 1) continue;
      const file = Number(ligne.slice(0, i));
      if (Number.isInteger(file) && file > 0) out.push({ file, chemin: ligne.slice(i + 1) });
    }
  }
  return out;
}

/** Fichiers de la liste : dossier cloné (parts/world-minimaps.csv + parts/world-wmo.csv) ou un seul .csv complet. */
function fichiersListe(source) {
  if (!existsSync(source)) fin(`Liste des fichiers introuvable : ${source}\nClonez-la : git clone --depth 1 https://github.com/wowdev/wow-listfile <dossier>`);
  if (!statSync(source).isDirectory()) return { tuiles: [source], wmo: [source] };
  const part = n => path.join(source, "parts", n);
  for (const n of ["world-minimaps.csv", "world-wmo.csv"]) if (!existsSync(part(n))) fin(`Fichier manquant dans la liste : ${part(n)}`);
  return { tuiles: [part("world-minimaps.csv")], wmo: [part("world-wmo.csv")] };
}

/** Chemin résolu UNE fois : absolu, `..` réduits, puis chemin réel (liens suivis) du plus long préfixe existant. */
function resoudre(cible) {
  let p = path.resolve(cible);
  const reste = [];
  while (!existsSync(p) && path.dirname(p) !== p) { reste.unshift(path.basename(p)); p = path.dirname(p); }
  return path.join(realpathSync(p), ...reste);
}

/** Vrai si `reel` (sortie de resoudre) est le dépôt ou dedans. Un dossier `..cache` du dépôt est bien dedans. */
function dansLeDepot(reel) {
  const rel = path.relative(realpathSync(root), reel);
  return rel === "" || !(rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel));
}

/** Fichiers du jeu : cache disque d'abord ; réseau seulement avec --reseau, une requête à la fois. */
function magasin(cache, reseau, maxRequetes) {
  let requetes = 0;
  const bin = n => path.join(cache, `${n}.bin`);
  async function get(url) {
    for (let essai = 1; essai <= 4; essai++) {
      if (requetes >= maxRequetes) fin(`Plafond de ${maxRequetes} requêtes atteint (--max-requetes) ; ce qui est reçu reste dans le cache : relancez.`);
      if (requetes > 0) await sleep(PAUSE_MS);
      requetes++;
      let rep;
      try {
        rep = await fetch(url, { headers: { "User-Agent": "forever-roster-journal-tiles" }, signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        if (essai === 4) fin(`Impossible de joindre ${HOTE} (${e instanceof Error ? e.message : e}). Ce qui est reçu reste dans le cache : relancez plus tard.`);
        await sleep(5000 * essai);
        continue;
      }
      if (rep.ok) return Buffer.from(await rep.arrayBuffer());
      if (rep.status === 429 || rep.status >= 500) {
        if (essai === 4) fin(`${HOTE} refuse (HTTP ${rep.status}) : relancez plus tard, le cache garde ce qui est reçu.`);
        console.warn(`  ${HOTE} : HTTP ${rep.status}, pause de ${5 * essai} s`);
        await sleep(5000 * essai);
        continue;
      }
      if (rep.status === 403) fin(`${HOTE} a répondu 403 : site bloqué par le réseau d'ici ? Lancez le script ailleurs.`);
      return null; // 404 (ou autre 4xx) : absent de cette branche
    }
    return null;
  }
  return {
    requetes: () => requetes,
    manquants: nums => nums.filter(n => !existsSync(bin(n))),
    /** Contenu du fichier `n` ; `magie` : 4 premiers octets attendus (refus d'un fichier qui n'est pas le bon). */
    async lire(n, magie) {
      let buf = existsSync(bin(n)) ? readFileSync(bin(n)) : null;
      if (!buf) {
        if (!reseau) return null;
        for (const branche of BRANCHES) {
          buf = await get(`https://${HOTE}/api/casc/${n}?download&branch=${encodeURIComponent(branche)}`);
          if (buf) {
            mkdirSync(cache, { recursive: true });
            writeFileSync(`${bin(n)}.part`, buf);
            writeFileSync(path.join(cache, `${n}.branch`), branche);
            renameSync(`${bin(n)}.part`, bin(n));
            console.log(`  ${n} reçu (branche ${branche}, ${buf.length} octets)`);
            break;
          }
        }
        if (!buf) fin(`Fichier ${n} absent de wago.tools (branches ${BRANCHES.join(", ")}).`);
      }
      if (buf.toString("latin1", 0, 4) !== magie) fin(`Fichier ${n} : « ${magie} » attendu en tête, reçu « ${buf.toString("latin1", 0, 4)} » (cache abîmé ? effacez ${bin(n)}).`);
      return buf;
    },
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      listfile: { type: "string" }, racine: { type: "string" }, carte: { type: "string" }, nom: { type: "string" },
      cache: { type: "string" }, sortie: { type: "string" }, reseau: { type: "boolean", default: false },
      "max-requetes": { type: "string", default: "100" }, "verifier-sortie": { type: "boolean", default: false },
    },
  });
  const raid = positionals[0];
  if (!raid) fin("Usage : node scripts/journal-tiles.mjs <clé du raid : bd, hyjal ou ony> --listfile <dossier> [--racine <racine WMO> | --carte <dossier de terrain>] [--reseau]");

  // Sortie et cache résolus une seule fois : le dossier vérifié est celui où l'on écrit
  const sortieDemandee = values.sortie === undefined ? undefined : resoudre(values.sortie);
  if (values["verifier-sortie"]) {
    if (sortieDemandee === undefined) fin("--verifier-sortie demande --sortie.");
    if (dansLeDepot(sortieDemandee)) fin(`Refusée : ${sortieDemandee} est dans le dépôt.`);
    console.log(`Acceptée : ${sortieDemandee} est hors du dépôt.`);
    process.exit(0);
  }
  if (sortieDemandee !== undefined && dansLeDepot(sortieDemandee)) {
    fin(`Sortie refusée dans le dépôt (${sortieDemandee}) : l'aperçu est fait d'images du jeu. Choisissez un dossier hors du dépôt, ou omettez --sortie (dossier temporaire).`);
  }
  // Sans --sortie : un dossier neuf sous le dossier temporaire du système, refusé lui aussi s'il est dans le dépôt (TMPDIR réglé dedans)
  const temporaire = resoudre(tmpdir());
  if (sortieDemandee === undefined && dansLeDepot(temporaire)) {
    fin(`Sortie par défaut refusée : le dossier temporaire (${temporaire}) est dans le dépôt, et l'aperçu est fait d'images du jeu. Donnez --sortie hors du dépôt.`);
  }
  const cache = resoudre(values.cache ?? path.join(tmpdir(), "forever-journal-tiles-cache"));
  if (dansLeDepot(cache)) fin(`Cache refusé dans le dépôt (${cache}) : les fichiers du jeu ne doivent jamais finir dans Git.`);
  const maxRequetes = Number(values["max-requetes"]);
  if (!Number.isInteger(maxRequetes) || maxRequetes < 0) fin("--max-requetes : un entier positif ou nul.");

  const source = values.listfile ?? process.env.WOW_LISTFILE;
  if (!source) fin("Donnez la liste des fichiers : --listfile <dossier cloné de wowdev/wow-listfile> ou la variable WOW_LISTFILE.");
  if (values.racine && values.carte) fin("--racine (donjon) ou --carte (terrain), pas les deux.");
  const racine = values.carte ? undefined : values.racine ?? RACINES[raid];
  if (!racine && !values.carte) fin(`Rien à relever pour « ${raid} » : donnez --racine <racine WMO, p. ex. BarrowDens_C> ou --carte <dossier de terrain, p. ex. HyjalPast>.`);

  const { parseTileName, readWmoGroupBoxes, assembleWmoSheet, assembleTerrainSheet } = await chargerTs("packages/game-data/src/journal-maps.ts");
  const liste = fichiersListe(source);
  const store = magasin(cache, values.reseau, maxRequetes);
  const taille = buf => ({ w: buf.readUInt32LE(12), h: buf.readUInt32LE(16) });

  // 1. Tuiles de la liste
  const lues = lireListe(liste.tuiles).map(l => ({ ...l, n: parseTileName(l.chemin) })).filter(l => l.n);
  const choisies = racine
    ? lues.filter(l => l.n.kind === "wmo" && l.n.root.toLowerCase() === racine.toLowerCase())
    : lues.filter(l => l.n.kind === "terrain" && l.n.map.toLowerCase() === values.carte.toLowerCase());
  if (choisies.length === 0) fin(`Aucune tuile pour ${racine ? `la racine ${racine}` : `la carte ${values.carte}`} dans la liste.`);
  const dossiers = [...new Set(choisies.map(l => path.posix.dirname(l.chemin.replaceAll("\\", "/")).toLowerCase()))];
  if (dossiers.length > 1) fin(`Tuiles dans plusieurs dossiers (${dossiers.join(", ")}) : nom ambigu.`);
  console.log(`${raid} : ${choisies.length} tuiles (${path.posix.dirname(choisies[0].chemin.replaceAll("\\", "/"))}).`);

  // 2. Racine WMO (donjon seulement)
  let racineFile;
  if (racine) {
    const cands = lireListe(liste.wmo).filter(l => path.posix.basename(l.chemin.replaceAll("\\", "/")).toLowerCase() === `${racine.toLowerCase()}.wmo`);
    if (cands.length !== 1) fin(`Racine ${racine}.wmo : ${cands.length} fichiers dans la liste${cands.length ? ` (${cands.map(c => `${c.file} ${c.chemin}`).join(" ; ")})` : ""}.`);
    racineFile = cands[0].file;
    console.log(`Racine : ${cands[0].chemin} (${racineFile}).`);
  }

  // 3. Fichiers du jeu : tout ce qui manque au cache, ou arrêt clair sans --reseau
  const numeros = [...(racineFile ? [racineFile] : []), ...choisies.map(c => c.file)];
  const manquants = store.manquants(numeros);
  if (manquants.length && !values.reseau) {
    fin(`${manquants.length} fichier(s) du jeu absents du cache ${cache} : ${manquants.join(", ")}.\nRelancez avec --reseau pour les télécharger depuis ${HOTE} (une requête à la fois), ou remplissez le cache (<numéro>.bin).`, 2);
  }
  const blps = new Map();
  for (const c of choisies) blps.set(c.file, await store.lire(c.file, "BLP2"));

  // 4. Assemblage
  const nom = values.nom ?? racine ?? values.carte;
  let feuille;
  if (racine) {
    const groups = readWmoGroupBoxes(await store.lire(racineFile, "REVM"));
    feuille = assembleWmoSheet({ name: nom, groups, tiles: choisies.map(c => ({ file: c.file, group: c.n.group, a: c.n.a, b: c.n.b, ...taille(blps.get(c.file)) })) });
  } else {
    const tailles = new Set(choisies.map(c => { const t = taille(blps.get(c.file)); return t.w === t.h ? t.w : -1; }));
    if (tailles.size !== 1 || tailles.has(-1)) fin(`Tuiles de terrain de tailles différentes ou non carrées (${[...tailles].join(", ")}) : cas non relevé.`);
    feuille = assembleTerrainSheet({ name: nom, size: [...tailles][0], tiles: choisies.map(c => ({ file: c.file, col: c.n.col, row: c.n.row })) });
  }
  const sortie = sortieDemandee ?? mkdtempSync(path.join(temporaire, `journal-tiles-${raid}-`));
  mkdirSync(sortie, { recursive: true });
  const json = path.join(sortie, `journal-${raid}.json`);
  writeFileSync(json, JSON.stringify({ sheets: [feuille] }, null, 2) + "\n");
  console.log(`Feuille écrite : ${json} (${feuille.w} × ${feuille.h}, ${feuille.tiles.length} tuiles, nord en haut).`);

  // 5. Aperçu : chaque tuile décodée, tournée selon `rot`, posée dans l'ordre de la feuille
  const images = await chargerImages();
  if (images) {
    const calques = [];
    for (const t of feuille.tiles) {
      let img = images.sharp(await images.blpToPng(blps.get(t.file)));
      if (t.rot) img = img.rotate(t.rot);
      calques.push({ input: await img.png().toBuffer(), left: t.x, top: t.y });
    }
    const png = path.join(sortie, `apercu-${raid}.png`);
    await images.sharp({ create: { width: feuille.w, height: feuille.h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite(calques).png().toFile(png);
    console.log(`Aperçu écrit : ${png}`);
  }
  console.log(values.reseau ? `Requêtes à ${HOTE} : ${store.requetes()}.` : "Sans --reseau : aucune connexion ouverte (cache seul).");
  console.log(`Cache : ${cache}\nDossier de sortie : ${sortie}`);
}

main().catch(e => fin(e instanceof Error ? e.message : String(e)));
