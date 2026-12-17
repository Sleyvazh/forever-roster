import type { Game } from "@forever/game-data";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { groups, tavernBets } from "./db/schema";
import { renderBetCard } from "./lib/bet-card";
import { betDiscordView, betHistory, betPublished, betsOutbox } from "./lib/bets-discord";
import { notFound, parse } from "./lib/http";
import { N } from "./lib/i18n";
import { siteForGame } from "./lib/site";
import { load, rowOf } from "./lib/tavern-bets";

/**
 * API interne du bot pour les paris de la Taverne (17/12/2026) : messages à poser ou refaire dans le salon des paris,
 * carte illustrée de chaque pari. Les achats depuis Discord passent par les mêmes règles que le site (lib/tavern-bets.ts).
 */

const snowflake = z.string().regex(/^\d{5,25}$/);
const idParam = z.object({ id: z.uuid() });

type Helpers = {
  linkedMember(discordUserId: string, groupId: string): Promise<{ user: { id: string; displayName: string; placeholder: boolean } | null; role: "owner" | "officer" | "member" | null }>;
};

export function betRoutes(app: FastifyInstance, db: Db, cfg: Config, h: Helpers) {
  void h;
  const originOf = (game: Game) => siteForGame(cfg, game).origin;

  app.get("/internal/discord/bets/outbox", async () => ({ bets: await betsOutbox(db, originOf) }));

  app.get("/internal/discord/bets/:id/view", async (req: FastifyRequest) => {
    const v = await betDiscordView(db, parse(idParam, req.params).id, originOf);
    if (!v) throw notFound(N("Pari introuvable."));
    return v;
  });

  app.post("/internal/discord/bets/:id/published", async (req: FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ channelId: snowflake, messageId: snowflake, changedAt: z.iso.datetime({ offset: true }) }), req.body);
    await betPublished(db, id, { ...body, changedAt: new Date(body.changedAt) });
    return { ok: true };
  });

  /** Carte du pari (PNG), dans la langue de la guilde. */
  app.get("/internal/discord/bets/:id/card.png", async (req: FastifyRequest, reply) => {
    const { id } = parse(idParam, req.params);
    const [r] = await db.select({ bet: tavernBets, lang: groups.lang }).from(tavernBets).innerJoin(groups, eq(groups.id, tavernBets.groupId)).where(eq(tavernBets.id, id));
    if (!r) throw notFound(N("Pari introuvable."));
    const { trades, who, raidOf } = await load(db, r.bet.groupId, [r.bet]);
    const row = rowOf(r.bet, trades, who, raidOf(r.bet.raidId), "", new Date());
    const png = await renderBetCard({
      status: row.status === "proposed" ? "open" : row.status, outcome: r.bet.outcome, price: row.price, pot: row.pot, bettors: row.bettors,
      history: await betHistory(db, r.bet),
    }, r.lang);
    return reply.type("image/png").header("cache-control", "no-store").send(png);
  });
}
