import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { groupMembers, groups, tavernDuels, tavernSeasons, tavernToggles } from "../src/db/schema";
import { balances, newSeason, setTavern, tavernPage } from "../src/lib/tavern";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Taverne (14/12/2026) : réglage de la guilde, saisons et soldes recalculés depuis les périodes allumées, les versements
 * du mercredi 5 h (heure de Paris) et les duels comptés. Noms fictifs ; `now` est imposé aux fonctions de lib/tavern.
 */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });
const db = () => env.app.ctx.db;

const PROFS = { prof1: { name: "", skill: 0 }, prof2: { name: "", skill: 0 }, cooking: 0, fishing: 0, firstAid: 0 };
const D = (s: string) => new Date(s);
const SPEC: Record<string, string> = { Mage: "Frost", Rogue: "Combat", Priest: "Holy" };
type Client = Awaited<ReturnType<typeof signedIn>>["c"];
interface Player { c: Client; id: string; char: { id: string; name: string } }

/** Guilde : un chef (propriétaire) et `n` joueurs, chacun avec un perso principal rangé dans la guilde. */
async function guild(name: string, n = 2) {
  const gm = await signedIn(env, `${name}Chef`);
  const g = (await gm.c.post("/api/groups", { name })).json().group as { id: string };
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 30, expiresInHours: 24 })).json().invite;
  const mk = async (who: { c: Client; user: { id: string } }, cname: string, cls: string): Promise<Player> => {
    const r = await who.c.post("/api/characters", { name: cname, race: "Undead", cls, spec1: SPEC[cls]!, professions: PROFS });
    if (r.statusCode !== 200 && r.statusCode !== 201) throw new Error(r.body);
    const ch = r.json().character;
    await who.c.put(`/api/groups/${g.id}/characters/${ch.id}`, { assigned: true, main: true });
    return { c: who.c, id: who.user.id, char: ch };
  };
  const owner = await mk(gm, `Greta${name}`, "Mage");
  const players: Player[] = [];
  for (let i = 0; i < n; i++) {
    const p = await signedIn(env, `${name}Joueur${i}`);
    await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) });
    players.push(await mk(p, `Perso${i}${name}`, i % 2 ? "Rogue" : "Priest"));
  }
  return { g, owner, players };
}

let seq = 0;
/** Un duel compté dans la saison `seasonId`. */
async function duel(groupId: string, seasonId: string, w: Player, l: Player, stake: number, at: string, rolls: number[] = [500, 200, 1]) {
  await db().insert(tavernDuels).values({
    groupId, seasonId, duelId: `d${++seq}`, status: "counted", winnerUserId: w.id, loserUserId: l.id,
    winnerCharacterId: w.char.id, loserCharacterId: l.char.id, stake, start: 1000, rolls, rollCount: rolls.length, endedAt: D(at),
  });
}
const seasonId = async (groupId: string, number: number) =>
  (await db().select({ id: tavernSeasons.id }).from(tavernSeasons).where(and(eq(tavernSeasons.groupId, groupId), eq(tavernSeasons.number, number))))[0]!.id;

describe("réglage et saisons", () => {
  it("allumer crée la saison 1 ; couper puis rallumer garde la saison", async () => {
    const { g, owner } = await guild("Reglage");
    await setTavern(db(), g.id, owner.id, true, D("2027-03-22T10:00:00Z"));
    await setTavern(db(), g.id, owner.id, true, D("2027-03-22T11:00:00Z")); // même état : rien
    await setTavern(db(), g.id, owner.id, false, D("2027-03-30T10:00:00Z"));
    await setTavern(db(), g.id, owner.id, true, D("2027-04-08T10:00:00Z"));
    const seasons = await db().select().from(tavernSeasons).where(eq(tavernSeasons.groupId, g.id));
    expect(seasons.map(s => s.number)).toEqual([1]);
    expect(seasons[0]!.startedAt).toEqual(D("2027-03-22T10:00:00Z"));
    expect(await db().select().from(tavernToggles).where(eq(tavernToggles.groupId, g.id))).toHaveLength(3);
    expect((await db().select().from(groups).where(eq(groups.id, g.id)))[0]!.tavernEnabled).toBe(true);
  });

  it("nouvelle saison refusée quand la Taverne est coupée", async () => {
    const { g, owner } = await guild("Coupee");
    await expect(newSeason(db(), g.id, owner.id)).rejects.toMatchObject({ status: 409 });
    await setTavern(db(), g.id, owner.id, true, D("2027-03-22T10:00:00Z"));
    await setTavern(db(), g.id, owner.id, false, D("2027-03-23T10:00:00Z"));
    await expect(newSeason(db(), g.id, owner.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("soldes", () => {
  it("1 000 au départ, +1 000 par mercredi 5 h, rien pendant une période coupée", async () => {
    const { g, owner, players } = await guild("Soldes");
    await setTavern(db(), g.id, owner.id, true, D("2027-03-22T10:00:00Z")); // lundi
    expect((await balances(db(), g.id, D("2027-03-22T12:00:00Z"))).get(players[0]!.id)!.balance).toBe(1000);
    await setTavern(db(), g.id, owner.id, false, D("2027-03-30T10:00:00Z"));
    await setTavern(db(), g.id, owner.id, true, D("2027-04-08T10:00:00Z"));
    // versements : 24/03 oui, 31/03 et 07/04 coupés, 14/04 oui
    expect((await balances(db(), g.id, D("2027-04-15T12:00:00Z"))).get(players[0]!.id)!.balance).toBe(3000);
    // juste avant le mercredi 5 h de Paris (4 h UTC : l'heure d'été ne commence que le 28/03) : pas encore versé
    expect((await balances(db(), g.id, D("2027-03-24T03:59:00Z"))).get(players[0]!.id)!.balance).toBe(1000);
    expect((await balances(db(), g.id, D("2027-03-24T04:00:00Z"))).get(players[0]!.id)!.balance).toBe(2000);
  });

  it("membre arrivé en cours de saison : 1 000 à son arrivée, versements ensuite", async () => {
    const { g, owner, players } = await guild("Arrive");
    await setTavern(db(), g.id, owner.id, true, D("2027-03-01T10:00:00Z"));
    await db().update(groupMembers).set({ joinedAt: D("2027-03-20T10:00:00Z") }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, players[1]!.id)));
    await db().update(groupMembers).set({ joinedAt: D("2027-03-01T10:00:00Z") }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, players[0]!.id)));
    const b = await balances(db(), g.id, D("2027-04-01T12:00:00Z")); // mercredis 3, 10, 17, 24, 31 mars
    expect(b.get(players[0]!.id)!.balance).toBe(1000 + 5000);
    expect(b.get(players[1]!.id)!.balance).toBe(1000 + 2000); // 24 et 31
  });

  it("départ puis retour : les mercredis d'absence ne comptent pas, ses duels de la saison si", async () => {
    const { g, owner, players } = await guild("Retour");
    const [a, b] = players as [Player, Player];
    await setTavern(db(), g.id, owner.id, true, D("2027-03-01T10:00:00Z"));
    const s1 = await seasonId(g.id, 1);
    await db().update(groupMembers).set({ joinedAt: D("2027-03-01T10:00:00Z") }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, b.id)));
    await duel(g.id, s1, a, b, 300, "2027-03-05T20:00:00Z");
    // b quitte la guilde puis revient le 25/03 (nouvelle ligne de membre)
    await db().delete(groupMembers).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, b.id)));
    expect((await balances(db(), g.id, D("2027-03-20T12:00:00Z"))).has(b.id)).toBe(false);
    await db().insert(groupMembers).values({ groupId: g.id, userId: b.id, role: "member", joinedAt: D("2027-03-25T10:00:00Z") });
    const m = await balances(db(), g.id, D("2027-04-02T12:00:00Z")); // mercredis comptés pour b : 31/03 seulement
    expect(m.get(b.id)!.balance).toBe(1000 + 1000 - 300);
    expect(m.get(b.id)).toMatchObject({ duels: 1, wins: 0 });
    expect(m.get(a.id)).toMatchObject({ balance: 1000 + 5000 + 300, duels: 1, wins: 1, best: 300 }); // 3, 10, 17, 24, 31 mars
  });

  it("nouvelle saison : tout le monde repart à 1 000, la saison passée reste lisible avec ?season=1", async () => {
    const { g, owner, players } = await guild("Saisons");
    const [a, b] = players as [Player, Player];
    await setTavern(db(), g.id, owner.id, true, D("2027-03-01T10:00:00Z"));
    const s1 = await seasonId(g.id, 1);
    await duel(g.id, s1, a, b, 400, "2027-03-05T20:00:00Z");
    expect(await newSeason(db(), g.id, owner.id, D("2027-03-26T10:00:00Z"))).toEqual({ number: 2 });
    const now = D("2027-04-02T12:00:00Z");
    expect((await balances(db(), g.id, now)).get(a.id)!.balance).toBe(1000 + 1000); // 31/03
    expect((await balances(db(), g.id, now, 1)).get(a.id)!.balance).toBe(1000 + 4000 + 400); // 3, 10, 17, 24 mars
    const [old] = await db().select().from(tavernSeasons).where(eq(tavernSeasons.id, s1));
    expect(old!.endedAt).toEqual(D("2027-03-26T10:00:00Z"));
    const page1 = await tavernPage(db(), g.id, a.id, now, 1);
    expect(page1.season).toBe(1);
    expect(page1.seasons.map(s => s.number)).toEqual([1, 2]);
    expect(page1.ranking.map(r => r.name)).toEqual([a.char.name, b.char.name]);
    expect((await tavernPage(db(), g.id, a.id, now)).ranking).toEqual([]); // saison 2 : aucun duel
  });
});

describe("page, classement et droits", () => {
  it("classement : seulement ceux qui ont un duel compté ; 10 premiers + ma place ; statistiques", async () => {
    const { g, owner, players } = await guild("Classement", 13);
    await setTavern(db(), g.id, owner.id, true, D("2027-03-01T10:00:00Z"));
    const s1 = await seasonId(g.id, 1);
    const [champ, ...rest] = players as [Player, ...Player[]];
    const idle = rest.pop()!; // aucun duel : absent du classement
    const last = rest[rest.length - 1]!;
    // le champion gagne contre chacun, mise croissante ; `last` ne perd que le plus petit duel
    let day = 1;
    for (const [i, l] of rest.entries()) await duel(g.id, s1, champ, l, 10 * (i + 1), `2027-03-${String(++day).padStart(2, "0")}T20:00:00Z`, i === 0 ? [800, 3, 1] : [900, 1]);
    const now = D("2027-03-20T12:00:00Z");
    const page = await tavernPage(db(), g.id, last.id, now);
    expect(page.enabled).toBe(true);
    expect(page.canManage).toBe(false);
    expect(page.ranking).toHaveLength(11); // 10 premiers + ma place
    expect(page.ranking[0]).toMatchObject({ rank: 1, userId: champ.id, name: champ.char.name, wins: rest.length, best: 10 * rest.length });
    expect(page.ranking.some(r => r.userId === idle.id)).toBe(false);
    expect(page.ranking.at(-1)).toMatchObject({ userId: last.id });
    expect(page.me.rank).toBe(page.ranking.at(-1)!.rank);
    expect(page.me.rank).toBeGreaterThan(10);
    expect(page.stats).toMatchObject({
      duels: rest.length, staked: 10 * rest.length * (rest.length + 1) / 2,
      biggest: { stake: 10 * rest.length, winner: champ.char.name },
      fastest: { rolls: 2, winner: champ.char.name },
      streak: { n: rest.length, name: champ.char.name },
    });
    expect(page.recent).toHaveLength(10);
    expect(page.recent[0]).toMatchObject({ winner: champ.char.name, loser: last.char.name, stake: 10 * rest.length });
    // quelqu'un sans duel : pas de place ; un officier peut gérer
    expect((await tavernPage(db(), g.id, idle.id, now)).me.rank).toBeNull();
    expect((await tavernPage(db(), g.id, owner.id, now)).canManage).toBe(true);
  });

  it("Taverne coupée : la page répond, vide ; saison inconnue : 404", async () => {
    const { g, owner } = await guild("Vide", 1);
    const off = await tavernPage(db(), g.id, owner.id, D("2027-03-20T12:00:00Z"));
    expect(off).toMatchObject({ enabled: false, ranking: [], recent: [], canManage: true });
    await setTavern(db(), g.id, owner.id, true, D("2027-03-01T10:00:00Z"));
    await expect(tavernPage(db(), g.id, owner.id, D("2027-03-20T12:00:00Z"), 7)).rejects.toMatchObject({ status: 404 });
    const empty = await tavernPage(db(), g.id, owner.id, D("2027-03-20T12:00:00Z"));
    expect(empty.stats).toEqual({ biggest: null, fastest: null, streak: null, duels: 0, staked: 0 });
  });

  it("un membre simple ne peut ni couper ni lancer de saison (403) ; un officier le peut", async () => {
    const { g, owner, players } = await guild("Droits", 2);
    const [m, o] = players as [Player, Player];
    expect((await m.c.put(`/api/groups/${g.id}/tavern`, { enabled: true })).statusCode).toBe(403);
    expect((await m.c.post(`/api/groups/${g.id}/tavern/seasons`)).statusCode).toBe(403);
    await db().update(groupMembers).set({ role: "officer" }).where(and(eq(groupMembers.groupId, g.id), eq(groupMembers.userId, o.id)));
    const on = await o.c.put(`/api/groups/${g.id}/tavern`, { enabled: true });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, canManage: true, season: 1 });
    const seen = await m.c.get(`/api/groups/${g.id}/tavern`);
    expect(seen.json()).toMatchObject({ enabled: true, canManage: false });
    const s = await o.c.post(`/api/groups/${g.id}/tavern/seasons`);
    expect(s.statusCode).toBe(200);
    expect(s.json()).toMatchObject({ season: 2 });
    expect((await o.c.get(`/api/groups/${g.id}/tavern?season=1`)).json().season).toBe(1);
    const stranger = await signedIn(env, "DroitsEtranger");
    expect((await stranger.c.get(`/api/groups/${g.id}/tavern`)).statusCode).toBe(404);
  });
});
