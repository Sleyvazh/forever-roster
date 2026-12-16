import { and, eq, gt, lt } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { discordEnabled } from "../config";
import { groupMembers, groups, oauthStates, users } from "../db/schema";
import { audit } from "../lib/audit";
import { randomToken, safeEqual, sha256 } from "../lib/crypto";
import { bus, charsChanged } from "../lib/events";
import { HttpError, noStore, parse } from "../lib/http";
import { mergePlaceholder } from "../lib/placeholder-merge";
import { adoptGuestSignups, lockDiscord, type Converted } from "../lib/placeholders";
import { requireAuth } from "../lib/session";
import { siteOf } from "../lib/site";

const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_COOKIE = "fr_discord";
const COOKIE_PATH = "/api/auth/discord";

/**
 * Liaison d'un compte Discord à un compte du site (OAuth2, portée « identify » seulement :
 * on lit l'identifiant et le pseudo, jamais l'e-mail ni les serveurs). Même protection que Battle.net :
 * state aléatoire haché en base ET cookie lié au navigateur, flux lancé par un POST protégé par le jeton CSRF.
 * Au retour (16/12/2026) : un compte sans connexion qui portait ce Discord est repris (lib/placeholder-merge.ts), et les
 * inscriptions libres (✱) de ce Discord dans ses guildes passent sur son compte ; la page Compte reçoit fiches, inscriptions
 * et guildes, ou `error=discord_merge_full`.
 */
export async function discordRoutes(app: FastifyInstance) {
  const { db, cfg } = app.ctx;
  // Retour sur l'adresse d'où part la liaison (un site, deux adresses : les deux sont déclarées chez Discord)
  const redirectUri = (req: FastifyRequest) => `${siteOf(cfg, req).origin}/api/auth/discord/callback`;
  const ensureEnabled = () => { if (!discordEnabled(cfg)) throw new HttpError(503, "La liaison Discord n'est pas configurée sur ce serveur."); };

  app.post("/link", { preHandler: requireAuth }, async (req, reply) => {
    ensureEnabled();
    noStore(reply);
    await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
    const state = randomToken();
    await db.insert(oauthStates).values({ stateHash: sha256(state), mode: "discord_link", userId: req.user!.id, expiresAt: new Date(Date.now() + STATE_TTL_MS) });
    reply.setCookie(STATE_COOKIE, state, { httpOnly: true, secure: cfg.COOKIE_SECURE, sameSite: "lax", path: COOKIE_PATH, maxAge: STATE_TTL_MS / 1000 });
    const url = new URL("/oauth2/authorize", cfg.DISCORD_HOST);
    url.search = new URLSearchParams({ client_id: cfg.DISCORD_CLIENT_ID, redirect_uri: redirectUri(req), response_type: "code", scope: "identify", state, prompt: "none" }).toString();
    return { url: url.toString() };
  });

  app.get("/callback", async (req, reply) => {
    const back = (q: string) => { reply.clearCookie(STATE_COOKIE, { path: COOKIE_PATH }); return reply.redirect(`${siteOf(cfg, req).origin}/account?${q}`); };
    ensureEnabled();
    const q = z.object({ code: z.string().max(500).optional(), state: z.string().max(100).optional(), error: z.string().max(100).optional() }).safeParse(req.query);
    if (!q.success || q.data.error || !q.data.code || !q.data.state) return back("error=discord_cancelled");
    const cookieState = req.cookies[STATE_COOKIE];
    if (!cookieState || !safeEqual(cookieState, q.data.state)) return back("error=discord_state");
    const [st] = await db.delete(oauthStates)
      .where(and(eq(oauthStates.stateHash, sha256(q.data.state)), eq(oauthStates.mode, "discord_link"), gt(oauthStates.expiresAt, new Date())))
      .returning();
    if (!st) return back("error=discord_state");
    // Le compte à lier doit être celui qui a lancé le flux, toujours connecté dans ce navigateur.
    if (!req.user || req.user.id !== st.userId) return back("error=discord_session");

    let du: { id: string; username: string };
    try { du = await fetchDiscordUser(app, q.data.code, redirectUri(req)); }
    catch (err) { req.log.warn({ err }, "Échec OAuth Discord"); return back("error=discord_exchange"); }

    // En une transaction : la reprise du compte sans connexion qui porte ce Discord (s'il y en a un), le lien, puis ses
    // inscriptions libres (✱) dans chacune de ses guildes. Même verrou que le lien d'un officier : un lien ou un retrait de ce
    // Discord en cours passe avant, ou attend la fin
    const userId = req.user.id;
    const now = app.ctx.now?.() ?? new Date();
    let done;
    try {
      done = await db.transaction(async tx => {
        await lockDiscord(tx, du.id);
        const [owner] = await tx.select({ id: users.id, placeholder: users.placeholder }).from(users).where(eq(users.discordId, du.id));
        if (owner && owner.id !== userId && !owner.placeholder) return null;
        const merged = owner?.placeholder ? await mergePlaceholder(tx, owner.id, userId) : null;
        const [me] = await tx.update(users).set({ discordId: du.id, discordUsername: du.username, updatedAt: new Date() }).where(eq(users.id, userId))
          .returning({ id: users.id, displayName: users.displayName });
        const mine = await tx.select({ id: groups.id, name: groups.name }).from(groupMembers).innerJoin(groups, eq(groups.id, groupMembers.groupId))
          .where(eq(groupMembers.userId, userId));
        const adopted: { groupId: string; converted: Converted }[] = [];
        for (const g of mine) adopted.push({ groupId: g.id, converted: await adoptGuestSignups(tx, g.id, me!, du.id, now) });
        return { me: me!, merged, adopted, names: new Map(mine.map(g => [g.id, g.name])) };
      });
    } catch (err) {
      if (err instanceof HttpError && err.code === "discord_merge_full") return back("error=discord_merge_full");
      throw err;
    }
    if (!done) return back("error=discord_taken");

    await audit(db, req, "discord_linked", { userId, meta: { username: du.username } });
    const { merged, adopted, names } = done;
    const adoptedN = adopted.reduce((n, a) => n + a.converted.raids + a.converted.outings, 0);
    const guildes = merged?.groups.map(g => names.get(g) ?? "") ?? [];
    if (merged) {
      const meta = { fiches: merged.fiches, inscriptions: merged.signups, guildes };
      for (const g of merged.groups) await audit(db, req, "placeholder_claimed", { userId, groupId: g, meta });
      if (!merged.groups.length) await audit(db, req, "placeholder_claimed", { userId, meta });
    }
    for (const a of adopted) {
      if (!a.converted.raids && !a.converted.outings && !a.converted.votes) continue;
      await audit(db, req, "guest_signups_adopted", { userId, groupId: a.groupId, meta: { target: userId, targetName: done.me.displayName, converted: a.converted } });
    }
    // Après l'enregistrement (les événements partis pendant la transaction ont pu le précéder) : pages ouvertes à recharger
    const touched = new Set([...(merged?.groups ?? []), ...adopted.filter(a => a.converted.raids || a.converted.outings || a.converted.votes).map(a => a.groupId)]);
    for (const g of touched) for (const t of ["raids", "outings", "polls", "group", "guild"] as const) bus.group({ t, g });
    if (merged) { await charsChanged(db, userId); await bus.membership(db, userId); }

    const inscriptions = (merged?.signups ?? 0) + adoptedN;
    if (merged) {
      return back(new URLSearchParams({ discord: "linked", fiches: merged.fiches.join(", "), inscriptions: String(inscriptions), guildes: guildes.join(", ") }).toString());
    }
    return back(inscriptions ? `discord=linked&inscriptions=${inscriptions}` : "discord=linked");
  });
}

/**
 * Lien « Ajouter le bot » (accueil public et Administration) : renvoie vers la page d'invitation de Discord.
 * Public, sans connexion : l'invitation se règle chez Discord, avec le compte de celui qui l'ouvre (il faut y
 * avoir le droit « Gérer le serveur »). Les droits demandés (84992) : voir les salons, envoyer des messages,
 * intégrer des liens et voir les anciens messages. Chez Discord, « Public Bot » doit être coché
 * (portail des développeurs, Bot), sinon les autres serveurs sont refusés.
 */
export async function discordInviteRoutes(app: FastifyInstance) {
  const { cfg } = app.ctx;
  app.get("/invite", async (_req, reply) => {
    if (!cfg.DISCORD_CLIENT_ID) throw new HttpError(404, "Bot non configuré");
    noStore(reply);
    const url = new URL("/oauth2/authorize", cfg.DISCORD_HOST);
    url.search = new URLSearchParams({ client_id: cfg.DISCORD_CLIENT_ID, scope: "bot applications.commands", permissions: "84992" }).toString();
    return reply.redirect(url.toString());
  });
}

async function fetchDiscordUser(app: FastifyInstance, code: string, redirectUri: string) {
  const { cfg, fetch: f } = app.ctx;
  const tokenRes = await f(new URL("/api/oauth2/token", cfg.DISCORD_HOST), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.DISCORD_CLIENT_ID, client_secret: cfg.DISCORD_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(8000),
  });
  if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
  const { access_token } = parse(z.object({ access_token: z.string().min(1) }), await tokenRes.json());
  const meRes = await f(new URL("/api/users/@me", cfg.DISCORD_HOST), { headers: { Authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(8000) });
  if (!meRes.ok) throw new Error(`users/@me ${meRes.status}`);
  const me = parse(z.object({ id: z.string().regex(/^\d{5,25}$/), username: z.string().min(1).max(64), global_name: z.string().max(64).nullable().optional() }), await meRes.json());
  return { id: me.id, username: me.global_name || me.username };
}
