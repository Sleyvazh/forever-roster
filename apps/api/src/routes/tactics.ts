import { BASE_TACTICS, JOURNAL_RAIDS, journalBosses, sanitizeTacticBlock, TACTIC_BLOCKS, type TacticBlock } from "@forever/game-data";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { tacticEdits } from "../db/schema";
import { audit } from "../lib/audit";
import { membership, requireRole } from "../lib/groups";
import { notFound, parse } from "../lib/http";
import { reqLang } from "../lib/i18n";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Journal de raid : la tactique de chaque boss des trois raids. Base livrée avec le produit (packages/game-data), retouchée
 * bloc par bloc par les officiers de la guilde ; les membres lisent le résultat. Un bloc retouché vide (`[]`) n'affiche rien ;
 * `null` retire la retouche et rend le bloc à la base.
 */
const gid = z.object({ id: z.uuid() });
const bid = z.object({ id: z.uuid(), boss: z.string().min(1).max(80) });
const editInput = z.object({
  block: z.enum(TACTIC_BLOCKS),
  lines: z.array(z.string().max(2000)).max(40).nullable(),
});

export async function tacticRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  app.get("/:id/tactics", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const role = await membership(db, id, u.id);
    const lang = reqLang(req);
    const rows = await db.select().from(tacticEdits).where(eq(tacticEdits.groupId, id));
    return {
      canEdit: role !== "member",
      bosses: JOURNAL_RAIDS.flatMap(raid => journalBosses(raid).map(b => {
        const base = BASE_TACTICS[b.key] ?? null;
        const edits: Partial<Record<TacticBlock, { lines: string[]; by: string; at: string }>> = {};
        for (const e of rows.filter(r => r.boss === b.key)) {
          if ((TACTIC_BLOCKS as readonly string[]).includes(e.block)) edits[e.block as TacticBlock] = { lines: e.lines, by: e.updatedByName ?? "", at: e.updatedAt.toISOString() };
        }
        return { key: b.key, name: b.name, raid, base: base ? base[lang] : null, unsure: base?.unsure === true, ref: base?.ref ?? null, edits };
      })),
    };
  });

  app.put("/:id/tactics/:boss", async (req) => {
    const u = currentUser(req);
    const p = parse(bid, req.params);
    await requireRole(db, p.id, u.id, "officer");
    if (!JOURNAL_RAIDS.some(raid => journalBosses(raid).some(b => b.key === p.boss))) throw notFound("Ce boss n'est pas dans le Journal.");
    const body = parse(editInput, req.body);
    const where = and(eq(tacticEdits.groupId, p.id), eq(tacticEdits.boss, p.boss), eq(tacticEdits.block, body.block));
    if (body.lines === null) await db.delete(tacticEdits).where(where);
    else {
      const now = new Date();
      const values = { lines: sanitizeTacticBlock(body.lines, body.block), version: Math.floor(now.getTime() / 1000), updatedBy: u.id, updatedByName: u.displayName, updatedAt: now };
      await db.insert(tacticEdits).values({ groupId: p.id, boss: p.boss, block: body.block, ...values })
        .onConflictDoUpdate({ target: [tacticEdits.groupId, tacticEdits.boss, tacticEdits.block], set: values });
    }
    await audit(db, req, "tactic_edited", { userId: u.id, groupId: p.id, meta: { boss: p.boss, block: body.block, reset: body.lines === null } });
    return { ok: true };
  });
}
