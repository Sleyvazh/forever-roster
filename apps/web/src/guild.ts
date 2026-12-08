import {
  zonedParts,
  type GuildBankLogResponse, type GuildBankResponse, type GuildChar, type GuildHistoryResponse, type GuildHomeResponse, type GuildLinkResponse, type GuildMembersResponse,
} from "@forever/game-data";
import { useQuery } from "@tanstack/react-query";
import { get } from "./api";
import { getLang, t, tn } from "./i18n";
import { dayShort, dayTitle, monthLong } from "./i18n/dates";

/**
 * Guilde du jeu (Forever, lot « Guilde ») : requêtes de l'API (routes /api/groups/:id/guild…, /home) et petits textes
 * de dates, à l'heure de Paris. Les écrans sont dans pages/HomePage.tsx, components/GuildMembers.tsx et GuildBank.tsx (la banque, lot « Banque »).
 */

/** Clés des requêtes : rechargées par l'événement en direct « guild » (live.ts). */
export const guildKeys = {
  members: (g: string) => ["guild", g] as const,
  history: (g: string, kind: string) => ["guild-history", g, kind] as const,
  home: (g: string) => ["guild-home", g] as const,
  link: (g: string) => ["guild-link", g] as const,
  bank: (g: string) => ["guild-bank", g] as const,
  bankLog: (g: string, kind: string) => ["guild-bank-log", g, kind] as const,
};
export const GUILD_QUERY_ROOTS = ["guild", "guild-history", "guild-home", "guild-link", "guild-bank", "guild-bank-log"] as const;

export const useGuildMembers = (g: string, enabled = true) => useQuery({ queryKey: guildKeys.members(g), queryFn: () => get<GuildMembersResponse>(`/groups/${g}/guild`), enabled });
export const useGuildHome = (g: string) => useQuery({ queryKey: guildKeys.home(g), queryFn: () => get<GuildHomeResponse>(`/groups/${g}/home`) });
export const useGuildLink = (g: string, enabled = true) => useQuery({ queryKey: guildKeys.link(g), queryFn: () => get<GuildLinkResponse>(`/groups/${g}/guild/link`), enabled });
export const fetchHistory = (g: string, kind: string, before?: string) =>
  get<GuildHistoryResponse>(`/groups/${g}/guild/history?kind=${kind}${before ? `&before=${encodeURIComponent(before)}` : ""}`);
export const useGuildBank = (g: string) => useQuery({ queryKey: guildKeys.bank(g), queryFn: () => get<GuildBankResponse>(`/groups/${g}/guild/bank`) });
/** Dernière ligne reçue d'un journal de la banque : date et identifiant, la page suivante commence après elle. */
export interface BankLogCursor { before: string; beforeId: number }
/** Journal de la banque, 50 lignes par page ; cursor : la dernière ligne déjà reçue (exclue). */
export const fetchBankLog = (g: string, kind: "items" | "money", cursor?: BankLogCursor) =>
  get<GuildBankLogResponse>(`/groups/${g}/guild/bank/log?kind=${kind}${cursor ? `&before=${encodeURIComponent(cursor.before)}&beforeId=${cursor.beforeId}` : ""}`);

/* ---------- Dates (heure de Paris) ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
const DAY_MS = 86400e3;
/** Jour du calendrier (Paris) : nombre comparable. */
const dayNum = (d: Date) => { const z = zonedParts(d); return Date.UTC(z.year, z.month - 1, z.day) / DAY_MS; };

/** « 14/11 » (jour avant le mois, comme en anglais britannique) */
export const dayMonth = (iso: string) => { const z = zonedParts(new Date(iso)); return `${z.day}/${pad(z.month)}`; };
/** « mer. 18/11 » */
export const shortDay = (iso: string) => `${dayShort(zonedParts(new Date(iso)).weekday)} ${dayMonth(iso)}`;
/** « Mercredi 18 novembre » / « Wednesday 18 November » */
export const longDay = (iso: string) => { const z = zonedParts(new Date(iso)); return `${dayTitle(z.weekday)} ${z.day} ${monthLong(z.month)}`; };
/** Clé du jour (regroupement de l'historique). */
export const dayKey = (iso: string) => String(dayNum(new Date(iso)));

/** Dernière connexion : « en ligne », « il y a 40 min », « il y a 5 h », « hier », « il y a 9 jours » ; old : plus de 7 jours. */
export function seenText(online: boolean, lastOnlineAt: string | null, now = new Date()): { text: string; state: "on" | "" | "old" } {
  if (online) return { text: t("en ligne"), state: "on" };
  if (!lastOnlineAt) return { text: t("inconnue"), state: "" };
  const ms = now.getTime() - Date.parse(lastOnlineAt);
  if (ms < 3600e3) return { text: t("il y a {n} min", { n: Math.max(1, Math.round(ms / 60e3)) }), state: "" };
  if (ms < 20 * 3600e3) return { text: t("il y a {n} h", { n: Math.round(ms / 3600e3) }), state: "" };
  const d = Math.max(1, dayNum(now) - dayNum(new Date(lastOnlineAt)));
  return { text: d === 1 ? t("hier") : tn(d, "il y a {n} jour", "il y a {n} jours"), state: d > 7 ? "old" : "" };
}
/** Actif depuis moins de N jours (en ligne compris). */
export const activeWithin = (c: Pick<GuildChar, "online" | "lastOnlineAt">, days: number, now = Date.now()) =>
  c.online || (!!c.lastOnlineAt && now - Date.parse(c.lastOnlineAt) < days * DAY_MS);

/** Relevé « il y a 12 min », « il y a 3 h », « hier », « le 14/11 ». */
export function agoText(iso: string, now = new Date()) {
  const ms = now.getTime() - Date.parse(iso);
  if (ms < 60e3) return t("à l'instant");
  if (ms < 3600e3) return t("il y a {n} min", { n: Math.round(ms / 60e3) });
  if (ms < 20 * 3600e3) return t("il y a {n} h", { n: Math.round(ms / 3600e3) });
  const d = dayNum(now) - dayNum(new Date(iso));
  return d <= 1 ? t("hier") : t("le {date}", { date: dayMonth(iso) });
}

/** Exposant d'un rang dans la guilde : « 1re » (la place), « 7e » ; en anglais « 1st », « 2nd », « 3rd », « 7th ». */
export const placeSuffix = (n: number) => {
  if (getLang() === "fr") return n === 1 ? "re" : "e";
  const ten = n % 100;
  return ten >= 11 && ten <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
};
