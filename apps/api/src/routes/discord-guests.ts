import { normalizeGuid } from "@forever/game-data";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../lib/audit";
import { bus, charsChanged } from "../lib/events";
import { requireRole } from "../lib/groups";
import { foreverGroup } from "../lib/guild";
import { badRequest, parse } from "../lib/http";
import { adoptMemberGuest, attachGuestToMember, discordGuests, linkDiscordGuest, MAX_LINKED, removePlaceholderAs, type Converted } from "../lib/placeholders";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Inscrits Discord sans compte (16/12/2026), officiers et propriétaire de la guilde :
 *   GET  /:id/discord-guests                        → { guests: DiscordGuest[] } : les Discord qui ont une inscription ou un
 *                                                     vote libres (✱) dans la guilde, le plus récent d'abord
 *   POST /:id/discord-guests/:discordUserId/link    { guids } → 201 { user, characters, converted, reused } : lier à ses
 *                                                     persos de la liste du jeu (Forever ; guids[0] son main) : compte sans connexion
 *   POST /:id/discord-guests/:discordUserId/adopt   → { converted } : ce Discord est celui d'un membre : ses ✱ passent sur son compte
 *   POST /:id/discord-guests/:discordUserId/attach  { userId } → { user, converted } : ce Discord n'est à aucun compte ; ses ✱
 *                                                     passent sur le compte d'un membre (vrai compte) qui ne l'a pas lié, sans le lier
 *   DELETE /:id/placeholders/:userId                → { restored, fiches, deleted } : retirer un compte sans connexion ; ses inscriptions redeviennent ✱
 * Règles dans lib/placeholders.ts.
 */

const gid = z.object({ id: z.uuid() });
const guestParam = gid.extend({ discordUserId: z.string().regex(/^\d{17,20}$/) });

export async function discordGuestRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  const now = () => app.ctx.now?.() ?? new Date();
  app.addHook("preHandler", requireAuth);

  /** Après coup (les événements partis pendant la transaction ont pu précéder son enregistrement) : pages ouvertes à recharger. */
  function changed(groupId: string, converted: Converted) {
    bus.group({ t: "raids", g: groupId });
    if (converted.outings) bus.group({ t: "outings", g: groupId });
    if (converted.votes) bus.group({ t: "polls", g: groupId });
  }

  app.get("/:id/discord-guests", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    return { guests: await discordGuests(db, id) };
  });

  /** ① « 🔗 Lier… » et ③ « Créer sa fiche… » pour un inscrit Discord : compte sans connexion, ses fiches, ses ✱ convertis. */
  app.post("/:id/discord-guests/:discordUserId/link", async (req, reply) => {
    const u = currentUser(req);
    const p = parse(guestParam, req.params);
    const body = parse(z.object({ guids: z.array(z.string().max(40)).min(1).max(MAX_LINKED) }), req.body);
    const guids = body.guids.map(g => normalizeGuid(g));
    if (guids.some(g => !g)) throw badRequest("GUID invalide.");
    await requireRole(db, p.id, u.id, "officer");
    await foreverGroup(db, p.id);
    const r = await linkDiscordGuest(db, p.id, p.discordUserId, { guids: guids as string[] }, u, now());
    await audit(db, req, "placeholder_linked", {
      userId: u.id, groupId: p.id, meta: { target: r.user.id, discordName: r.discordName, characters: r.characters.map(c => c.name), converted: r.converted },
    });
    changed(p.id, r.converted);
    bus.group({ t: "group", g: p.id });
    bus.group({ t: "guild", g: p.id });
    bus.group({ t: "chars", g: p.id });
    await charsChanged(db, r.user.id);
    return reply.code(201).send({ user: r.user, characters: r.characters, converted: r.converted, reused: r.reused });
  });

  /** « Rattacher ses inscriptions libres à son compte » : le Discord d'un membre de la guilde. */
  app.post("/:id/discord-guests/:discordUserId/adopt", async (req) => {
    const u = currentUser(req);
    const p = parse(guestParam, req.params);
    await requireRole(db, p.id, u.id, "officer");
    const r = await adoptMemberGuest(db, p.id, p.discordUserId, now());
    await audit(db, req, "guest_signups_adopted", { userId: u.id, groupId: p.id, meta: { target: r.user.id, targetName: r.user.displayName, converted: r.converted } });
    changed(p.id, r.converted);
    return { converted: r.converted };
  });

  /** « Rattacher au compte de… » : les ✱ d'un Discord passent sur le compte d'un membre qui n'a pas lié ce Discord. */
  app.post("/:id/discord-guests/:discordUserId/attach", async (req) => {
    const u = currentUser(req);
    const p = parse(guestParam, req.params);
    await requireRole(db, p.id, u.id, "officer");
    const body = parse(z.object({ userId: z.uuid() }), req.body);
    const r = await attachGuestToMember(db, p.id, p.discordUserId, body.userId, now());
    await audit(db, req, "guest_signups_adopted", {
      userId: u.id, groupId: p.id, meta: { target: r.user.id, targetName: r.user.displayName, converted: r.converted, by: "officer" },
    });
    changed(p.id, r.converted);
    return { user: r.user, converted: r.converted };
  });

  /** Supprimer un compte sans connexion de la guilde : ses inscriptions redeviennent ✱, ses fiches sont supprimées. */
  app.delete("/:id/placeholders/:userId", async (req) => {
    const u = currentUser(req);
    const p = parse(gid.extend({ userId: z.uuid() }), req.params);
    await requireRole(db, p.id, u.id, "officer");
    return removePlaceholderAs(db, req, p.id, p.userId, u, now());
  });
}
