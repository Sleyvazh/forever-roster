import { z } from "zod";
import type { Config } from "../config";

/**
 * Battle.net : connexion et liaison du compte (OAuth, scope openid). L'import des persos de WoW Retail (Roster) est
 * retiré avec l'allègement du 08/12/2026. Les identifiants (BNET_CLIENT_ID / BNET_CLIENT_SECRET) restent sur le serveur.
 */
export interface BlizzardCtx { cfg: Config; fetch: typeof fetch }

const TIMEOUT = 8000;

export class BlizzardError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const basicAuth = (cfg: Config) => `Basic ${Buffer.from(`${encodeURIComponent(cfg.BNET_CLIENT_ID)}:${encodeURIComponent(cfg.BNET_CLIENT_SECRET)}`).toString("base64")}`;
const tokenShape = z.object({ access_token: z.string().min(1), expires_in: z.number().optional() });

/** Code OAuth → jeton de l'utilisateur (connexion ou liaison). */
export async function exchangeCode(ctx: BlizzardCtx, code: string, redirectUri: string): Promise<string> {
  const res = await ctx.fetch(new URL("/token", ctx.cfg.BNET_OAUTH_HOST), {
    method: "POST",
    headers: { Authorization: basicAuth(ctx.cfg), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new BlizzardError(res.status, `token ${res.status}`);
  return tokenShape.parse(await res.json()).access_token;
}
