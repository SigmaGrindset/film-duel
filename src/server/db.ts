import { attachDatabasePool } from "@vercel/functions";
import { Pool, types, type PoolClient } from "pg";

/** Numbers read as numbers and dates as plain text (YYYY-MM-DD), so no day shifts by time zone. Timestamps stay Dates. */
const NUMERIC = 1700, DATE = 1082, BIGINT = 20;
const typeParsers = {
  getTypeParser: ((oid: number, format?: "text" | "binary") => {
    if (oid === NUMERIC || oid === BIGINT) return Number;
    if (oid === DATE) return (value: string) => value;
    return types.getTypeParser(oid, format);
  }) as typeof types.getTypeParser,
};

let pool: Pool | undefined;

/** The database connection, made on first use so the app can be built without a database. */
export function getPool(): Pool {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DB_POOL_MAX ?? 5),
      // The free database sleeps when nobody plays and needs a moment to wake up.
      connectionTimeoutMillis: 15_000,
      types: typeParsers,
    });
    // Without a listener, a dropped idle connection would stop the whole server.
    pool.on("error", (error) => console.error("Database connection dropped:", error.message));
    attachDatabasePool(pool);
  }
  return pool;
}

/** Runs the work in one transaction: committed when it finishes, rolled back when it throws. The work must not ask the pool for another connection. */
export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
