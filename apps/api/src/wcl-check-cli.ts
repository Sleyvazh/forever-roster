import { parseReportCode, summarizeReport } from "@forever/game-data";
import { loadConfig } from "./config";
import { createWcl, normalizeReport } from "./lib/wcl";

/**
 * Vérifie Warcraft Logs depuis le serveur avec un vrai rapport (podium, 30/11/2026) :
 *   node dist/wcl-check.js <lien ou code du rapport> [--raw]
 * Affiche ce que le site en tire (boss, podium, prix) ; --raw affiche aussi la réponse brute de l'API, pour vérifier
 * l'adresse de l'API (WCL_API_URL) et la forme de ses tableaux.
 */
const args = process.argv.slice(2);
const code = parseReportCode(args.find(a => !a.startsWith("--")) ?? "");
if (!code) {
  console.error("Usage : wcl-check.js <lien ou code du rapport> [--raw]");
  process.exit(2);
}
const cfg = loadConfig();
const wcl = createWcl(cfg);
if (!wcl.configured) {
  console.error("WCL_CLIENT_ID et WCL_CLIENT_SECRET manquent dans le .env.");
  process.exit(1);
}
console.log(`API : ${cfg.WCL_API_URL}`);
try {
  if (args.includes("--raw")) {
    const raw = await wcl.rawReport(code);
    console.log(JSON.stringify(raw, null, 2).slice(0, 20_000));
    console.log("--- normalisé (première page) ---");
    console.log(JSON.stringify(normalizeReport(raw, { interrupts: [], dispels: [], deaths: [] }), null, 2).slice(0, 10_000));
  }
  const s = summarizeReport(await wcl.fetchReport(code));
  const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
  console.log(`${s.title} · ${s.zone ?? "?"} · ${Math.round(s.durationMs / 60000)} min · ${s.kills} tués, ${s.wipes} essais ratés, ${s.deaths} morts`);
  for (const b of s.bosses) console.log(`  ${b.kill ? "✓" : "✗"} ${b.name} (${b.tries} essai${b.tries > 1 ? "s" : ""})`);
  console.log("Podium :");
  s.podium.forEach((p, i) => console.log(`  ${i + 1}. ${p.name} (${p.cls}) ${Math.round(p.dps)} DPS, ${k(p.damage)} dégâts`));
  console.log("Prix :");
  for (const p of s.prizes) console.log(`  ${p.key} : ${p.names.map(n => n.name).join(", ")} (${p.value})`);
  console.log(`Joueurs : ${s.players.length} (${s.players.filter(p => p.role === "tank").length} tanks, ${s.players.filter(p => p.role === "healer").length} soigneurs)`);
} catch (e) {
  console.error(`Échec : ${e instanceof Error ? `${(e as { kind?: string }).kind ?? ""} ${e.message}` : e}`);
  process.exit(1);
}
