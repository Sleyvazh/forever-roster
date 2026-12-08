import { SITE_INFO, type Game, type SiteInfo } from "@forever/game-data";
import type { FastifyRequest } from "fastify";
import type { Config } from "../config";

/**
 * Le site : APP_ORIGIN (Forever Roster). Sa seconde adresse (RETAIL_ORIGIN, Roster pour WoW Retail) est retirée avec
 * l'allègement du 08/12/2026 ; les fonctions gardent leur forme pour leurs appels (liens des e-mails, invitations,
 * retour de Discord).
 */
export interface Site extends SiteInfo { origin: string; host: string }

const hostOf = (origin: string) => new URL(origin).host.toLowerCase();

export const sites = (cfg: Config): Site[] => [{ ...SITE_INFO.forever, origin: cfg.APP_ORIGIN, host: hostOf(cfg.APP_ORIGIN) }];
export const siteForHost = (cfg: Config, _host?: string): Site => sites(cfg)[0]!;
/** Site d'une requête. */
export const siteOf = (cfg: Config, req: FastifyRequest) => siteForHost(cfg, req.host);
/** Site d'un jeu (liens vers un groupe). */
export const siteForGame = (cfg: Config, _game: Game): Site => sites(cfg)[0]!;
