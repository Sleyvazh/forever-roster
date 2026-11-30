import { ButtonStyle, ComponentType, type APIButtonComponent } from "discord.js";
import type { PrizeKey } from "@forever/game-data";
import type { RaidSummaryView } from "./api";
import { colon, langOf, N, tr, trn, type Lang } from "./i18n";
import { escapeMd, type MessagePayload } from "./render";

/**
 * /logs (podium Warcraft Logs, 30/11/2026) : la carte du bot, dans la langue de la guilde. Podium des DPS, prix, ligne
 * des boss ; boutons vers le résumé du site et le rapport. Pas d'image (choix de Flo, 29/11). Fonction pure.
 */

const GOLD = 0xc8a04b;
const MEDALS = ["🥇", "🥈", "🥉"];
export const PRIZE_LABEL: Record<PrizeKey, { emoji: string; label: string }> = {
  guardian: { emoji: "😇", label: N("Ange gardien") },
  bulwark: { emoji: "🛡️", label: N("Rempart") },
  silence: { emoji: "🤫", label: N("Silence !") },
  antidote: { emoji: "🧪", label: N("Antidote") },
  purge: { emoji: "✨", label: N("Purge !") },
  standing: { emoji: "🧍", label: N("Toujours debout") },
};
/** Au plus 12 noms sur la ligne « Toujours debout ». */
const MAX_NAMES = 12;

const grouped = (n: number, lang: Lang) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "fr" ? " " : ",");

const dayOf = (ms: number, lang: Lang) => {
  const parts = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "2-digit", month: "2-digit" }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? "";
  return `${get("weekday")} ${get("day")}/${get("month")}`;
};

const duration = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
};

export function renderLogsCard(v: RaidSummaryView, lang: Lang = langOf(v.group)): MessagePayload {
  const s = v.summary;
  const name = v.raidName ?? (s.zone || s.title || tr(lang, "Raid"));
  const lines: string[] = [];
  if (s.podium.length) {
    lines.push(`**${tr(lang, "Podium des DPS")}**`);
    s.podium.forEach((p, i) => lines.push(`${MEDALS[i]} **${escapeMd(p.name)}** · ${grouped(p.dps, lang)} DPS`));
  }
  if (s.prizes.length) {
    if (lines.length) lines.push("");
    lines.push(`**${tr(lang, "Les prix de la soirée")}**`);
    for (const p of s.prizes) {
      const shown = p.names.slice(0, MAX_NAMES).map(n => `**${escapeMd(n.name)}**`).join(", ");
      const more = p.names.length > MAX_NAMES ? ` ${tr(lang, "et {n} autres", { n: p.names.length - MAX_NAMES })}` : "";
      lines.push(`${PRIZE_LABEL[p.key].emoji} ${tr(lang, PRIZE_LABEL[p.key].label)}${colon(lang)}${shown}${more}`);
    }
  }
  const killed = s.bosses.filter(b => b.kill).length;
  const stats = [
    `${killed} / ${s.bosses.length} boss`,
    trn(lang, s.wipes, "{n} essai", "{n} essais"),
    duration(s.durationMs),
    trn(lang, s.deaths, "{n} mort", "{n} morts"),
  ].join(" · ");
  if (lines.length) lines.push("");
  lines.push(stats);
  const buttons: APIButtonComponent[] = [
    { type: ComponentType.Button, style: ButtonStyle.Link, label: tr(lang, "Voir le résumé"), url: v.url },
    { type: ComponentType.Button, style: ButtonStyle.Link, label: tr(lang, "Rapport Warcraft Logs"), url: v.reportUrl },
  ];
  return {
    embeds: [{
      title: `🏆 ${name} · ${dayOf(s.startTime, lang)}`.slice(0, 256), url: v.url, color: GOLD,
      description: lines.join("\n").slice(0, 4000), footer: { text: v.group.name.slice(0, 200) },
    }],
    components: [{ type: ComponentType.ActionRow, components: buttons }],
    allowedMentions: { parse: [] },
  };
}
