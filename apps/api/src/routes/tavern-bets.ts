import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { parse } from "../lib/http";
import { currentUser, requireAuth } from "../lib/session";
import { approveBet, betDetail, betsPage, cancelBet, closeBet, createBet, deleteProposal, resolveBet, tradeBet } from "../lib/tavern-bets";

/** Paris de la Taverne (16/12/2026, premier essai) : vue Paris, création, propositions, achats, gestion. Voir lib/tavern-bets.ts. */

const gid = z.object({ id: z.uuid() });
const bid = z.object({ id: z.uuid(), betId: z.uuid() });
const side = z.enum(["yes", "no"]);
const when = z.iso.datetime({ offset: true }).transform(s => new Date(s));
const newBet = z.object({
  question: z.string().max(500), closesAt: when, startPct: z.number().int().optional(),
  raidId: z.uuid().nullable().optional(), excluded: z.array(z.uuid()).max(100).optional(),
  currency: z.enum(["tokens", "gold"]).optional(),
});
const approve = z.object({ closesAt: when.optional(), startPct: z.number().int().optional(), excluded: z.array(z.uuid()).max(100).optional() });
const trade = z.discriminatedUnion("action", [
  z.object({ action: z.literal("buy"), side, amount: z.number().int().min(1).max(1_000_000) }),
  z.object({ action: z.literal("sell"), side, shares: z.number().int().min(1).max(10_000_000) }),
  // Pari en or (17/12/2026) : une mise en pièces de cuivre (po entières)
  z.object({ action: z.literal("stake"), side, amount: z.number().int().min(1).max(1_000_000_000) }),
]);

export async function tavernBetsRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);
  const changed = (g: string) => bus.group({ t: "tavern", g });

  app.get("/:id/tavern/bets", async req => betsPage(db, parse(gid, req.params).id, currentUser(req).id));
  app.get("/:id/tavern/bets/:betId", async req => {
    const p = parse(bid, req.params);
    return betDetail(db, p.id, currentUser(req).id, p.betId);
  });

  app.post("/:id/tavern/bets", async req => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const r = await createBet(db, id, u.id, parse(newBet, req.body));
    if (r.status === "open") await audit(db, req, "bet_open", { userId: u.id, groupId: id, meta: { bet: r.id } });
    changed(id);
    return betDetail(db, id, u.id, r.id);
  });

  app.post("/:id/tavern/bets/:betId/approve", async req => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    await approveBet(db, p.id, u.id, p.betId, parse(approve, req.body ?? {}));
    await audit(db, req, "bet_open", { userId: u.id, groupId: p.id, meta: { bet: p.betId } });
    changed(p.id);
    return betDetail(db, p.id, u.id, p.betId);
  });

  app.delete("/:id/tavern/bets/:betId", async req => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    await deleteProposal(db, p.id, u.id, p.betId);
    changed(p.id);
    return { ok: true };
  });

  app.post("/:id/tavern/bets/:betId/trade", async req => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    await tradeBet(db, p.id, u.id, p.betId, parse(trade, req.body));
    changed(p.id);
    return betDetail(db, p.id, u.id, p.betId);
  });

  app.post("/:id/tavern/bets/:betId/close", async req => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    await closeBet(db, p.id, u.id, p.betId);
    changed(p.id);
    return betDetail(db, p.id, u.id, p.betId);
  });

  app.post("/:id/tavern/bets/:betId/resolve", async req => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    const { outcome } = parse(z.object({ outcome: side }), req.body);
    await resolveBet(db, p.id, u.id, p.betId, outcome);
    await audit(db, req, "bet_resolve", { userId: u.id, groupId: p.id, meta: { bet: p.betId, outcome } });
    changed(p.id);
    return betDetail(db, p.id, u.id, p.betId);
  });

  app.post("/:id/tavern/bets/:betId/cancel", async req => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    await cancelBet(db, p.id, u.id, p.betId);
    await audit(db, req, "bet_cancel", { userId: u.id, groupId: p.id, meta: { bet: p.betId } });
    changed(p.id);
    return betDetail(db, p.id, u.id, p.betId);
  });
}
