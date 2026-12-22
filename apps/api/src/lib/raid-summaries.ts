import { parseReportCode, summarizeReport, type RaidLogSummary } from "@forever/game-data";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { groups, raids, raidSummaries } from "../db/schema";
import { raidBooks } from "./raid-books";
import { audit } from "./audit";
import { badRequest, forbidden, HttpError, notFound } from "./http";
import { N } from "./i18n";
import { siteForGame } from "./site";
import { WclError, type Wcl } from "./wcl";

/**
 * Résumé du raid et podium (Warcraft Logs, 30/11/2026). Un officier, ou celui qui a créé le raid rattaché, pose le lien
 * d'un rapport (site ou /logs) ; le serveur lit le rapport une fois, calcule le résumé (@forever/game-data, wcl.ts) et le
 * garde. Page publique /resume/<slug> ; retiré par un officier, le lien ne marche plus.
 */

/** Écart maximal entre l'heure prévue d'un raid du site et le début du rapport pour les rattacher. */
const MATCH_MS = 4 * 3_600_000;
/** « Actualiser » : pas plus d'une fois par minute et par résumé. */
const REFRESH_MS = 60_000;

type Group = typeof groups.$inferSelect;
type Role = "owner" | "officer" | "member";
type Row = typeof raidSummaries.$inferSelect;

export interface RaidSummaryView {
  id: string;
  slug: string;
  url: string;
  reportUrl: string;
  raidId: string | null;
  raidName: string | null;
  group: { id: string; name: string; lang: "fr" | "en"; game: Group["game"] };
  /** Sans les chiffres par joueur : ils restent sur le serveur (hauts faits à venir) ; les morts ne sortent qu'en total. */
  summary: Omit<RaidLogSummary, "players">;
  present: string[];
  loot: { itemId: number; name: string }[];
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
}

const isOfficer = (role: Role | null) => role === "owner" || role === "officer";

export function wclHttpError(e: unknown): unknown {
  if (!(e instanceof WclError)) return e;
  switch (e.kind) {
    case "not-configured": return new HttpError(503, N("Warcraft Logs n'est pas configuré sur ce site."));
    case "private": return badRequest(N("Ce rapport est privé : sur Warcraft Logs, passe-le en « Public » ou « Non listé », puis recolle le lien."));
    case "not-found": return notFound(N("Rapport introuvable sur Warcraft Logs : vérifie le lien."));
    case "no-boss": return badRequest(N("Ce rapport n'a aucun combat de boss."));
    default: return new HttpError(502, N("Warcraft Logs ne répond pas. Réessaie dans quelques minutes."));
  }
}

const slugOf = () => {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
};

/** Raid de la guilde le plus proche du début du rapport, à 4 h près. */
async function matchRaid(db: Db, groupId: string, startMs: number) {
  const at = new Date(startMs);
  const [r] = await db.select().from(raids).where(and(
    eq(raids.groupId, groupId),
    gte(raids.scheduledAt, new Date(startMs - MATCH_MS)), lte(raids.scheduledAt, new Date(startMs + MATCH_MS)),
  )).orderBy(sql`abs(extract(epoch from ${raids.scheduledAt}) - extract(epoch from ${at.toISOString()}::timestamptz))`).limit(1);
  return r ?? null;
}

export async function summaryView(db: Db, cfg: Config, row: Row, viewerRole: Role | null): Promise<RaidSummaryView> {
  const [g] = await db.select().from(groups).where(eq(groups.id, row.groupId));
  const raid = row.raidId ? (await db.select({ name: raids.name }).from(raids).where(eq(raids.id, row.raidId)))[0] ?? null : null;
  const book = row.raidId ? (await raidBooks(db, { raidIds: [row.raidId] }))[0] ?? null : null;
  return {
    id: row.id, slug: row.slug,
    url: `${siteForGame(cfg, g!.game).origin}/resume/${row.slug}`,
    reportUrl: `${new URL(cfg.WCL_API_URL).origin}/reports/${row.code}`,
    raidId: row.raidId, raidName: raid?.name ?? null,
    group: { id: g!.id, name: g!.name, lang: g!.lang, game: g!.game },
    summary: (({ players: _players, ...shown }) => shown)(row.summary),
    present: (book?.attendees ?? []).map(a => a.name).sort((a, b) => a.localeCompare(b)),
    // Tel qu'il compte : receveurs corrigés et saisies à la main ; pas les objets que le maître du butin garde encore
    loot: (book?.loot ?? []).filter(l => !l.state).map(l => ({ itemId: l.itemId, name: l.name })),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    canManage: isOfficer(viewerRole),
  };
}

/**
 * Pose (ou remet à jour) le résumé d'un rapport. `raidId` : depuis la page d'un raid ; sinon le raid le plus proche.
 * Droits : officiers, ou créateur du raid rattaché ; un résumé retiré ne revient que par un officier.
 */
export async function postSummary(db: Db, cfg: Config, wcl: Wcl, req: FastifyRequest | null, o: {
  group: Group; role: Role; userId: string; link: string; raidId?: string | null; now?: Date;
}): Promise<{ view: RaidSummaryView; created: boolean }> {
  const now = o.now ?? new Date();
  const code = parseReportCode(o.link);
  if (!code) throw badRequest(N("Lien Warcraft Logs illisible : colle l'adresse du rapport (…warcraftlogs.com/reports/…)."));
  const [existing] = await db.select().from(raidSummaries).where(and(eq(raidSummaries.groupId, o.group.id), eq(raidSummaries.code, code)));
  const raidById = async (id: string) => (await db.select().from(raids).where(and(eq(raids.id, id), eq(raids.groupId, o.group.id))))[0] ?? null;
  const explicit = o.raidId ? await raidById(o.raidId) : null;
  if (o.raidId && !explicit) throw notFound(N("Raid introuvable."));
  const known = explicit ?? (existing?.raidId ? await raidById(existing.raidId) : null);
  // Droits vérifiés avant d'appeler Warcraft Logs quand le raid est déjà connu (page du raid, ou résumé déjà posé)
  const allowedBy = (raid: { createdBy: string | null } | null) => isOfficer(o.role) || (!!raid && raid.createdBy === o.userId);
  if (existing?.removedAt && !isOfficer(o.role)) throw forbidden(N("Ce résumé a été retiré par un officier."));
  if ((explicit || existing) && !allowedBy(known)) throw forbidden(N("Réservé aux officiers et à celui qui a créé le raid."));
  if (existing && now.getTime() - existing.updatedAt.getTime() < REFRESH_MS) throw new HttpError(429, N("Résumé déjà mis à jour il y a moins d'une minute."));

  let summary: RaidLogSummary;
  try { summary = summarizeReport(await wcl.fetchReport(code)); }
  catch (e) {
    if (e instanceof Error && e.message === "no-boss") throw wclHttpError(new WclError("no-boss"));
    throw wclHttpError(e);
  }
  const raid = known ?? await matchRaid(db, o.group.id, summary.startTime);
  if (!allowedBy(raid)) throw forbidden(N("Réservé aux officiers et à celui qui a créé le raid."));

  const values = {
    raidId: raid?.id ?? null, title: summary.title.slice(0, 200), zone: summary.zone, summary,
    startedAt: new Date(summary.startTime), endedAt: new Date(summary.endTime), updatedAt: now,
  };
  let row: Row;
  if (existing) {
    [row] = await db.update(raidSummaries).set({ ...values, removedAt: null }).where(eq(raidSummaries.id, existing.id)).returning() as [Row];
  } else {
    [row] = await db.insert(raidSummaries).values({ ...values, groupId: o.group.id, code, slug: slugOf(), postedBy: o.userId, createdAt: now }).returning() as [Row];
  }
  await audit(db, req, "raid_summary_posted", { userId: o.userId, groupId: o.group.id, meta: { summaryId: row.id, code, raidId: row.raidId } });
  return { view: await summaryView(db, cfg, row, o.role), created: !existing };
}

export async function loadSummary(db: Db, id: string) {
  const [row] = await db.select().from(raidSummaries).where(eq(raidSummaries.id, id));
  if (!row) throw notFound(N("Résumé introuvable."));
  return row;
}

export async function removeSummary(db: Db, req: FastifyRequest | null, row: Row, by: { userId: string; role: Role }, now = new Date()) {
  if (!isOfficer(by.role)) throw forbidden(N("Réservé aux officiers de la guilde."));
  if (row.removedAt) return;
  await db.update(raidSummaries).set({ removedAt: now }).where(eq(raidSummaries.id, row.id));
  await audit(db, req, "raid_summary_removed", { userId: by.userId, groupId: row.groupId, meta: { summaryId: row.id, code: row.code, title: row.title } });
}
