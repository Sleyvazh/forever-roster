import { raidChannelName } from "@forever/game-data";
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

describe("un salon par raid", () => {
  type Work = {
    create: { raidId: string; groupId: string; guildId: string; modelChannelId: string; name: string; raidName: string; scheduledAt: string | null; lang: string }[];
    rename: { id: number; channelId: string; name: string; notice: { channelId: string; messageId: string } | null }[];
    remove: { id: number; channelId: string; notice: { channelId: string; messageId: string } | null }[];
  };
  const work = async () => (await bot("GET", "/internal/discord/raid-channels")).json() as Work;
  const db = () => env.app.ctx.db;

  /** Guilde liée à #raids, officier et membre Discord liés, un raid ponctuel dans deux jours. */
  async function salons(name: string) {
    const s = await scene(name);
    const when = inHours(48);
    const raid = (await s.gm.c.post(`/api/groups/${s.g.id}/raids`, { name: "Hyjal", scheduledAt: when.toISOString() })).json().raid as { id: string };
    await db().delete(raids).where(eq(raids.templateId, s.t.id));
    const settings = async (c = s.gm.c) => (await c.get(`/api/groups/${s.g.id}/raid-channels`)).json().settings as { each: boolean; error: string | null; retryAt: string | null; open: string[] };
    const setEach = (each: boolean, c = s.gm.c) => c.put(`/api/groups/${s.g.id}/raid-channels`, { each });
    const created = (raidId: string, channelId: string, extra: object = {}) => bot("POST", "/internal/discord/raid-channels", {
      raidId, guildId: s.ids.guild, channelId, name: raidChannelName("Hyjal", when), noticeChannelId: s.ids.group, noticeMessageId: nextId(), ...extra,
    });
    return { ...s, raid, when, settings, setEach, created, expected: raidChannelName("Hyjal", when, "Europe/Paris", "fr") };
  }

  it("coupé par défaut : rien à créer, l'annonce va dans #raids", async () => {
    const s = await salons("Coupés");
    expect((await s.settings()).each).toBe(false);
    expect((await work()).create.filter(c => c.raidId === s.raid.id)).toEqual([]);
    expect(await inOutbox(s.raid.id)).toMatchObject({ channelId: s.ids.group });
  });

  it("activé : le raid attend son salon, le bot le crée, l'annonce y va, le site n'en montre que le nom", async () => {
    const s = await salons("Activés");
    expect((await s.setEach(true)).statusCode).toBe(200);
    expect(await inOutbox(s.raid.id)).toBeUndefined();
    expect((await work()).create.find(c => c.raidId === s.raid.id)).toEqual({
      raidId: s.raid.id, groupId: s.g.id, guildId: s.ids.guild, modelChannelId: s.ids.group, name: s.expected, raidName: "Hyjal", scheduledAt: s.when.toISOString(), lang: "fr",
    });
    const ch = nextId();
    expect((await s.created(s.raid.id, ch)).json()).toEqual({ kept: true });
    expect(await inOutbox(s.raid.id)).toMatchObject({ channelId: ch, messageId: null });
    const res = await s.gm.c.get(`/api/groups/${s.g.id}/raid-channels`);
    expect(res.json().settings).toMatchObject({ each: true, error: null, open: [s.expected] });
    expect(res.body).not.toContain(ch);
    expect((await work()).create.filter(c => c.raidId === s.raid.id)).toEqual([]);
  });

  it("annonce déjà dans #raids : effacée à la création du salon, republiée une seule fois", async () => {
    const s = await salons("Déjà");
    await drain();
    await publish(s.raid.id, "720000000000009501");
    await s.setEach(true);
    const ch = nextId();
    await s.created(s.raid.id, ch);
    expect(await drain()).toEqual([`${s.ids.group}/720000000000009501`]);
    expect((await outbox()).raids.filter(r => r.raid.id === s.raid.id)).toHaveLength(1);
    expect(await inOutbox(s.raid.id)).toMatchObject({ channelId: ch });
  });

  it("nom ou date changés : le salon est à renommer, puis plus", async () => {
    const s = await salons("Renommés");
    await s.setEach(true);
    const ch = nextId(), notice = nextId();
    await s.created(s.raid.id, ch, { noticeMessageId: notice });
    await db().update(raids).set({ name: "Hyjal Summit" }).where(eq(raids.id, s.raid.id));
    const r = (await work()).rename.find(x => x.channelId === ch)!;
    expect(r).toMatchObject({ name: raidChannelName("Hyjal Summit", s.when), notice: { channelId: s.ids.group, messageId: notice } });
    expect((await bot("POST", `/internal/discord/raid-channels/${r.id}/renamed`, { name: raidChannelName("Hyjal Summit", s.when) })).statusCode).toBe(200);
    expect((await work()).rename.find(x => x.channelId === ch)).toBeUndefined();
  });

  it("supprimé 24 h après l'heure du raid ou avec le raid ; un raid sans date garde son salon", async () => {
    const s = await salons("Effacés");
    await s.setEach(true);
    const old = (await s.gm.c.post(`/api/groups/${s.g.id}/raids`, { name: "Onyxia", scheduledAt: inHours(30).toISOString() })).json().raid as { id: string };
    const loose = (await s.gm.c.post(`/api/groups/${s.g.id}/raids`, { name: "Sans date" })).json().raid as { id: string };
    const [a, b, c] = [nextId(), nextId(), nextId()];
    await s.created(s.raid.id, a);
    await s.created(old.id, b, { name: "onyxia" });
    await s.created(loose.id, c, { name: "sans-date" });
    await db().update(raids).set({ scheduledAt: inHours(-25) }).where(eq(raids.id, old.id));
    await s.gm.c.del(`/api/groups/${s.g.id}/raids/${s.raid.id}`);
    const gone = (await work()).remove;
    expect(gone.map(x => x.channelId).sort()).toEqual([a, b].sort());
    expect(gone.find(x => x.channelId === a)?.notice?.channelId).toBe(s.ids.group);
    for (const x of gone) expect((await bot("DELETE", `/internal/discord/raid-channels/${x.id}`)).statusCode).toBe(200);
    expect((await work()).remove).toEqual([]);
    expect((await s.settings()).open).toEqual(["sans-date"]);
  });

  it("refus de Discord : erreur affichée, annonce dans #raids, nouvel essai après une heure, effacée par un salon créé", async () => {
    const s = await salons("Refusés");
    await s.setEach(true);
    expect((await bot("POST", `/internal/discord/groups/${s.g.id}/raid-channel-error`, { error: "permission" })).statusCode).toBe(200);
    expect((await bot("POST", `/internal/discord/groups/${s.g.id}/raid-channel-error`, { error: "pas-une-erreur" })).statusCode).toBe(400);
    const st = await s.settings();
    expect(st.error).toBe("permission");
    expect(Date.parse(st.retryAt!)).toBeGreaterThan(Date.now() + 59 * 60e3);
    expect((await work()).create.filter(c => c.groupId === s.g.id)).toEqual([]);
    expect(await inOutbox(s.raid.id)).toMatchObject({ channelId: s.ids.group });
    const { groups } = await import("../src/db/schema");
    await db().update(groups).set({ raidChannelRetryAt: inHours(-1) }).where(eq(groups.id, s.g.id));
    expect((await work()).create.map(c => c.raidId)).toContain(s.raid.id);
    await s.created(s.raid.id, nextId());
    expect((await s.settings()).error).toBeNull();
  });

  it("couper le réglage : salons à supprimer tout de suite, annonces de retour dans #raids", async () => {
    const s = await salons("Recoupés");
    await s.setEach(true);
    const ch = nextId();
    await s.created(s.raid.id, ch);
    await bot("POST", `/internal/discord/raids/${s.raid.id}/published`, { channelId: ch, messageId: "720000000000009601", changedAt: (await inOutbox(s.raid.id))!.raid.changedAt });
    await s.setEach(false);
    expect((await work()).remove.map(x => x.channelId)).toContain(ch);
    expect(await inOutbox(s.raid.id)).toMatchObject({ channelId: s.ids.group, messageId: null });
    // Le message part avec le salon : rien à effacer à part
    expect(await drain()).not.toContain(`${ch}/720000000000009601`);
  });

  it("raid supprimé pendant la création : salon gardé sans raid, à supprimer", async () => {
    const s = await salons("Orphelins");
    await s.setEach(true);
    await s.gm.c.del(`/api/groups/${s.g.id}/raids/${s.raid.id}`);
    const ch = nextId();
    expect((await s.created(s.raid.id, ch)).json()).toEqual({ kept: false });
    expect((await work()).remove.map(x => x.channelId)).toContain(ch);
  });

  it("commande tapée dans le salon d'un raid : guilde trouvée, sondage posé dans #raids", async () => {
    const s = await salons("Commandes");
    await s.setEach(true);
    const ch = nextId();
    await s.created(s.raid.id, ch);
    const made = await bot("POST", "/internal/discord/raids", { guildId: s.ids.guild, channelId: ch, discordUserId: s.ids.gm, name: "Onyxia", scheduledAt: inHours(72).toISOString() });
    expect(made.statusCode).toBe(200);
    expect(made.json().group).toMatchObject({ id: s.g.id });
    const poll = await bot("POST", "/internal/discord/polls", { guildId: s.ids.guild, channelId: ch, discordUserId: s.ids.gm, kind: "choice", question: "Quel soir ?", options: [{ label: "Jeudi" }, { label: "Samedi" }] });
    expect(poll.statusCode).toBe(200);
    expect(poll.json().view.channelId).toBe(s.ids.group);
  });

  it("délier ou changer #raids : salons des raids à supprimer, rien à créer sans #raids", async () => {
    const s = await salons("Déliés");
    await s.setEach(true);
    const ch = nextId();
    await s.created(s.raid.id, ch);
    await s.gm.c.del(`/api/groups/${s.g.id}/discord`);
    expect((await work()).remove.map(x => x.channelId)).toContain(ch);
    expect((await work()).create.filter(c => c.groupId === s.g.id)).toEqual([]);
    // Relier un salon des raids : le raid attend à nouveau son salon, à côté du nouveau
    const moved = nextId();
    const { code } = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/code`)).json();
    await bot("POST", "/internal/discord/bind", { code, guildId: s.ids.guild, channelId: moved, discordUserId: s.ids.gm });
    expect((await work()).create.find(c => c.raidId === s.raid.id)).toMatchObject({ modelChannelId: moved });
    const ch2 = nextId();
    await s.created(s.raid.id, ch2);
    // Changer de salon des raids : le salon du raid est à supprimer aussi
    const again = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/code`)).json().code;
    await bot("POST", "/internal/discord/bind", { code: again, guildId: s.ids.guild, channelId: nextId(), discordUserId: s.ids.gm });
    expect((await work()).remove.map(x => x.channelId)).toContain(ch2);
  });

  it("relier de nouveau le même #raids : les salons des raids restent", async () => {
    const s = await salons("Reliés");
    await s.setEach(true);
    const ch = nextId();
    await s.created(s.raid.id, ch);
    const { code } = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/code`)).json();
    expect((await bot("POST", "/internal/discord/bind", { code, guildId: s.ids.guild, channelId: s.ids.group, discordUserId: s.ids.gm })).statusCode).toBe(200);
    expect((await work()).remove.map(x => x.channelId)).not.toContain(ch);
    expect((await work()).create.filter(c => c.raidId === s.raid.id)).toEqual([]);
    expect(await inOutbox(s.raid.id)).toMatchObject({ channelId: ch });
  });

  it("le salon d'un raid ne peut servir ni de #raids, ni aux commandes, aux sorties ou aux sondages", async () => {
    const s = await salons("Refusés");
    await s.setEach(true);
    const ch = nextId();
    await s.created(s.raid.id, ch);
    for (const kind of ["code", "orders-code", "outings-code", "polls-code"]) {
      const { code } = (await s.gm.c.post(`/api/groups/${s.g.id}/discord/${kind}`)).json();
      const res = await bot("POST", "/internal/discord/bind", { code, guildId: s.ids.guild, channelId: ch, discordUserId: s.ids.gm });
      expect(res.statusCode, kind).toBe(400);
      expect(res.json().error, kind).toMatch(/salon d'un raid/);
    }
    expect((await work()).remove.map(x => x.channelId)).not.toContain(ch);
  });

  it("seul un officier change le réglage ; noté au journal de la guilde", async () => {
    const s = await salons("Journal");
    expect((await s.setEach(true, s.p1.c)).statusCode).toBe(403);
    expect((await s.settings(s.p1.c)).each).toBe(false);
    await s.setEach(true);
    const journal = await s.gm.c.get(`/api/groups/${s.g.id}/audit`);
    expect(journal.json().events.map((e: { type: string }) => e.type)).toContain("group_raid_channels");
  });
});
