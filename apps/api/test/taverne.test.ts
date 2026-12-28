import { readFileSync } from "node:fs";
import { createVerify } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalGroupBlock, groupBlockSignature, MAX_SHARED_BYTES, sealText, duelLine, type DuelReport } from "@forever/game-data";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { groupMembers, groups, tavernDuels, tavernSeasons, tavernToggles, users } from "../src/db/schema";
import { syncSigner } from "../src/lib/sync-signing";
import { applyDuels, balances, newSeason, setTavern, tavernExport, tavernPage } from "../src/lib/tavern";
import { groupExport } from "../src/routes/addon";
import { setup, signedIn, tokenFrom, type TestEnv } from "./helpers";

/**
 * Taverne (14/12/2026) : réglage de la guilde, saisons et soldes recalculés depuis les périodes allumées, les versements
 * du mercredi 5 h (heure de Paris) et les duels comptés. Noms fictifs ; `now` est imposé aux fonctions de lib/tavern.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (name: string) => readFileSync(path.join(ROOT, "addon/tests/fixtures", name), "utf8");
const PUBLIC_PEM = fixture("site-test-key.pub.pem");
const KEY = Buffer.from(fixture("site-test-key.pem")).toString("base64");
/** Signature du bloc vérifiée par Node avec la clé publique de test (keyId a3de5db8). */
function verified(block: string) {
  const sig = groupBlockSignature(block);
  if (!sig || sig.keyId !== "a3de5db8") return false;
  return createVerify("sha256").update(Buffer.from(canonicalGroupBlock(block, "FRG"), "utf8")).verify(PUBLIC_PEM, sig.signature, "base64");
}

let env: TestEnv;
beforeAll(async () => { env = await setup({ SYNC_SIGNING_KEY: KEY }); });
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
  const inv = (await gm.c.post(`/api/groups/${g.id}/invites`, { maxUses: 100, expiresInHours: 24 })).json().invite;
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
    expect((await p.c.post("/api/groups/invites/accept", { token: tokenFrom(inv.url) })).statusCode).toBe(200);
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

describe("détail de la guilde", () => {
  it("tavernEnabled suit le réglage (onglet Taverne du site)", async () => {
    const { g, owner, players } = await guild("Detail", 1);
    const detail = async (p: { c: Client }) => (await p.c.get(`/api/groups/${g.id}`)).json().group.tavernEnabled;
    expect(await detail(players[0]!)).toBe(false);
    await setTavern(db(), g.id, owner.id, true, new Date());
    expect(await detail(players[0]!)).toBe(true);
    await setTavern(db(), g.id, owner.id, false, new Date(Date.now() + 1000));
    expect(await detail(owner)).toBe(false);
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

// ---------------------------------------------------------------------------------------------------------------
// Duels confirmés (applyDuels) et lignes TB / TC du bloc FRG (tavernExport)
// ---------------------------------------------------------------------------------------------------------------
const NOW = D("2027-03-24T12:00:00Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
let dseq = 0;
/** Un duel déclaré par le perdant `l` contre le gagnant `w` (jets : 6 jets, le dernier est celui du perdant). */
const report = (groupId: string, l: Player, w: Player, o: Partial<DuelReport> = {}): DuelReport => ({
  groupId, duelId: `Duel${++dseq}x`, loser: l.char.name, loserGuid: null, winner: w.char.name, winnerGuid: null, challenger: "w",
  stake: 200, start: 1000, rolls: [523, 87, 12, 9, 4, 1], rollCount: 6, endedAt: NOW_S - 60, ...o,
});
const rows = (groupId: string) => db().select().from(tavernDuels).where(eq(tavernDuels.groupId, groupId));
const bal = async (groupId: string, p: Player) => (await balances(db(), groupId, NOW)).get(p.id)!.balance;
/** Guilde avec Taverne allumée depuis le lundi 22/03 (versement du mercredi 24/03 déjà tombé : 2 000 chacun). */
async function tavernGuild(name: string, n = 2) {
  const s = await guild(name, n);
  await setTavern(db(), s.g.id, s.owner.id, true, D("2027-03-22T10:00:00Z"));
  return s;
}

describe("duels confirmés", () => {
  it("une confirmation reçue deux fois (soi puis relais) compte une fois : gagnant +200, perdant −200", async () => {
    const { g, owner, players } = await tavernGuild("Deux");
    const [l, w] = players as [Player, Player];
    const d = report(g.id, l, w);
    const a = await applyDuels(db(), { id: l.id }, [d], NOW);
    expect(a).toEqual({ counted: [d.duelId], refused: [], ignored: [] });
    const b = await applyDuels(db(), { id: owner.id }, [d], NOW);
    expect(b).toEqual({ counted: [], refused: [], ignored: [] });
    const r = await rows(g.id);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "counted", loserUserId: l.id, winnerUserId: w.id, loserCharacterId: l.char.id, winnerCharacterId: w.char.id, relayedBy: null, stake: 200, rollCount: 6 });
    expect(r[0]!.createdAt).toEqual(NOW);
    expect(await bal(g.id, w)).toBe(2200);
    expect(await bal(g.id, l)).toBe(1800);
  });

  it("un gagnant qui envoie sa propre victoire est ignoré : rien en base", async () => {
    const { g, players } = await tavernGuild("Gagnant");
    const [l, w] = players as [Player, Player];
    const d = report(g.id, l, w);
    expect(await applyDuels(db(), { id: w.id }, [d], NOW)).toEqual({ counted: [], refused: [], ignored: [d.duelId] });
    expect(await rows(g.id)).toHaveLength(0);
  });

  it("un officier qui est le gagnant ne peut pas relayer sa victoire : ignoré sans ligne ; la confirmation du perdant compte ensuite", async () => {
    const { g, owner, players } = await tavernGuild("OfficierGagnant");
    const [l] = players as [Player];
    const d = report(g.id, l, owner);
    expect(await applyDuels(db(), { id: owner.id }, [d], NOW)).toEqual({ counted: [], refused: [], ignored: [d.duelId] });
    expect(await rows(g.id)).toHaveLength(0);
    expect(await applyDuels(db(), { id: l.id }, [d], NOW)).toEqual({ counted: [d.duelId], refused: [], ignored: [] });
    expect((await rows(g.id))[0]).toMatchObject({ status: "counted", relayedBy: null, winnerUserId: owner.id });
  });

  it("homonyme non rangé chez l'envoyeur : un officier relaie (compté), un membre simple est ignoré, aucun refus écrit", async () => {
    const { g, owner, players } = await tavernGuild("Homonyme", 3);
    const [l, w, m] = players as [Player, Player, Player];
    for (const who of [owner, m]) await who.c.post("/api/characters", { name: l.char.name, race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS });
    const d1 = report(g.id, l, w);
    expect(await applyDuels(db(), { id: m.id }, [d1], NOW)).toEqual({ counted: [], refused: [], ignored: [d1.duelId] });
    expect(await rows(g.id)).toHaveLength(0);
    expect(await applyDuels(db(), { id: owner.id }, [d1], NOW)).toEqual({ counted: [d1.duelId], refused: [], ignored: [] });
    expect((await rows(g.id))[0]).toMatchObject({ status: "counted", relayedBy: owner.id, loserUserId: l.id });
    // le vrai perdant renvoie le même duel : rien de plus
    expect(await applyDuels(db(), { id: l.id }, [d1], NOW)).toEqual({ counted: [], refused: [], ignored: [] });
  });

  it("champs hors limites : ignorés sans rien écrire, les duels suivants sont traités", async () => {
    const { g, players } = await tavernGuild("Limites");
    const [l, w] = players as [Player, Player];
    const bad = [
      report(g.id, l, w, { stake: 5_000_000_000 }), report(g.id, l, w, { rolls: null, rollCount: 3_000_000_000 }),
      report(g.id, l, w, { rolls: [2_176_782_335, 1], rollCount: 2 }), report(g.id, l, w, { duelId: "a,b" }), report(g.id, l, w, { duelId: "x".repeat(41) }),
    ];
    const ok = report(g.id, l, w);
    const r = await applyDuels(db(), { id: l.id }, [...bad, ok], NOW);
    expect(r.ignored).toEqual(bad.map(x => x.duelId));
    expect(r.counted).toEqual([ok.duelId]);
    expect(await rows(g.id)).toHaveLength(1);
  });

  it("groupe inconnu ou non-membre : ignoré, rien en base", async () => {
    const { g, players } = await tavernGuild("Inconnu");
    const [l, w] = players as [Player, Player];
    const stranger = await signedIn(env, "InconnuEtranger");
    const ghost = report("00000000-0000-4000-8000-000000000000", l, w), junk = report("pas-un-uuid", l, w);
    expect((await applyDuels(db(), { id: l.id }, [ghost, junk], NOW)).ignored).toEqual([ghost.duelId, junk.duelId]);
    const d = report(g.id, l, w);
    expect((await applyDuels(db(), { id: stranger.user.id }, [d], NOW)).ignored).toEqual([d.duelId]);
    expect(await rows(g.id)).toHaveLength(0);
  });

  it("relais : un membre simple est ignoré ; un officier compte, même si le perdant a coupé le relais", async () => {
    const { g, owner, players } = await tavernGuild("Relais", 3);
    const [l, w, other] = players as [Player, Player, Player];
    await db().update(users).set({ gameRelay: false }).where(eq(users.id, l.id));
    const d = report(g.id, l, w);
    expect(await applyDuels(db(), { id: other.id }, [d], NOW)).toEqual({ counted: [], refused: [], ignored: [d.duelId] });
    expect(await rows(g.id)).toHaveLength(0);
    expect(await applyDuels(db(), { id: owner.id }, [d], NOW)).toEqual({ counted: [d.duelId], refused: [], ignored: [] });
    expect((await rows(g.id))[0]).toMatchObject({ status: "counted", relayedBy: owner.id });
  });

  it("soi : un perso du perdant non rangé dans la guilde ne vaut pas (refus, mais le perso rangé d'un autre n'est pas pris pour lui)", async () => {
    const { g, players } = await tavernGuild("Soi");
    const [l, w] = players as [Player, Player];
    // l envoie un duel perdu par un perso à lui, absent de la guilde : refusé « perso introuvable », écrit
    const mine = (await l.c.post("/api/characters", { name: "Horsguilde", race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS })).json().character;
    expect(mine.id).toBeTruthy();
    const d = report(g.id, l, w, { loser: "Horsguilde" });
    expect(await applyDuels(db(), { id: l.id }, [d], NOW)).toEqual({ counted: [], refused: [{ duelId: d.duelId, name: "Horsguilde", why: "perso introuvable" }], ignored: [] });
    expect((await rows(g.id))[0]).toMatchObject({ status: "refused", reason: "perso introuvable", loserUserId: null, winnerUserId: w.id });
  });

  it("prénom porté par deux joueurs : refusé « prénom en double »", async () => {
    const { g, players } = await tavernGuild("Double", 3);
    const [l, w, twin] = players as [Player, Player, Player];
    const c = (await twin.c.post("/api/characters", { name: l.char.name, race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS })).json().character;
    await twin.c.put(`/api/groups/${g.id}/characters/${c.id}`, { assigned: true });
    const d = report(g.id, l, w);
    const r = await applyDuels(db(), { id: l.id }, [d], NOW);
    expect(r.refused).toEqual([{ duelId: d.duelId, name: l.char.name, why: "prénom en double" }]);
    expect((await rows(g.id))[0]).toMatchObject({ status: "refused", reason: "prénom en double" });
    expect(await bal(g.id, w)).toBe(2000);
  });

  it("Taverne coupée quand le duel a fini : « taverne coupée » ; jouée allumée puis envoyée coupée : comptée ; saison close ou futur : « hors saison »", async () => {
    const { g, owner, players } = await tavernGuild("Saison");
    const [l, w] = players as [Player, Player];
    const old = report(g.id, l, w, { endedAt: Math.floor(D("2027-03-22T20:00:00Z").getTime() / 1000) });
    const future = report(g.id, l, w, { endedAt: NOW_S + 600 });
    const soon = report(g.id, l, w, { endedAt: NOW_S + 240 });
    await newSeason(db(), g.id, owner.id, D("2027-03-23T10:00:00Z"));
    const r = await applyDuels(db(), { id: l.id }, [old, future, soon], NOW);
    expect(r.refused.map(x => [x.duelId, x.why])).toEqual([[old.duelId, "hors saison"], [future.duelId, "hors saison"]]);
    expect(r.counted).toEqual([soon.duelId]);
    // Coupée à 13 h : le duel fini à 11 h 59 (Taverne allumée) compte encore, celui fini à 13 h 02 non
    await setTavern(db(), g.id, owner.id, false, D("2027-03-24T13:00:00Z"));
    const played = report(g.id, l, w), off = report(g.id, l, w, { endedAt: Math.floor(D("2027-03-24T13:02:00Z").getTime() / 1000) });
    const r2 = await applyDuels(db(), { id: l.id }, [played, off], D("2027-03-24T13:05:00Z"));
    expect(r2.counted).toEqual([played.duelId]);
    expect(r2.refused).toEqual([{ duelId: off.duelId, name: l.char.name, why: "taverne coupée" }]);
    expect((await balances(db(), g.id, D("2027-03-24T13:05:00Z"))).get(l.id)!.balance).toBe(2000 - 200 - 200);
  });

  it("duel fini avant le premier allumage : « taverne coupée »", async () => {
    const { g, players } = await tavernGuild("Avant");
    const [l, w] = players as [Player, Player];
    const early = report(g.id, l, w, { endedAt: Math.floor(D("2027-03-22T09:59:00Z").getTime() / 1000) });
    expect((await applyDuels(db(), { id: l.id }, [early], NOW)).refused).toEqual([{ duelId: early.duelId, name: l.char.name, why: "taverne coupée" }]);
  });

  it("un refus écrit sous l'identifiant du duel d'un autre ne bloque pas sa confirmation : comptée ensuite, une fois", async () => {
    const { g, owner, players } = await tavernGuild("Bloque", 3);
    const [l, w, m] = players as [Player, Player, Player];
    const d = report(g.id, l, w);
    // m reprend l'identifiant du duel de l contre w, lui-même perdant et gagnant : refus « même joueur » écrit sous cet identifiant
    const fake = report(g.id, m, m, { duelId: d.duelId, stake: 5000 });
    expect(await applyDuels(db(), { id: m.id }, [fake], NOW)).toEqual({ counted: [], refused: [{ duelId: d.duelId, name: m.char.name, why: "même joueur" }], ignored: [] });
    expect((await rows(g.id))[0]).toMatchObject({ status: "refused", reason: "même joueur" });
    // le vrai perdant confirme : la ligne refusée devient la sienne, comptée (heure d'enregistrement : cet envoi, pour l'accusé)
    const later = new Date(NOW.getTime() + 60_000);
    expect(await applyDuels(db(), { id: l.id }, [d], later)).toEqual({ counted: [d.duelId], refused: [], ignored: [] });
    const r = await rows(g.id);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "counted", reason: null, loserUserId: l.id, winnerUserId: w.id, loserCharacterId: l.char.id,
      winnerCharacterId: w.char.id, stake: 200, rollCount: 6, relayedBy: null });
    expect(r[0]!.createdAt).toEqual(later);
    expect([await bal(g.id, l), await bal(g.id, w), await bal(g.id, m)]).toEqual([1800, 2200, 2000]);
    const t = (await tavernExport(db(), g.id, later))!;
    expect([t.counted, t.refused]).toEqual([[d.duelId], []]);
    // ensuite : un relais, un nouveau refus, la même confirmation : rien ne change
    expect(await applyDuels(db(), { id: owner.id }, [d], later)).toEqual({ counted: [], refused: [], ignored: [] });
    expect(await applyDuels(db(), { id: m.id }, [fake], later)).toEqual({ counted: [], refused: [], ignored: [] });
    expect(await applyDuels(db(), { id: l.id }, [d], later)).toEqual({ counted: [], refused: [], ignored: [] });
    expect((await rows(g.id))[0]).toMatchObject({ status: "counted", stake: 200, loserUserId: l.id });
    expect(await bal(g.id, w)).toBe(2200);
  });

  it("refus puis deux confirmations valables en même temps : une seule la compte", async () => {
    const { g, owner, players } = await tavernGuild("Course", 3);
    const [l, w, m] = players as [Player, Player, Player];
    const d = report(g.id, l, w);
    await applyDuels(db(), { id: m.id }, [report(g.id, m, m, { duelId: d.duelId })], NOW);
    const [a, b] = await Promise.all([applyDuels(db(), { id: l.id }, [d], NOW), applyDuels(db(), { id: owner.id }, [d], NOW)]);
    expect(a.counted.length + b.counted.length).toBe(1);
    expect([...a.refused, ...b.refused]).toEqual([]);
    expect(await rows(g.id)).toHaveLength(1);
    expect(await bal(g.id, w)).toBe(2200);
  });

  it("un refus suivi d'une confirmation encore refusée : la ligne et sa raison restent", async () => {
    const { g, players } = await tavernGuild("Rerefus", 3);
    const [l, w, m] = players as [Player, Player, Player];
    const d = report(g.id, l, w, { rolls: [3, 2], rollCount: 2 });
    await applyDuels(db(), { id: m.id }, [report(g.id, m, m, { duelId: d.duelId })], NOW);
    expect(await applyDuels(db(), { id: l.id }, [d], NOW)).toEqual({ counted: [], refused: [], ignored: [] });
    expect(await rows(g.id)).toHaveLength(1);
    expect((await rows(g.id))[0]).toMatchObject({ status: "refused", reason: "même joueur" });
  });

  it("jets incohérents refusés ; ~12 accepté sans vérification de la suite", async () => {
    const { g, players } = await tavernGuild("Jets");
    const [l, w] = players as [Player, Player];
    const bad = [
      report(g.id, l, w, { challenger: "l" }), // le perdant n'a pas pu faire le dernier jet
      report(g.id, l, w, { rolls: [523, 87, 12, 9, 4, 2], rollCount: 6 }),
      report(g.id, l, w, { rolls: [1001, 1], rollCount: 2, challenger: "w" }),
      report(g.id, l, w, { stake: 0 }),
      report(g.id, l, w, { start: 1 }),
      report(g.id, l, w, { start: 1_000_001 }),
    ];
    const r = await applyDuels(db(), { id: l.id }, bad, NOW);
    expect(r.refused.map(x => x.why)).toEqual(Array(bad.length).fill("jets"));
    const long = report(g.id, l, w, { rolls: null, rollCount: 12 });
    expect(await applyDuels(db(), { id: l.id }, [long], NOW)).toMatchObject({ counted: [long.duelId] });
    expect((await rows(g.id)).find(x => x.duelId === long.duelId)).toMatchObject({ status: "counted", rolls: null, rollCount: 12 });
  });

  it("GUID : un GUID connu ne vaut que pour le perso qui porte ce prénom", async () => {
    const { g, players } = await tavernGuild("Guid");
    const [l, w] = players as [Player, Player];
    const { characters } = await import("../src/db/schema");
    await db().update(characters).set({ guid: "Player-4440-0A1B2C3D" }).where(eq(characters.id, w.char.id));
    const good = report(g.id, l, w, { winnerGuid: "Player-4440-0A1B2C3D" });
    expect((await applyDuels(db(), { id: l.id }, [good], NOW)).counted).toEqual([good.duelId]);
    // le GUID de w donné pour un autre prénom : refusé
    const trick = report(g.id, l, { ...w, char: { ...w.char, name: "Inconnu" } }, { winnerGuid: "Player-4440-0A1B2C3D" });
    expect((await applyDuels(db(), { id: l.id }, [trick], NOW)).refused[0]!.why).toBe("GUID d'un autre perso");
  });
});

describe("import d'un bloc FRC avec DL", () => {
  it("le résumé du bloc dit les duels comptés et refusés ; relancer ne change rien", async () => {
    const { g, owner, players } = await guild("Route");
    const [l, w] = players as [Player, Player];
    await setTavern(db(), g.id, owner.id, true, new Date(Date.now() - 86400e3));
    const t = Math.floor(Date.now() / 1000);
    const dl = [
      duelLine(report(g.id, l, w, { endedAt: t - 60 })), duelLine(report(g.id, l, w, { endedAt: t - 90 })),
      duelLine(report(g.id, l, w, { endedAt: t - 120, rolls: [500, 3, 2], rollCount: 3 })),
    ];
    const text = sealText([`FRC;2;${l.char.name};Forever EU;PRIEST;Undead;60;Horde;${t};1.10.0;;`, ...dl, `END;${dl.length}`].join("\n"));
    const first = (await l.c.post("/api/addon/import", { text })).json();
    expect(first.errors).toEqual([]);
    expect(first.results[0].message).toContain(`2 duels comptés · 1 refusé (${l.char.name} : jets)`);
    expect(await rows(g.id)).toHaveLength(3);
    const again = (await l.c.post("/api/addon/import", { text })).json();
    expect(again.results[0].message).not.toContain("duel");
    expect(await rows(g.id)).toHaveLength(3);
  });
});

describe("bloc FRG : TB et TC", () => {
  const tbtc = (text: string) => text.split("\n").filter(x => x.startsWith("TB;") || x.startsWith("TC;"));

  it("TB et TC présents, signés, identiques pour deux membres ; un refus dans le 2e champ de TC ; absents quand la Taverne est coupée", async () => {
    const { g, owner, players } = await guild("Bloc");
    const [l, w] = players as [Player, Player];
    const signer = syncSigner(env.cfg);
    // coupée : ni TB ni TC
    expect(tbtc((await groupExport(db(), g.id, owner.id, signer)).text)).toEqual([]);
    await setTavern(db(), g.id, owner.id, true, new Date(Date.now() - 86400e3));
    const t = Math.floor(Date.now() / 1000);
    const ok = report(g.id, l, w, { endedAt: t - 60 }), bad = report(g.id, l, w, { endedAt: t - 90, rolls: [3, 2], rollCount: 2 });
    await applyDuels(db(), { id: l.id }, [ok, bad], new Date());
    const [a, b] = [(await groupExport(db(), g.id, l.id, signer)).text, (await groupExport(db(), g.id, w.id, signer)).text];
    const lines = tbtc(a);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(new RegExp(`^TB;1;\\d+;\\d+;`));
    expect(lines[0]).toContain(`${l.char.name}:`);
    expect(lines[0]).toContain(`${w.char.name}:`);
    const [, counted, refused, since] = lines[1]!.split(";");
    expect(counted).toBe(ok.duelId);
    expect(refused).toBe(bad.duelId);
    expect(Number(since)).toBeGreaterThan(t - 15 * 86400);
    expect(Number(since)).toBeLessThan(t - 13 * 86400);
    expect(verified(a)).toBe(true);
    expect(verified(b)).toBe(true);
    expect(tbtc(b)).toEqual(lines);
    // le dernier compte : la ligne M reste après TC
    const ls = a.split("\n");
    expect(ls.findIndex(x => x.startsWith("TC;"))).toBe(ls.findIndex(x => x.startsWith("M;")) - 1);
  });

  it("tavernExport : joueurs avec persos rangés, prénoms (main d'abord), dup, soldes de la saison", async () => {
    const { g, owner, players } = await tavernGuild("Export", 3);
    const [a, b, c] = players as [Player, Player, Player];
    const alt = (await a.c.post("/api/characters", { name: "Alt Coulé", race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS })).json().character;
    await a.c.put(`/api/groups/${g.id}/characters/${alt.id}`, { assigned: true });
    const twin = (await b.c.post("/api/characters", { name: c.char.name, race: "Undead", cls: "Mage", spec1: "Frost", professions: PROFS })).json().character;
    await b.c.put(`/api/groups/${g.id}/characters/${twin.id}`, { assigned: true });
    await applyDuels(db(), { id: a.id }, [report(g.id, a, owner)], NOW); // a perd contre le chef
    const t = (await tavernExport(db(), g.id, NOW))!;
    expect(t.season).toBe(1);
    expect(t.seasonStart).toBe(Math.floor(D("2027-03-22T10:00:00Z").getTime() / 1000));
    expect(t.nextGrant).toBe(Math.floor(D("2027-03-31T03:00:00Z").getTime() / 1000));
    const byName = (n: string) => t.players.find(p => p.names.includes(n))!;
    expect(byName(a.char.name)).toMatchObject({ names: [a.char.name, "Alt"], balance: 1800, duels: 1 });
    expect(byName(owner.char.name)).toMatchObject({ balance: 2200, duels: 1 });
    expect(byName(b.char.name)).toMatchObject({ balance: 2000, duels: 0, dup: true });
    expect(byName(c.char.name)).toMatchObject({ dup: true });
    expect(byName(a.char.name).dup).toBeFalsy();
    expect(t.players).toHaveLength(4);
    expect(t.counted).toHaveLength(1);
  });

  it("tavernExport : null quand la Taverne est coupée", async () => {
    const { g } = await guild("Nulle", 1);
    expect(await tavernExport(db(), g.id, NOW)).toBeNull();
  });

  it("accusé : fenêtre de 14 jours sur l'heure d'enregistrement, ackSince = maintenant − 14 jours si rien n'est coupé", async () => {
    const { g, owner, players } = await tavernGuild("Fenetre");
    const [l, w] = players as [Player, Player];
    const s1 = await seasonId(g.id, 1);
    const mk = (id: string, status: "counted" | "refused", created: string) => db().insert(tavernDuels).values({
      groupId: g.id, seasonId: s1, duelId: id, status, reason: status === "refused" ? "jets" : null, winnerUserId: w.id, loserUserId: l.id,
      stake: 10, start: 1000, rolls: null, rollCount: 3, endedAt: D("2027-03-23T10:00:00Z"), createdAt: D(created),
    });
    await mk("vieux", "counted", "2027-03-10T11:59:59Z"); // avant la fenêtre (24/03 12:00 − 14 j = 10/03 12:00)
    await mk("limite", "counted", "2027-03-10T12:00:00Z");
    await mk("recent", "refused", "2027-03-24T11:00:00Z");
    await mk("milieu", "counted", "2027-03-17T11:00:00Z");
    const t = (await tavernExport(db(), g.id, NOW))!;
    expect(t.counted).toEqual(["milieu", "limite"]); // le plus récent d'abord
    expect(t.refused).toEqual(["recent"]);
    expect(t.ackSince).toBe(NOW_S - 14 * 86400);
    // Deux exports à une seconde (ou à une demi-heure) d'écart : mêmes lignes, donc même empreinte pour le partage en jeu
    expect(await tavernExport(db(), g.id, new Date(NOW.getTime() - 1000))).toEqual(t);
    expect(await tavernExport(db(), g.id, new Date(NOW.getTime() - 1800e3))).toEqual(t);
    void owner;
  });

  it("300 duels : TC reste sous 3 000 octets, ackSince = le plus ancien gardé, tous ceux d'après y sont", async () => {
    const { g, owner, players } = await tavernGuild("Trois", 2);
    const [l, w] = players as [Player, Player];
    const s1 = await seasonId(g.id, 1);
    const values = Array.from({ length: 300 }, (_, i) => ({
      groupId: g.id, seasonId: s1, duelId: `${l.char.name}${(1_000_000 + i).toString(36)}`, status: (i % 5 ? "counted" : "refused") as "counted" | "refused",
      reason: i % 5 ? null : "jets", winnerUserId: w.id, loserUserId: l.id, stake: 1, start: 1000, rolls: null, rollCount: 2,
      endedAt: D("2027-03-23T10:00:00Z"), createdAt: new Date(NOW.getTime() - (i + 1) * 3600e3),
    }));
    await db().insert(tavernDuels).values(values);
    const t = (await tavernExport(db(), g.id, NOW))!;
    const tc = tavernLinesTC(t);
    expect(new TextEncoder().encode(tc).length).toBeLessThanOrEqual(3000);
    const listed = new Set([...t.counted, ...t.refused]);
    expect(listed.size).toBeLessThan(300);
    expect(listed.size).toBeGreaterThan(100);
    const kept = values.filter(v => listed.has(v.duelId));
    const oldest = Math.min(...kept.map(v => v.createdAt.getTime() / 1000));
    expect(t.ackSince).toBe(oldest);
    for (const v of values) if (v.createdAt.getTime() / 1000 >= t.ackSince) expect(listed.has(v.duelId)).toBe(true);
    expect(listed.has(values[299]!.duelId)).toBe(false);
    void owner;
  });

  it("grosse guilde (60 membres, 300 duels sur 14 jours) : le bloc FRG reste sous MAX_SHARED_BYTES, TB et TC signés", async () => {
    const { g, owner, players } = await guild("Grosse", 59);
    await setTavern(db(), g.id, owner.id, true, new Date(Date.now() - 86400e3));
    const s1 = await seasonId(g.id, 1);
    const now = Date.now();
    const values = Array.from({ length: 300 }, (_, i) => {
      const l = players[i % 59]!, w = players[(i * 7 + 1) % 59]!;
      return {
        groupId: g.id, seasonId: s1, duelId: `${l.char.name}${(1_000_000 + i).toString(36)}`, status: "counted" as const, winnerUserId: w.id, loserUserId: l.id,
        winnerCharacterId: w.char.id, loserCharacterId: l.char.id, stake: 50, start: 1000, rolls: null, rollCount: 2,
        endedAt: new Date(now - 60e3), createdAt: new Date(now - (i + 1) * 3500e3),
      };
    });
    await db().insert(tavernDuels).values(values.filter(v => v.winnerUserId !== v.loserUserId));
    const { text } = await groupExport(db(), g.id, owner.id, syncSigner(env.cfg));
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MAX_SHARED_BYTES);
    expect(verified(text)).toBe(true);
    const tb = text.split("\n").find(x => x.startsWith("TB;"))!, tc = text.split("\n").find(x => x.startsWith("TC;"))!;
    expect(tb.split(";")[4]!.split(",")).toHaveLength(60);
    expect(new TextEncoder().encode(tc).length).toBeLessThanOrEqual(3000);
    expect(tc.split(";")[1]!.split(",").length).toBeGreaterThan(50);
  });
});

function tavernLinesTC(t: NonNullable<Awaited<ReturnType<typeof tavernExport>>>) {
  return `TC;${t.counted.join(",")};${t.refused.join(",")};${t.ackSince}`;
}
