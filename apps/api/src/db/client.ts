import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>["db"];

/** Transaction ouverte par db.transaction. */
export type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** La base ou une transaction ouverte : db.transaction() y devient un point de sauvegarde. */
export type DbOrTx = Db | DbTx;
