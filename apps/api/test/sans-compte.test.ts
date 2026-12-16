import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MERGE_PLAN } from "../src/lib/placeholder-merge";
import { scene } from "./guild-helpers";
import { setup, type TestEnv } from "./helpers";

/** Compte sans connexion (16/12/2026) : colonnes, garde-fous de rôle et inventaire des références à users. Noms inventés. */
let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env.close(); });

describe("compte sans connexion : données", () => {
  it("un compte sans connexion exige son Discord", async () => {
    const db = env.app.ctx.db;
    await expect(db.execute(sql`INSERT INTO users (display_name, placeholder) VALUES ('Gorrak', true)`)).rejects.toThrow();
    await db.execute(sql`INSERT INTO users (display_name, placeholder, discord_id) VALUES ('Gorrak', true, '700000000000000001')`);
  });

  it("MERGE_PLAN classe chaque référence à users", async () => {
    const r = await env.app.ctx.db.execute(sql`
      SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass`);
    const found = (r.rows as { tbl: string; col: string }[]).map(x => `${x.tbl}.${x.col}`);
    expect(Object.keys(MERGE_PLAN).sort()).toEqual(found.sort());
  });

  it("pas de rôle ni de banquier pour un compte sans connexion", async () => {
    const s = await scene(env, "Miralune", ["Membre"]);
    const uid = randomUUID();
    const db = env.app.ctx.db;
    await db.execute(sql`INSERT INTO users (id, display_name, placeholder, discord_id) VALUES (${uid}, 'Gorrbank', true, '700000000000000002')`);
    await db.execute(sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${s.g.id}, ${uid}, 'member')`);
    for (const role of ["officer", "owner"]) {
      const r = await s.owner.c.patch(`/api/groups/${s.g.id}/members/${uid}`, { role });
      expect(r.statusCode).toBe(400);
      expect(r.json().error?.message ?? r.body).toContain("Un joueur sans compte ne peut pas être officier.");
    }
    const b = await s.owner.c.put(`/api/groups/${s.g.id}/members/${uid}/banker`, { banker: true });
    expect(b.statusCode).toBe(400);
    expect(b.json().error?.message ?? b.body).toContain("Un joueur sans compte ne peut pas être banquier.");
    const g = (await s.get<{ members: { userId: string; placeholder: boolean }[] }>(s.owner, "")).members;
    expect(g.find(m => m.userId === uid)!.placeholder).toBe(true);
    expect(g.find(m => m.userId === s.p.Membre!.user.id)!.placeholder).toBe(false);
  });
});
