#!/usr/bin/env node
/**
 * Release GitHub de Roster Companion à partir d'un tag companion-v<version> (Action .github/workflows/companion.yml).
 * Sans dépendance : Node 22 ou 24.
 *
 *   node scripts/companion-release.mjs --check companion-v0.3.0
 *       Avant de construire : le tag reprend la version de apps/companion (tauri.conf.json, package.json, Cargo.toml),
 *       apps/companion/CHANGELOG.md a une section « ## <version> », et la clé publique de signature est dans
 *       tauri.conf.json (plugins > updater > pubkey). Sinon : échec, rien n'est construit.
 *
 *   node scripts/companion-release.mjs --tag companion-v0.4.0 --dir-windows <dossier NSIS> --dir-linux <dossier AppImage> --out <dossier>
 *       Après les builds Windows et Linux, les deux ou rien : à partir de « Roster Companion_<version>_x64-setup.exe »,
 *       de « Roster Companion_<version>_amd64.AppImage » et de leurs « .sig » (signatures minisign écrites par tauri
 *       build quand TAURI_SIGNING_PRIVATE_KEY est présente), écrit dans <dossier> :
 *         assets/Roster-Companion_<version>_x64-setup.exe(.sig)      l'installateur Windows et sa signature
 *         assets/Roster-Companion_<version>_x86_64.AppImage(.sig)    l'AppImage Linux et sa signature
 *         assets/Roster-Companion-setup.exe                          noms fixes de la dernière version : les boutons de
 *         assets/Roster-Companion-x86_64.AppImage                    la page Addon mènent à releases/latest/download/<nom>
 *         assets/latest.json                                         ce que l'appli lit pour savoir s'il y a du nouveau
 *         assets/SHA256SUMS.txt                                      empreintes (vérification à la main)
 *         notes.md                                                   texte de la Release (section du CHANGELOG)
 *       latest.json : { version, notes, pub_date, platforms: { "windows-x86_64": {…}, "linux-x86_64": {…} } }, format
 *       statique du plugin updater de Tauri ; url = l'adresse du fichier dans la Release du tag.
 *       --dir : ancien nom de --dir-windows. --repo <propriétaire/dépôt> (sinon GITHUB_REPOSITORY, sinon
 *       Sleyvazh/forever-roster).
 *
 * Tests : node --test scripts/companion-release.test.mjs (faux fichiers et fausses signatures).
 */
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP = path.join(ROOT, "apps", "companion");
const DEFAULT_REPO = "Sleyvazh/forever-roster";

function fail(msg) {
  console.error(`::error::${msg}`);
  process.exit(1);
}

function help() {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const m = /\/\*\*\n([\s\S]*?)\*\//.exec(text);
  console.log((m?.[1] ?? "").replace(/^ \* ?/gm, ""));
  process.exit(0);
}

// Arguments
const argv = process.argv.slice(2);
const opt = { check: "", tag: "", dirWindows: "", dirLinux: "", out: "", repo: "" };
if (!argv.length || argv.includes("--help") || argv.includes("-h")) help();
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--check") opt.check = argv[++i] ?? "";
  else if (a === "--tag") opt.tag = argv[++i] ?? "";
  // --dir : ancien nom de --dir-windows (relance d'un run d'avant la 0.4.0)
  else if (a === "--dir" || a === "--dir-windows") opt.dirWindows = argv[++i] ?? "";
  else if (a === "--dir-linux") opt.dirLinux = argv[++i] ?? "";
  else if (a === "--out") opt.out = argv[++i] ?? "";
  else if (a === "--repo") opt.repo = argv[++i] ?? "";
  else fail(`Argument inconnu : ${a} (--help).`);
}
const tag = opt.check || opt.tag;
if (!tag) fail("Tag à préciser : --check companion-v0.3.0, ou --tag companion-v0.3.0 --dir … --out … (--help).");

// Tag : companion-v0.3.0 (pas de suffixe : une Release est toujours la version que l'appli installera)
const tagMatch = /^companion-v(\d+\.\d+\.\d+)$/.exec(tag);
if (!tagMatch) fail(`Tag « ${tag} » non reconnu : companion-v0.3.0 (trois nombres, pas de suffixe).`);
const version = tagMatch[1];

// Version de l'appli : tauri.conf.json fait foi ; package.json et Cargo.toml doivent dire la même chose
const conf = JSON.parse(readFileSync(path.join(APP, "src-tauri", "tauri.conf.json"), "utf8"));
const pkg = JSON.parse(readFileSync(path.join(APP, "package.json"), "utf8"));
const cargo = readFileSync(path.join(APP, "Cargo.toml"), "utf8").match(/^version = "([^"]+)"/m)?.[1] ?? "";
const versions = { "src-tauri/tauri.conf.json": conf.version, "package.json": pkg.version, "Cargo.toml": cargo };
const wrong = Object.entries(versions).filter(([, v]) => v !== version);
if (wrong.length) {
  fail(`Le tag ${tag} annonce ${version}, mais apps/companion : ${wrong.map(([f, v]) => `${f} en ${v || "?"}`).join(", ")}. Rien n'est publié.`);
}

// Changements de cette version
let notes = "";
try {
  const text = readFileSync(path.join(APP, "CHANGELOG.md"), "utf8").replace(/\r\n/g, "\n");
  const esc = version.replace(/\./g, "\\.");
  const m = new RegExp(`^## v?${esc}(?![\\d.])[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m").exec(text);
  notes = m?.[1].trim() ?? "";
} catch { /* fichier absent : message ci-dessous */ }
if (!notes) fail(`Ajoute une section « ## ${version} » dans apps/companion/CHANGELOG.md : c'est le texte de la Release et de la mise à jour.`);

// Clé publique de signature : sans elle, l'appli n'installe rien (et tauri build ne saurait pas quoi vérifier)
const pubkey = String(conf.plugins?.updater?.pubkey ?? "").trim();
if (!pubkey) {
  fail("plugins > updater > pubkey est vide dans apps/companion/src-tauri/tauri.conf.json : mets-y la clé publique de signature (docs/operations.md, « Mises à jour de Roster Companion ») avant de publier.");
}
if (!conf.plugins?.updater?.endpoints?.length) fail("plugins > updater > endpoints est vide dans tauri.conf.json.");

if (opt.check) {
  console.log(`${tag} : version ${version} partout, section du CHANGELOG présente (${notes.split("\n").length} lignes), clé publique configurée.`);
  process.exit(0);
}

// Fichiers construits et leurs signatures : Windows (installateur NSIS) et Linux (AppImage), les deux ou rien
if (!opt.dirWindows || !opt.dirLinux || !opt.out) {
  fail("--dir-windows (installateur), --dir-linux (AppImage) et --out (dossier de sortie) sont obligatoires avec --tag.");
}

/**
 * Le fichier de la version du tag dans `dir` et sa signature minisign. Le dossier peut contenir d'anciens fichiers
 * (cache de target/ sur la CI, 4/11 : 0.1.0 pris à la place de 0.3.3) : on prend celui de la version, et seulement lui.
 */
function pick(dir, { label, any, suffix }) {
  let files = [];
  try { files = readdirSync(dir); } catch { fail(`Dossier ${dir} illisible : ${label} manquant.`); }
  const found = files.filter(f => any.test(f));
  if (!found.length) fail(`Aucun fichier ${label} dans ${dir} : le build ${label} manque, rien n'est publié.`);
  const name = found.find(f => f.endsWith(`_${version}${suffix}`));
  if (!name) fail(`Pas de ${label} en version ${version} dans ${dir} (trouvés : ${found.join(", ")}).`);
  const sigName = files.find(f => f === `${name}.sig`);
  if (!sigName) fail(`Pas de ${name}.sig : tauri build n'a pas signé le fichier ${label} (secret TAURI_SIGNING_PRIVATE_KEY, et createUpdaterArtifacts dans la configuration du build).`);
  const signature = readFileSync(path.join(dir, sigName), "utf8").trim();
  if (!/^[A-Za-z0-9+/=\s]+$/.test(signature) || signature.length < 100) fail(`${sigName} ne ressemble pas à une signature (base64 écrit par tauri build).`);
  if (!Buffer.from(signature, "base64").toString("utf8").startsWith("untrusted comment:")) {
    fail(`${sigName} n'est pas une signature minisign (le texte décodé doit commencer par « untrusted comment: »).`);
  }
  const bytes = readFileSync(path.join(dir, name));
  return { name, bytes, signature, sha256: createHash("sha256").update(bytes).digest("hex"), dir };
}

const builds = [
  {
    target: "windows-x86_64",
    system: "Windows",
    ...pick(opt.dirWindows, { label: "installateur Windows (*-setup.exe)", any: /-setup\.exe$/i, suffix: "_x64-setup.exe" }),
    asset: `Roster-Companion_${version}_x64-setup.exe`,
    /** Nom fixe de la dernière version (bouton Windows de la page Addon du site). */
    stable: "Roster-Companion-setup.exe",
  },
  {
    target: "linux-x86_64",
    system: "Linux",
    ...pick(opt.dirLinux, { label: "AppImage Linux (*.AppImage)", any: /\.AppImage$/i, suffix: "_amd64.AppImage" }),
    asset: `Roster-Companion_${version}_x86_64.AppImage`,
    /** Nom fixe de la dernière version (bouton Linux de la page Addon du site). */
    stable: "Roster-Companion-x86_64.AppImage",
  },
];

// Sortie
const repo = opt.repo || process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) fail(`Dépôt « ${repo} » : attendu propriétaire/dépôt.`);
const urlOf = name => `https://github.com/${repo}/releases/download/${tag}/${name}`;
const stableUrlOf = name => `https://github.com/${repo}/releases/latest/download/${name}`;
const pubDate = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const platforms = Object.fromEntries(builds.map(b => [b.target, { signature: b.signature, url: urlOf(b.asset) }]));
const latest = { version, notes, pub_date: pubDate, platforms };

const assets = path.join(opt.out, "assets");
mkdirSync(assets, { recursive: true });
const sums = [];
for (const b of builds) {
  copyFileSync(path.join(b.dir, b.name), path.join(assets, b.asset));
  copyFileSync(path.join(b.dir, b.name), path.join(assets, b.stable));
  writeFileSync(path.join(assets, `${b.asset}.sig`), `${b.signature}\n`);
  sums.push(`${b.sha256}  ${b.asset}`, `${b.sha256}  ${b.stable}`);
}
writeFileSync(path.join(assets, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
writeFileSync(path.join(assets, "SHA256SUMS.txt"), `${sums.join("\n")}\n`);
const [win, lin] = builds;
const mo = b => (b.bytes.length / 1048576).toFixed(1);
const body = [
  notes,
  "",
  `Windows : [${win.asset}](${urlOf(win.asset)}) (${mo(win)} Mo, SHA-256 \`${win.sha256}\`) ; la dernière version est toujours à ${stableUrlOf(win.stable)} (bouton de la page Addon du site). Pendant la bêta, l'installateur n'est pas signé pour Windows : SmartScreen → « Informations complémentaires » → « Exécuter quand même ».`,
  "",
  `Linux : [${lin.asset}](${urlOf(lin.asset)}) (${mo(lin)} Mo, SHA-256 \`${lin.sha256}\`) ; la dernière version est toujours à ${stableUrlOf(lin.stable)}. Rends le fichier exécutable une fois : \`chmod +x ${lin.stable}\` (ou clic droit › Propriétés › Autoriser l'exécution), puis lance-le.`,
  "",
  "L'appli propose cette version toute seule (vérification au démarrage, puis une fois par jour) : « Installer » télécharge la nouvelle version, vérifie sa signature et relance l'appli. Windows et Linux sortent toujours ensemble.",
].join("\n");
writeFileSync(path.join(opt.out, "notes.md"), `${body}\n`);

const lines = [
  `### Roster Companion ${version} (${tag})`,
  "",
  ...builds.map(b => `- ${b.asset} : ${b.bytes.length} octets, SHA-256 \`${b.sha256}\``),
  `- latest.json : ${builds.map(b => b.target).join(", ")}`,
  "",
  notes,
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
