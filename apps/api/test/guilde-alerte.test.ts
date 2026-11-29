import { type GuildHomeResponse, type GuildRaceResponse } from "@forever/game-data";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { characters, gameGuilds, groups, guildLevels, siteAlerts, users } from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { checkGuildLists } from "../src/lib/guild-health";
import { checkSiteStatus } from "../src/lib/site-status";
import { DAY, frl, HOUR, m, NOW, paste, scene as sceneOf, type Signed } from "./guild-helpers";
import { setup, type TestEnv } from "./helpers";

/**
 * Liste de guilde qui n'est plus prise (29/11 : 8 jours de listes ignorées sans que personne le voie) : alerte aux
 * officiers (« À faire » de l'Accueil) et aux admins (e-mail, salon des signalements), puis « de nouveau à jour » ;
 * annonce « rejoint la guilde, déjà niveau 60 » ; départ de la Course inchangé par une recrue déjà 60. Noms inventés.
 */

let env: TestEnv;
let internal: FastifyInstance;
const SECRET = "secret-interne-de-test-assez-long-0123456789";
beforeAll(async () => { env = await setup(); internal = await buildInternalApp(env.app.ctx); await internal.ready(); });
afterAll(async () => { await internal.close(); await env.close(); });
afterEach(() => { env.app.ctx.now = undefined; });

const db = () => env.app.ctx.db;
const scene = (name: string, others: string[] = []) => sceneOf(env, name, others);
const bot = (method: string, url: string) => internal.inject({ method: method as "POST", url, headers: { authorization: `Bearer ${SECRET}` } });
const home = async (s: Awaited<ReturnType<typeof scene>>, who: Signed) => s.get<GuildHomeResponse>(who, "/home");
/** Un perso du joueur rangé dans la guilde, synchronisé par l'addon à cette date. */
async function syncedChar(s: Awaited<ReturnType<typeof scene>>, who: Signed, name: string, at: Date) {
  const c = (await who.c.post("/api/characters", { name, race: "Troll", cls: "Mage", spec1: "Frost", level: 60 })).json().character as { id: string };
  expect((await who.c.put(`/api/groups/${s.g.id}/characters/${c.id}`, { assigned: true })).statusCode).toBe(200);
  await db().update(characters).set({ addonSyncedAt: at }).where(eq(characters.id, c.id));
  return c.id;
}
const guildAlerts = async (groupName: string) => (await db().select().from(siteAlerts).orderBy(asc(siteAlerts.id))).filter(a => a.text.includes(`« ${groupName} »`));

describe("liste de guilde pas à jour", () => {
  it("officiers (À faire) et admins (alerte, e-mail) ; relevé écarté expliqué ; une seule alerte ; « de nouveau à jour »", async () => {
    const s = await scene("Les Veilleurs", ["Ana"]);
    await db().update(users).set({ siteAdmin: true }).where(eq(users.id, s.owner.user.id));
    const K = m("Kaeldra Brisevent", 40), A = m("Anaëlle Sombrevent", 30);
    const T0 = NOW() - 5 * DAY;
    // Liste prise il y a 5 jours (lien automatique)
    expect((await paste(s.owner, frl({ at: T0, members: [K, A] }))).results[0]).toMatchObject({ status: "updated" });
    const now = new Date();
    // Personne ne synchronise depuis : rien à signaler
    await checkGuildLists(db(), now);
    expect(await guildAlerts("Les Veilleurs")).toEqual([]);
    expect((await home(s, s.owner)).guild.stale).toBeNull();

    // Ana synchronise ses persos, mais sa liste vient d'une autre guilde du jeu (royaume différent) : écartée et notée
    await syncedChar(s, s.p.Ana!, "Anaëlle", new Date(now.getTime() - HOUR));
    const r = await paste(s.p.Ana!, frl({ realm: "Autre Royaume", by: "Anaëlle Sombrevent", at: NOW(), members: [{ ...K, level: 41 }, A] }));
    expect(r.results[0]).toMatchObject({ status: "ignored" });
    await checkGuildLists(db(), now);
    const [stale] = await guildAlerts("Les Veilleurs");
    expect(stale).toMatchObject({ kind: "guild_stale", text: "La liste de guilde de « Les Veilleurs » n'est plus prise depuis 5 jours" });
    // Une seule alerte par incident
    await checkGuildLists(db(), new Date(now.getTime() + 60e3));
    expect(await guildAlerts("Les Veilleurs")).toHaveLength(1);

    // Officiers : la ligne d'« À faire », avec le relevé écarté ; un membre ne la voit pas
    const st = (await home(s, s.owner)).guild.stale;
    expect(st).toMatchObject({ since: new Date(T0 * 1000).toISOString(), by: "Morwen Cendrevoile", lastSyncName: "Anaëlle",
      ignored: { by: "Anaëlle Sombrevent", guild: "Les Lanternes · Horde · Autre Royaume" } });
    expect((await home(s, s.p.Ana!)).guild.stale).toBeNull();

    // E-mail aux admins (vérification de chaque minute) : ce qui est lié, la dernière liste, le relevé écarté
    env.mailer.outbox.length = 0;
    await checkSiteStatus(env.app.ctx, new Date(now.getTime() + 120e3));
    const mail = env.mailer.outbox.find(x => x.subject.includes("Les Veilleurs"));
    expect(mail?.subject).toContain("La liste de guilde de « Les Veilleurs » n'est plus prise depuis 5 jours");
    expect(mail?.text).toContain("Guilde du jeu liée : Les Lanternes · Horde · Forever EU.");
    expect(mail?.text).toContain("envoyé par Anaëlle Sombrevent, pour la guilde du jeu Les Lanternes · Horde · Autre Royaume : ce n'est pas celle qui est liée.");
    // Le bot la poste dans le salon des signalements
    const outbox = await db().select().from(siteAlerts).where(eq(siteAlerts.kind, "guild_stale"));
    expect(outbox[0]!.emailedAt).not.toBeNull();

    // Une liste est de nouveau prise : « de nouveau à jour », plus de ligne pour les officiers
    expect((await paste(s.owner, frl({ at: NOW(), members: [{ ...K, level: 42 }, A] }))).results[0]).toMatchObject({ status: "updated" });
    await checkGuildLists(db(), new Date(now.getTime() + 180e3));
    expect((await guildAlerts("Les Veilleurs")).map(a => [a.kind, a.text])).toEqual([
      ["guild_stale", "La liste de guilde de « Les Veilleurs » n'est plus prise depuis 5 jours"],
      ["guild_ok", "La liste de guilde de « Les Veilleurs » est de nouveau à jour"],
    ]);
    expect((await db().select({ staleAt: gameGuilds.staleAt }).from(gameGuilds).where(eq(gameGuilds.groupId, s.g.id)))[0]!.staleAt).toBeNull();
    expect((await home(s, s.owner)).guild.stale).toBeNull();
  });

  it("liste de moins de 2 jours, ou synchro d'il y a plus de 2 jours : pas d'alerte", async () => {
    const s = await scene("Les Calmes", ["Ana"]);
    await paste(s.owner, frl({ guild: "Les Calmes", at: NOW() - DAY, members: [m("Tilda Brume", 30)] }));
    await syncedChar(s, s.p.Ana!, "Tilda", new Date());
    await checkGuildLists(db(), new Date());
    expect(await guildAlerts("Les Calmes")).toEqual([]);
    // Liste de 6 jours, dernière synchro d'il y a 3 jours : guilde qui ne joue plus, rien à signaler
    await db().update(gameGuilds).set({ rosterAt: new Date(Date.now() - 6 * DAY * 1000) }).where(eq(gameGuilds.groupId, s.g.id));
    await db().update(characters).set({ addonSyncedAt: new Date(Date.now() - 3 * DAY * 1000) }).where(eq(characters.name, "Tilda"));
    await checkGuildLists(db(), new Date());
    expect(await guildAlerts("Les Calmes")).toEqual([]);
  });
});

describe("annonce « rejoint la guilde, déjà niveau 60 »", () => {
  it("vue pour la première fois déjà 60 après le premier relevé : annoncée une fois, sans rang ; pas au premier relevé ; départ de la Course inchangé", async () => {
    const s = await scene("Les Recrues");
    await db().update(groups).set({ discordGuildId: "100000000000000011", discordChannelId: "100000000000000012" }).where(eq(groups.id, s.g.id));
    const claim = async () => (await bot("POST", "/internal/discord/guild/levels/claim")).json().announces as { name: string; level: number; joined: boolean }[];
    const T = NOW() - 2 * HOUR;
    // Premier relevé : personne à 60 → la course de la guilde part ce jour-là ; Ysalis, déjà 60, pas annoncée
    const K = m("Kaeldra Brisevent", 45), Y = m("Ysalis Clairsang", 58, { cls: "PRIEST" });
    await paste(s.owner, frl({ guild: "Les Recrues", at: T, members: [K, Y] }));
    const start = (await s.race()).startsAt;
    expect(await claim()).toEqual([]);
    // Une recrue arrive déjà 60 ; Ysalis monte 60 dans la guilde
    const N = m("Nyssa Vent-d'Ouest", 60, { cls: "HUNTER" });
    await paste(s.owner, frl({ guild: "Les Recrues", at: T + HOUR, members: [K, { ...Y, level: 60 }, N] }));
    const levels = await db().select({ guid: guildLevels.guid, source: guildLevels.source }).from(guildLevels)
      .where(and(eq(guildLevels.groupId, s.g.id), eq(guildLevels.level, 60)));
    expect(levels.find(l => l.guid === N.guid)?.source).toBe("seen");
    const a = await claim();
    expect(a.map(x => [x.name, x.level, x.joined]).sort()).toEqual([[N.name, 60, true], [Y.name, 60, false]]);
    expect(await claim()).toEqual([]);
    // La recrue ne change pas le départ de la Course (seuls comptent les 60 du premier relevé)
    expect((await s.race() as GuildRaceResponse).startsAt).toBe(start);
    expect(start).toBe(new Date(T * 1000).toISOString());
  });
});
