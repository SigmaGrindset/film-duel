import { startLocalDb } from "./scripts/local-db";
import { startFakeServices } from "./scripts/fake-services";
import { createTables } from "./scripts/setup-db";
import { getPool } from "./src/server/db";

export default async function setup() {
  const fake = await startFakeServices(Number(new URL(process.env.TMDB_URL!).port));
  const local = await startLocalDb(Number(new URL(process.env.DATABASE_URL!).port));
  await createTables();
  await getPool().end();
  return async () => {
    await local.stop();
    await fake.stop();
  };
}
