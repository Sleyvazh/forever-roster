import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { parse } from "../lib/http";
import { currentUser, requireAuth } from "../lib/session";
import { caisse, cancelDeposit, cancelWithdrawal, deposit, myGold, payDirect, payWithdrawal, requestWithdrawal, setLimits } from "../lib/tavern-gold";

/** Caisse en or des paris (17/12/2026) : mon or, la page Caisse, dépôts, retraits, plafonds. Voir lib/tavern-gold.ts. */

const gid = z.object({ id: z.uuid() });
const mid = z.object({ id: z.uuid(), moveId: z.uuid() });
const amount = z.number().int().min(1).max(1_000_000_000);

export async function tavernGoldRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);
  const changed = (g: string) => bus.group({ t: "tavern", g });

  app.get("/:id/tavern/gold", async req => myGold(db, parse(gid, req.params).id, currentUser(req).id));
  app.get("/:id/tavern/gold/caisse", async req => caisse(db, parse(gid, req.params).id, currentUser(req).id));

  app.post("/:id/tavern/gold/deposits", async req => {
    const { id } = parse(gid, req.params);
    const body = parse(z.object({ userId: z.uuid(), amount }), req.body);
    const r = await deposit(db, id, currentUser(req).id, body.userId, body.amount);
    changed(id);
    return r;
  });

  app.post("/:id/tavern/gold/deposits/:moveId/cancel", async req => {
    const p = parse(mid, req.params);
    await cancelDeposit(db, p.id, currentUser(req).id, p.moveId);
    changed(p.id);
    return { ok: true };
  });

  app.post("/:id/tavern/gold/withdrawals", async req => {
    const { id } = parse(gid, req.params);
    const body = parse(z.object({ amount }), req.body);
    const r = await requestWithdrawal(db, id, currentUser(req).id, body.amount);
    changed(id);
    return r;
  });

  app.post("/:id/tavern/gold/withdrawals/:moveId/cancel", async req => {
    const p = parse(mid, req.params);
    await cancelWithdrawal(db, p.id, currentUser(req).id, p.moveId);
    changed(p.id);
    return { ok: true };
  });

  app.post("/:id/tavern/gold/withdrawals/:moveId/paid", async req => {
    const p = parse(mid, req.params);
    await payWithdrawal(db, p.id, currentUser(req).id, p.moveId);
    changed(p.id);
    return { ok: true };
  });

  /** Le caissier rend l'or d'un joueur sans demande (ancien membre compris). */
  app.post("/:id/tavern/gold/withdrawals/direct", async req => {
    const { id } = parse(gid, req.params);
    const body = parse(z.object({ userId: z.uuid(), amount }), req.body);
    const r = await payDirect(db, id, currentUser(req).id, body.userId, body.amount);
    changed(id);
    return r;
  });

  app.put("/:id/tavern/gold/limits", async req => {
    const { id } = parse(gid, req.params);
    const u = currentUser(req);
    const body = parse(z.object({ maxStake: amount, maxBalance: amount }), req.body);
    await setLimits(db, id, u.id, body);
    await audit(db, req, "gold_limits_set", { userId: u.id, groupId: id, meta: body });
    changed(id);
    return { ok: true };
  });
}
