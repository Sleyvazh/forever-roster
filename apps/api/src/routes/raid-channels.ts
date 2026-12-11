import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { groups } from "../db/schema";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { membership, requireRole } from "../lib/groups";
import { parse } from "../lib/http";
import { raidChannelSettings, releaseRaidChannels } from "../lib/raid-channels";
import { currentUser, requireAuth } from "../lib/session";

/** Réglage « Où vont les raids » (Administration › Discord) : un salon pour chaque raid, ou tous dans #raids. */
const gid = z.object({ id: z.uuid() });

export async function raidChannelRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  app.get("/:id/raid-channels", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await membership(db, id, u.id);
    return { settings: await raidChannelSettings(db, id) };
  });

  app.put("/:id/raid-channels", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { each } = parse(z.object({ each: z.boolean() }).strict(), req.body);
    await db.update(groups).set({ oneChannelPerRaid: each, raidChannelError: null, raidChannelRetryAt: null }).where(eq(groups.id, id));
    // Coupé : les salons des raids sont supprimés tout de suite, les annonces reviennent dans #raids
    if (!each) await releaseRaidChannels(db, { groupId: id });
    await audit(db, req, "group_raid_channels", { userId: u.id, groupId: id, meta: { each } });
    bus.group({ t: "group", g: id });
    bus.group({ t: "raids", g: id });
    return { settings: await raidChannelSettings(db, id) };
  });
}
