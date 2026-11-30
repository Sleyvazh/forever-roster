import type { WclNormalized, WclRole } from "@forever/game-data";
import { z } from "zod";
import type { Config } from "../config";

/**
 * Warcraft Logs, API v2 (GraphQL), pour le podium de fin de raid (30/11/2026). Jeton d'application (client credentials),
 * gardé en mémoire jusqu'à une minute avant son expiration ; une requête par rapport (combats de boss, joueurs, rôles,
 * tableaux des dégâts, soins et dégâts subis, événements d'interruptions, de dissipations et de morts), plus une par page
 * d'événements en trop. Seuls les rapports publics ou non listés sont lisibles. La réponse est ramenée à `WclNormalized`.
 */

export type WclErrorKind = "not-configured" | "not-found" | "private" | "no-boss" | "unavailable";
export class WclError extends Error {
  constructor(readonly kind: WclErrorKind, message: string = kind) { super(message); }
}

const TIMEOUT = 15_000;
const PAGE_LIMIT = 10_000;
/** Au plus 20 pages par sorte d'événement (200 000 événements) : au-delà, le rapport est tronqué plutôt que bloquant. */
const MAX_PAGES = 20;
const FAR = 1e13;

const EVENT_KINDS = { interrupts: "Interrupts", dispels: "Dispels", deaths: "Deaths" } as const;
type EventKind = keyof typeof EVENT_KINDS;

const events = (alias: string, dataType: string, start = 0) =>
  `${alias}: events(dataType: ${dataType}, killType: Encounters, hostilityType: Friendlies, startTime: ${start}, endTime: ${FAR}, limit: ${PAGE_LIMIT}) { data nextPageTimestamp }`;

const REPORT_QUERY = (code: string) => `query {
  reportData {
    report(code: "${code}") {
      title startTime endTime
      zone { name }
      fights(killType: Encounters) { id encounterID name kill startTime endTime friendlyPlayers }
      masterData { actors(type: "Player") { id name subType type } }
      playerDetails(killType: Encounters, endTime: ${FAR})
      damageDone: table(dataType: DamageDone, killType: Encounters, endTime: ${FAR})
      healing: table(dataType: Healing, killType: Encounters, endTime: ${FAR})
      damageTaken: table(dataType: DamageTaken, killType: Encounters, endTime: ${FAR})
      ${events("interrupts", EVENT_KINDS.interrupts)}
      ${events("dispels", EVENT_KINDS.dispels)}
      ${events("deaths", EVENT_KINDS.deaths)}
    }
  }
}`;

const PAGE_QUERY = (code: string, kind: EventKind, start: number) =>
  `query { reportData { report(code: "${code}") { ${events("page", EVENT_KINDS[kind], start)} } } }`;

type Event = { type?: string; sourceID?: number; targetID?: number; fight?: number; isBuff?: boolean };
type Page = { data?: Event[] | null; nextPageTimestamp?: number | null } | null | undefined;
type Entry = { id?: number; total?: number };
type Table = { data?: { entries?: Entry[] } } | null | undefined;

/** Réponse brute de `report(code)` (seuls les champs lus). */
export interface WclRawReport {
  title?: string | null; startTime?: number; endTime?: number; zone?: { name?: string | null } | null;
  fights?: { id: number; name?: string; kill?: boolean | null; startTime: number; endTime: number; friendlyPlayers?: number[] | null }[] | null;
  masterData?: { actors?: { id: number; name: string; subType?: string | null; type?: string | null }[] | null } | null;
  playerDetails?: { data?: { playerDetails?: Partial<Record<"tanks" | "healers" | "dps", { id: number }[]>> } } | null;
  damageDone?: Table; healing?: Table; damageTaken?: Table;
  interrupts?: Page; dispels?: Page; deaths?: Page;
}

const totals = (t: Table) => {
  const out: Record<number, number> = {};
  for (const e of t?.data?.entries ?? []) if (typeof e.id === "number" && typeof e.total === "number") out[e.id] = (out[e.id] ?? 0) + e.total;
  return out;
};
const count = (evs: Event[], pick: (e: Event) => number | undefined) => {
  const out: Record<number, number> = {};
  for (const e of evs) { const id = pick(e); if (typeof id === "number") out[id] = (out[id] ?? 0) + 1; }
  return out;
};

/** Ramène la réponse à la forme du calcul ; `extra` : événements des pages suivantes, ajoutés à ceux de la réponse. */
export function normalizeReport(r: WclRawReport, extra: Record<EventKind, Event[]>): WclNormalized {
  const evs = (k: EventKind) => [...(r[k]?.data ?? []), ...extra[k]];
  const roles: Record<number, WclRole> = {};
  const pd = r.playerDetails?.data?.playerDetails ?? {};
  for (const [list, role] of [["dps", "dps"], ["healers", "healer"], ["tanks", "tank"]] as const) for (const p of pd[list] ?? []) roles[p.id] = role;
  const dispels = evs("dispels");
  const start = r.startTime ?? 0;
  return {
    title: r.title ?? "",
    startTime: start,
    endTime: r.endTime ?? start,
    zone: r.zone?.name ?? null,
    fights: (r.fights ?? []).map(f => ({ id: f.id, name: f.name ?? "?", kill: !!f.kill, startTime: start + f.startTime, endTime: start + f.endTime, players: f.friendlyPlayers ?? [] })),
    actors: (r.masterData?.actors ?? []).filter(a => !a.type || a.type === "Player").map(a => ({ id: a.id, name: a.name, cls: a.subType ?? "" })),
    roles,
    damageDone: totals(r.damageDone),
    healing: totals(r.healing),
    damageTaken: totals(r.damageTaken),
    interrupts: count(evs("interrupts").filter(e => !e.type || e.type === "interrupt"), e => e.sourceID),
    dispelsFriendly: count(dispels.filter(e => (!e.type || e.type === "dispel") && !e.isBuff), e => e.sourceID),
    dispelsEnemy: count(dispels.filter(e => (!e.type || e.type === "dispel") && e.isBuff), e => e.sourceID),
    deaths: evs("deaths").filter(e => (!e.type || e.type === "death") && typeof e.targetID === "number" && typeof e.fight === "number")
      .map(e => ({ id: e.targetID!, fight: e.fight! })),
  };
}

const tokenShape = z.object({ access_token: z.string().min(1), expires_in: z.number().optional() });

export interface Wcl {
  configured: boolean;
  fetchReport(code: string): Promise<WclNormalized>;
  /** Réponse brute de la première requête (pour `wcl:check`). */
  rawReport(code: string): Promise<WclRawReport>;
}

export function createWcl(cfg: Config, fetchImpl: typeof fetch = fetch): Wcl {
  const configured = !!(cfg.WCL_CLIENT_ID && cfg.WCL_CLIENT_SECRET);
  let cached: { token: string; until: number } | null = null;

  async function token(fresh = false) {
    if (!fresh && cached && cached.until > Date.now()) return cached.token;
    let res: Response;
    try {
      res = await fetchImpl(cfg.WCL_OAUTH_URL, {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(`${cfg.WCL_CLIENT_ID}:${cfg.WCL_CLIENT_SECRET}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials" }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (e) { throw new WclError("unavailable", `token: ${e instanceof Error ? e.message : "network"}`); }
    if (!res.ok) throw new WclError("unavailable", `token ${res.status}`);
    const t = tokenShape.parse(await res.json());
    cached = { token: t.access_token, until: Date.now() + Math.max(60, (t.expires_in ?? 3600) - 60) * 1000 };
    return cached.token;
  }

  async function query(q: string, retried = false): Promise<WclRawReport & { page?: Page }> {
    let res: Response;
    try {
      res = await fetchImpl(cfg.WCL_API_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${await token(retried)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (e) { if (e instanceof WclError) throw e; throw new WclError("unavailable", "api: network"); }
    if (res.status === 401 && !retried) { cached = null; return query(q, true); }
    if (!res.ok) throw new WclError("unavailable", `api ${res.status}`);
    const body = await res.json() as { data?: { reportData?: { report?: WclRawReport | null } }; errors?: { message?: string }[] };
    const msg = (body.errors ?? []).map(e => e.message ?? "").join(" ");
    const report = body.data?.reportData?.report;
    if (!report) {
      if (/permission|private/i.test(msg)) throw new WclError("private", msg);
      if (/not exist|not found|no report/i.test(msg) || !msg) throw new WclError("not-found", msg || "report: null");
      throw new WclError("unavailable", msg);
    }
    return report;
  }

  async function rawReport(code: string) {
    if (!configured) throw new WclError("not-configured");
    return query(REPORT_QUERY(code));
  }

  return {
    configured,
    rawReport,
    async fetchReport(code) {
      const r = await rawReport(code);
      const extra: Record<EventKind, Event[]> = { interrupts: [], dispels: [], deaths: [] };
      for (const kind of Object.keys(EVENT_KINDS) as EventKind[]) {
        let next = r[kind]?.nextPageTimestamp ?? null;
        for (let i = 0; next != null && i < MAX_PAGES; i++) {
          const p = (await query(PAGE_QUERY(code, kind, next))).page;
          extra[kind].push(...(p?.data ?? []));
          next = p?.nextPageTimestamp ?? null;
        }
      }
      return normalizeReport(r, extra);
    },
  };
}

// Un client par contexte de l'application (son jeton reste en mémoire), avec le fetch du contexte (simulé en test)
const perCtx = new WeakMap<object, Wcl>();
export function wclFor(ctx: { cfg: Config; fetch: typeof fetch }): Wcl {
  let w = perCtx.get(ctx);
  if (!w) { w = createWcl(ctx.cfg, ctx.fetch); perCtx.set(ctx, w); }
  return w;
}
