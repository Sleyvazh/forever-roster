import { channelNameFor, GAME_TIMEZONE } from "./time";

/**
 * Un salon Discord par raid (11/12/2026) : le bot crée le salon du raid à côté de #raids, y pose l'annonce et le
 * supprime 24 h après l'heure du raid (ou avec le raid). Partagé par l'API, le bot et le site.
 */

/** Refus de Discord à la création, affiché dans Administration › Discord : droit manquant, catégorie pleine, #raids introuvable, autre. */
export const RAID_CHANNEL_ERRORS = ["permission", "full", "missing", "other"] as const;
export type RaidChannelError = (typeof RAID_CHANNEL_ERRORS)[number];

/** Le salon d'un raid est supprimé 24 h après l'heure du raid. */
export const RAID_CHANNEL_KEEP_MS = 24 * 3600e3;

const MAX_NAME = 90;

/**
 * Nom du salon d'un raid : le nom du raid en minuscules, sans accents ni apostrophes, mots séparés par des tirets, puis
 * le jour et la date du raid dans la langue de la guilde (« hyjal-jeudi-10-12 » ; sans date : « hyjal »). 90 caractères
 * au plus : le nom du raid est raccourci, la date gardée.
 */
export function raidChannelName(raidName: string, date: Date | null, timeZone = GAME_TIMEZONE, lang: "fr" | "en" = "fr"): string {
  const slug = raidName.toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "raid";
  const suffix = date ? `-${channelNameFor(date, timeZone, lang)}` : "";
  return `${slug.slice(0, MAX_NAME - suffix.length).replace(/-+$/, "")}${suffix}`;
}
