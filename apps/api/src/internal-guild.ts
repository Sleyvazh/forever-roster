import { announcedLevels, LAUNCH_AT, MAX_LEVEL, RACE_START, raceDateText, type LevelAnnounce } from "@forever/game-data";
import { and, asc, countDistinct, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "./app";
import { gameGuilds, groups, guildLevels, guildMembers } from "./db/schema";
import { siteForGame } from "./lib/site";

/**
 * API interne du bot pour la Course au 60 (Forever) : montées de niveau à annoncer dans le salon de la guilde, selon le
 * réglage de la guilde (rien, les 60 seulement par défaut, tous les 10 niveaux de 20 à 60). Une seule fois par perso et
 * par palier (announced_at), jamais avant la sortie (5/11 00:00, heure de Paris). Seulement les vraies montées (date
 * exacte de l'addon ou vue entre deux listes), pas le niveau d'un perso au premier relevé, et seulement les récentes
 * (3 jours) : changer le réglage ne publie pas d'anciennes montées.
 * Un perso que la liste montre pour la première fois déjà 60 (une recrue, ou une arrivée pendant que les listes
 * n'étaient pas prises : Poulpito et Wannabe le 29/11) : « rejoint la guilde, déjà niveau 60 » (joined), sans rang ;
 * pas ceux du premier relevé de la guilde (tous les membres d'alors).
 */

/** Une montée récente seulement. */
export const ANNOUNCE_WINDOW_MS = 3 * 86400e3;

export interface LevelAnnounceView {
  id: string; channelId: string; group: { id: string; name: string; lang: "fr" | "en" }; url: string;
  /** Nom complet du perso (liste de guilde). */
  name: string; cls: string; level: number;
  /** Rang dans la guilde pour ce palier (« 1re de la guilde ») et date (exacte ou « vers le »). */
  rank: number; at: string; exact: boolean; when: string;
  /** Arrivé dans la guilde déjà à ce niveau (vu pour la première fois) : « rejoint la guilde, déjà niveau 60 », sans rang. */
  joined: boolean;
}

export function guildAnnounceRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, cfg } = ctx;

  app.post("/internal/discord/guild/levels/claim", async () => {
    const now = ctx.now?.() ?? new Date();
    if (now.getTime() < LAUNCH_AT) return { announces: [] };
    const since = new Date(Math.max(RACE_START, now.getTime() - ANNOUNCE_WINDOW_MS));
    const gs = await db.select({ id: groups.id, name: groups.name, lang: groups.lang, channelId: groups.discordChannelId, setting: groups.levelAnnounces, firstRosterAt: gameGuilds.firstRosterAt })
      .from(groups).innerJoin(gameGuilds, eq(gameGuilds.groupId, groups.id))
      .where(and(eq(groups.game, "forever"), isNotNull(groups.discordChannelId), ne(groups.levelAnnounces, "none")));
    const announces: LevelAnnounceView[] = [];
    for (const g of gs) {
      const levels = announcedLevels(g.setting as LevelAnnounce);
      const due = await db.select({ guid: guildLevels.guid, level: guildLevels.level }).from(guildLevels)
        .where(and(eq(guildLevels.groupId, g.id), isNull(guildLevels.announcedAt), inArray(guildLevels.level, levels), gte(guildLevels.reachedAt, since),
          or(inArray(guildLevels.source, ["exact", "roster"]),
            // Arrivé déjà 60, après le premier relevé de la guilde
            g.firstRosterAt ? and(eq(guildLevels.source, "seen"), eq(guildLevels.level, MAX_LEVEL), gt(guildLevels.reachedAt, g.firstRosterAt)) : undefined)))
        .orderBy(asc(guildLevels.reachedAt), asc(guildLevels.level), asc(guildLevels.guid)).limit(20);
      for (const d of due) {
        // Réservé une seule fois (deux relèves du bot en même temps n'annoncent pas deux fois)
        const [c] = await db.update(guildLevels).set({ announcedAt: now })
          .where(and(eq(guildLevels.groupId, g.id), eq(guildLevels.guid, d.guid), eq(guildLevels.level, d.level), isNull(guildLevels.announcedAt)))
          .returning({ reachedAt: guildLevels.reachedAt, source: guildLevels.source });
        if (!c) continue;
        const [m] = await db.select({ name: guildMembers.name, cls: guildMembers.cls }).from(guildMembers)
          .where(and(eq(guildMembers.groupId, g.id), eq(guildMembers.guid, d.guid)));
        if (!m) continue;
        // Rang : persos de la guilde arrivés à ce niveau (ou plus haut) avant lui depuis la sortie, plus un (ex æquo : même rang)
        const [before] = await db.select({ n: countDistinct(guildLevels.guid) }).from(guildLevels)
          .where(and(eq(guildLevels.groupId, g.id), gte(guildLevels.level, d.level), gte(guildLevels.reachedAt, new Date(RACE_START)), lt(guildLevels.reachedAt, c.reachedAt), ne(guildLevels.guid, d.guid)));
        const exact = c.source === "exact";
        announces.push({
          id: `${g.id}:${d.guid}:${d.level}`, channelId: g.channelId!, group: { id: g.id, name: g.name, lang: g.lang }, url: `${siteForGame(cfg, "forever").origin}/groups/${g.id}/membres/course`,
          name: m.name, cls: m.cls, level: d.level, rank: (before?.n ?? 0) + 1, at: c.reachedAt.toISOString(), exact, when: raceDateText(c.reachedAt.getTime(), exact, undefined, g.lang),
          joined: c.source === "seen",
        });
      }
    }
    return { announces: announces.sort((a, b) => a.at.localeCompare(b.at)) };
  });
}
