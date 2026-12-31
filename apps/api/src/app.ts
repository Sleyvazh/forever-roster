import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyServerOptions } from "fastify";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { HttpError } from "./lib/http";
import { errorText, reqLang, tr } from "./lib/i18n";
import type { Mailer } from "./lib/mailer";
import { registerSession } from "./lib/session";
import { accountRoutes } from "./routes/account";
import { authRoutes } from "./routes/auth";
import { battlenetRoutes } from "./routes/battlenet";
import { adminRoutes } from "./routes/admin";
import { reportRoutes } from "./routes/reports";
import { discordInviteRoutes, discordRoutes } from "./routes/discord";
import { characterRoutes } from "./routes/characters";
import { gameDataRoutes } from "./routes/gamedata";
import { groupPublicRoutes, groupRoutes } from "./routes/groups";
import { templateRoutes } from "./routes/templates";
import { lootRoutes } from "./routes/loot";
import { raidManualRoutes } from "./routes/raid-manual";
import { reachRoutes } from "./routes/reach";
import { raidChannelRoutes } from "./routes/raid-channels";
import { absenceRoutes } from "./routes/absences";
import { orderRoutes } from "./routes/orders";
import { outingRoutes } from "./routes/outings";
import { pollRoutes } from "./routes/polls";
import { guildRoutes } from "./routes/guild";
import { discordGuestRoutes } from "./routes/discord-guests";
import { groupFeedbackRoutes } from "./routes/group-feedback";
import { accountConsumablesRoutes, consumablesRoutes } from "./routes/consumables";
import { tavernRoutes } from "./routes/tavern";
import { characterPvpRoutes, groupPvpRoutes } from "./routes/pvp";
import { tavernBetsRoutes } from "./routes/tavern-bets";
import { tavernGoldRoutes } from "./routes/tavern-gold";
import { prepRoutes } from "./routes/prep";
import { healRoutes } from "./routes/heals";
import { tacticRoutes } from "./routes/tactics";
import { planRoutes } from "./routes/plans";
import { journalRoutes } from "./routes/journal";
import { bisRoutes } from "./routes/bis";
import { eventRoutes } from "./routes/events";
import { raidRoutes } from "./routes/raids";
import { addonRoutes } from "./routes/addon";
import { weekRoutes } from "./routes/week";
import { raidLogRoutes } from "./routes/raidlogs";
import { publicRaidSummaryRoutes, raidSummaryRoutes } from "./routes/raid-summaries";
import { imageRoutes } from "./routes/images";
import { IMAGE_TYPES, MAX_UPLOAD_BYTES } from "./lib/images";
import { siteRoutes } from "./routes/site";
import { deviceRoutes } from "./routes/devices";
import { syncKeyRoutes, syncRoutes } from "./routes/sync";
import { registerDeviceAuth } from "./lib/device-auth";

export interface AppContext {
  db: Db;
  cfg: Config;
  mailer: Mailer;
  /** Injectable pour les tests (Battle.net, Have I Been Pwned). */
  fetch: typeof fetch;
  /** Horloge de la Course au 60, de l'accueil de la guilde et de la surveillance du site (tests : une date après la sortie) ; Date.now sinon. */
  now?: () => Date;
}

declare module "fastify" {
  interface FastifyInstance { ctx: AppContext }
}

export interface BuildOptions {
  ctx: AppContext;
  logger?: FastifyServerOptions["logger"];
  rateLimit?: boolean;
}

export async function buildApp({ ctx, logger = false, rateLimit: withRateLimit = true }: BuildOptions) {
  const app = Fastify({
    logger,
    trustProxy: ctx.cfg.TRUST_PROXY,
    bodyLimit: 256 * 1024,
  });
  app.decorate("ctx", ctx);

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: "same-origin" },
  });
  await app.register(cookie);
  if (withRateLimit) {
    await app.register(rateLimit, { global: true, max: ctx.cfg.RATE_LIMIT_MAX, timeWindow: "1 minute" });
  }

  registerSession(app);
  registerDeviceAuth(app);

  // Images envoyées en binaire brut (le navigateur a déjà recadré) ; limite propre à ce type de contenu.
  app.addContentTypeParser(IMAGE_TYPES, { parseAs: "buffer", bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) => done(null, body));

  // Messages d'erreur dans la langue de la requête (lib/i18n.ts : en-tête X-Lang du site, sinon la langue du compte)
  app.setErrorHandler((err, req, reply) => {
    const lang = reqLang(req);
    if (err instanceof HttpError) return reply.code(err.status).send({ error: errorText(lang, err.key, err.vars), ...(err.code && { code: err.code }) });
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send({ error: tr(lang, "Trop de requêtes. Réessaie dans quelques minutes.") });
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: tr(lang, "Requête invalide.") });
    req.log.error({ err }, "Erreur interne");
    return reply.code(500).send({ error: tr(lang, "Erreur interne. Réessaie plus tard.") });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: tr(reqLang(req), "Introuvable.") }));

  app.get("/api/health", async () => ({ ok: true }));

  await app.register(siteRoutes, { prefix: "/api/site" });
  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(battlenetRoutes, { prefix: "/api/auth/battlenet" });
  await app.register(reportRoutes, { prefix: "/api/reports" });
  await app.register(adminRoutes, { prefix: "/api/admin" });
  await app.register(discordRoutes, { prefix: "/api/auth/discord" });
  await app.register(discordInviteRoutes, { prefix: "/api/discord" });
  await app.register(accountRoutes, { prefix: "/api/account" });
  await app.register(characterRoutes, { prefix: "/api/characters" });
  await app.register(gameDataRoutes, { prefix: "/api/gamedata" });
  await app.register(groupPublicRoutes, { prefix: "/api/groups" });
  await app.register(groupRoutes, { prefix: "/api/groups" });
  await app.register(raidRoutes, { prefix: "/api/groups" });
  await app.register(addonRoutes, { prefix: "/api" });
  await app.register(weekRoutes, { prefix: "/api/week" });
  await app.register(raidSummaryRoutes, { prefix: "/api" });
  await app.register(publicRaidSummaryRoutes, { prefix: "/api/public" });
  await app.register(raidLogRoutes, { prefix: "/api" });
  await app.register(templateRoutes, { prefix: "/api/groups" });
  await app.register(lootRoutes, { prefix: "/api/groups" });
  await app.register(raidManualRoutes, { prefix: "/api/groups" });
  await app.register(reachRoutes, { prefix: "/api/groups" });
  await app.register(raidChannelRoutes, { prefix: "/api/groups" });
  await app.register(orderRoutes, { prefix: "/api/groups" });
  await app.register(outingRoutes, { prefix: "/api/groups" });
  await app.register(pollRoutes, { prefix: "/api/groups" });
  await app.register(guildRoutes, { prefix: "/api/groups" });
  await app.register(discordGuestRoutes, { prefix: "/api/groups" });
  await app.register(groupFeedbackRoutes, { prefix: "/api/groups" });
  await app.register(prepRoutes, { prefix: "/api/groups" });
  await app.register(healRoutes, { prefix: "/api/groups" });
  await app.register(tacticRoutes, { prefix: "/api/groups" });
  await app.register(planRoutes, { prefix: "/api/groups" });
  await app.register(journalRoutes, { prefix: "/api" });
  await app.register(consumablesRoutes, { prefix: "/api/groups" });
  await app.register(tavernRoutes, { prefix: "/api/groups" });
  await app.register(groupPvpRoutes, { prefix: "/api/groups" });
  await app.register(characterPvpRoutes, { prefix: "/api/characters" });
  await app.register(tavernBetsRoutes, { prefix: "/api/groups" });
  await app.register(tavernGoldRoutes, { prefix: "/api/groups" });
  await app.register(accountConsumablesRoutes, { prefix: "/api/account" });
  await app.register(bisRoutes, { prefix: "/api/bis" });
  await app.register(absenceRoutes, { prefix: "/api/absences" });
  await app.register(imageRoutes, { prefix: "/api/images" });
  await app.register(eventRoutes, { prefix: "/api/events" });
  // Roster Companion (lot K1) : appairage des appareils et synchro par jeton
  await app.register(deviceRoutes, { prefix: "/api/devices" });
  await app.register(syncRoutes, { prefix: "/api/sync" });
  // Partage entre joueurs : clé publique du site, sans jeton (hors du crochet d'authentification de syncRoutes)
  await app.register(syncKeyRoutes, { prefix: "/api/sync" });

  return app;
}
