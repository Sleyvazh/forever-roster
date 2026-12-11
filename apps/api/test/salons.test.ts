import { asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { raids, users } from "../src/db/schema";
import { buildInternalApp } from "../src/internal";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/** Salons Discord des raids : salon du groupe, noms des salons liés ; le salon à part des raids récurrents est retiré (11/12/2026). */

let env: TestEnv;
let internal: FastifyInstance;
const SECRET = "secret-interne-de-test-assez-long-0123456789";
beforeAll(async () => { env = await setup(); internal = await buildInternalApp(env.app.ctx); await internal.ready(); });
afterAll(async () => { await internal.close(); await env.close(); });

const bot = (method: string, url: string, payload?: object) =>
  internal.inject({ method: method as "GET", url, headers: { authorization: `Bearer ${SECRET}` }, ...(payload ? { payload } : {}) });
const inHours = (h: number) => new Date(Date.now() + h * 3600e3);
let snow = 720000000000000000n;
const nextId = () => String(++snow);
type View = { raid: { id: string; changedAt: string }; channelId: string; messageId: string | null };
type Tpl = { id: string; name: string } & Record<string, unknown>;

/** Groupe avec un officier et un membre (Discord liés), son salon des raids, et un raid récurrent (2 raids créés, ses 2 prochains). */
async function scene(name: string, opts: { groupChannel?: boolean } = {}) {
  const slug = name.normalize("NFD").replace(/[^A-Za-z]/g, "");
  const gm = await signedIn(env, `${slug}Chef`), p1 = await signedIn(env, `${slug}Ana`);
  const g = (await gm.c.post("/api/groups", { name })).json().group;
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 5, expiresInHours: 24 })).json().invite;
  await p1.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
  const ids = { guild: nextId(), group: nextId(), gm: nextId(), p1: nextId() };
  await env.app.ctx.db.update(users).set({ discordId: ids.gm }).where(eq(users.id, gm.user.id));
  await env.app.ctx.db.update(users).set({ discordId: ids.p1 }).where(eq(users.id, p1.user.id));
  if (opts.groupChannel !== false) {
    const { code } = (await gm.c.post(`/api/groups/${g.id}/discord/code`)).json();
    expect((await bot("POST", "/internal/discord/bind", { code, guildId: ids.guild, channelId: ids.group, discordUserId: ids.gm })).json().kind).toBe("raids");
  }
  const t = (await gm.c.post(`/api/groups/${g.id}/raid-templates`, { name: "Molten Core", weekday: 4, time: "21:00", leadDays: 21 })).json().template as Tpl;
  const tplRaids = async () => env.app.ctx.db.select({ id: raids.id, scheduledAt: raids.scheduledAt, channelId: raids.discordChannelId, messageId: raids.discordMessageId })
    .from(raids).where(eq(raids.templateId, t.id)).orderBy(asc(raids.scheduledAt));
  // Exactement 2 raids quelle que soit l'heure : 21 jours, puis seulement les 2 premiers
  // (avec 14 jours, le jeudi peu après 21 h, un changement d'heure dans les 2 semaines n'en laissait qu'un)
  const extra = (await tplRaids()).slice(2);
  if (extra.length) await env.app.ctx.db.delete(raids).where(inArray(raids.id, extra.map(r => r.id)));
  const templates = async () => (await gm.c.get(`/api/groups/${g.id}/raid-templates`)).json().templates as Tpl[];
  return { gm, p1, g, t, ids, tplRaids, templates };
}

const outbox = async () => (await bot("GET", "/internal/discord/outbox")).json() as { raids: View[]; deletions: { id: number; channelId: string; messageId: string }[] };
/** Vide la file des suppressions (comme le bot) et renvoie « salon/message » de chacune. */
const drain = async () => {
  const { deletions } = await outbox();
  for (const d of deletions) await bot("DELETE", `/internal/discord/deletions/${d.id}`);
  return deletions.map(d => `${d.channelId}/${d.messageId}`);
};
const inOutbox = async (raidId: string) => (await outbox()).raids.find(r => r.raid.id === raidId);
/** Le bot publie l'annonce du raid (dans le salon que lui donne l'outbox). */
const publish = async (raidId: string, messageId: string) => {
  const item = await inOutbox(raidId);
  expect(item).toBeDefined();
  await bot("POST", `/internal/discord/raids/${raidId}/published`, { channelId: item!.channelId, messageId, changedAt: item!.raid.changedAt });
  return item!;
};

describe("salon à part des raids récurrents : retiré", () => {
  it("plus de champ discord, plus de code, plus de renommage ; ses raids vont dans le salon du groupe", async () => {
    const s = await scene("Veilleurs");
    const [first] = await s.templates();
    expect(first).not.toHaveProperty("discord");
    expect((await s.gm.c.post(`/api/groups/${s.g.id}/raid-templates/${s.t.id}/discord/code`)).statusCode).toBe(404);
    expect((await bot("GET", "/internal/discord/channel-names")).statusCode).toBe(404);
    const [r1] = await s.tplRaids();
    expect(await inOutbox(r1!.id)).toMatchObject({ channelId: s.ids.group });
    const kinds = ((await bot("GET", "/internal/discord/linked-channels")).json() as { kind: string }[]).map(c => c.kind);
    expect(kinds.every(k => ["group", "orders", "outings", "polls"].includes(k))).toBe(true);
  });
});

describe("nom des salons liés (Administration → Discord)", () => {
  type Linked = { kind: "group" | "orders"; id: string; guildId: string | null; channelId: string; name: string | null };
  const linkedOf = async (...ids: string[]) => ((await bot("GET", "/internal/discord/linked-channels")).json() as Linked[]).filter(c => ids.includes(c.id));
  const report = async (b: { kind: string; id: string; channelId: string; name: string }) => bot("POST", "/internal/discord/channel-name", b);

  it("la liaison garde le nom, le bot le met à jour, délier l'efface ; le site n'expose que le nom", async () => {
    const s = await scene("Enseignes");
    const group = async () => (await s.gm.c.get(`/api/groups/${s.g.id}`)).json().group as Record<string, unknown>;
    // Salon du groupe lié sans nom (bot d'avant) : lié, nom inconnu
    expect(await group()).toMatchObject({ discordLinked: true, discordChannelName: null, ordersLinked: false, ordersChannelName: null });

    // Liaison avec le nom du salon : groupe, commandes
    const raidsCh = nextId(), ordersCh = nextId();
    const { code } = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/code`)).json();
    await bot("POST", "/internal/discord/bind", { code, guildId: s.ids.guild, channelId: raidsCh, discordUserId: s.ids.gm, channelName: "raids" });
    const ocode = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/orders-code`)).json().code;
    await bot("POST", "/internal/discord/bind", { code: ocode, guildId: s.ids.guild, channelId: ordersCh, discordUserId: s.ids.gm, channelName: "commandes" });
    const res = await s.gm.c.get(`/api/groups/${s.g.id}`);
    expect(res.json().group).toMatchObject({ discordLinked: true, discordChannelName: "raids", ordersLinked: true, ordersChannelName: "commandes" });
    // Un membre voit aussi les noms, jamais les identifiants
    expect((await s.p1.c.get(`/api/groups/${s.g.id}`)).json().group.discordChannelName).toBe("raids");
    for (const id of [raidsCh, ordersCh, s.ids.guild]) expect(res.body).not.toContain(id);

    // Liste du bot : les deux sortes de salons, avec le nom connu
    expect(await linkedOf(s.g.id)).toEqual(expect.arrayContaining([
      { kind: "group", id: s.g.id, guildId: s.ids.guild, channelId: raidsCh, name: "raids" },
      { kind: "orders", id: s.g.id, guildId: s.ids.guild, channelId: ordersCh, name: "commandes" },
    ]));
    expect(await linkedOf(s.g.id)).toHaveLength(2);

    // Rapport du bot : écrit seulement si le nom diffère
    expect((await report({ kind: "group", id: s.g.id, channelId: raidsCh, name: "raids-du-jeudi" })).json()).toEqual({ ok: true, changed: true });
    expect((await report({ kind: "group", id: s.g.id, channelId: raidsCh, name: "raids-du-jeudi" })).json()).toEqual({ ok: true, changed: false });
    expect((await report({ kind: "orders", id: s.g.id, channelId: ordersCh, name: "artisanat" })).json().changed).toBe(true);
    expect((await report({ kind: "template", id: s.t.id, channelId: raidsCh, name: "jeudi-15-10" })).statusCode).toBe(400);
    expect(await group()).toMatchObject({ discordChannelName: "raids-du-jeudi", ordersChannelName: "artisanat" });
    // … et seulement si le salon est toujours lié : rapport sur un autre salon, ou mauvaise sorte, ignoré
    expect((await report({ kind: "group", id: s.g.id, channelId: nextId(), name: "ancien" })).json().changed).toBe(false);
    expect((await report({ kind: "orders", id: s.g.id, channelId: raidsCh, name: "ancien" })).json().changed).toBe(false);
    expect(await group()).toMatchObject({ discordChannelName: "raids-du-jeudi", ordersChannelName: "artisanat" });
    expect((await report({ kind: "salon", id: s.g.id, channelId: raidsCh, name: "x" })).statusCode).toBe(400);
    expect((await report({ kind: "group", id: s.g.id, channelId: raidsCh, name: " " })).statusCode).toBe(400);

    // Délier : nom effacé, plus dans la liste du bot, rapport tardif ignoré
    await s.gm.c.del(`/api/groups/${s.g.id}/discord`);
    await s.gm.c.del(`/api/groups/${s.g.id}/discord/orders`);
    expect(await group()).toMatchObject({ discordLinked: false, discordChannelName: null, ordersLinked: false, ordersChannelName: null });
    expect((await report({ kind: "group", id: s.g.id, channelId: raidsCh, name: "raids" })).json().changed).toBe(false);
    expect(await linkedOf(s.g.id)).toEqual([]);
    // Relier sans nom (bot d'avant) : nom inconnu jusqu'au prochain rapport du bot
    const again = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/code`)).json().code;
    await bot("POST", "/internal/discord/bind", { code: again, guildId: s.ids.guild, channelId: raidsCh, discordUserId: s.ids.gm });
    expect(await group()).toMatchObject({ discordLinked: true, discordChannelName: null });
    expect((await report({ kind: "group", id: s.g.id, channelId: raidsCh, name: "raids" })).json().changed).toBe(true);
    expect(await group()).toMatchObject({ discordChannelName: "raids" });
  });
});
