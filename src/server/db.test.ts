import { afterAll, beforeEach, expect, test } from "vitest";
import { getPool, inTransaction } from "./db";
import { emptyTables } from "./test-helpers";

const emails = async () => (await getPool().query("select owner_email from settings order by 1")).rows.map((r) => r.owner_email);

beforeEach(emptyTables);
afterAll(() => getPool().end());

test("work that finishes is committed and its answer returned", async () => {
  const answer = await inTransaction(async (client) => {
    await client.query("insert into settings (owner_email) values ('a@b.c')");
    return 42;
  });
  expect(answer).toBe(42);
  expect(await emails()).toEqual(["a@b.c"]);
});

test("work that throws is rolled back, the error comes through and the connection is given back", async () => {
  await expect(inTransaction(async (client) => {
    await client.query("insert into settings (owner_email) values ('a@b.c')");
    throw new Error("boom");
  })).rejects.toThrow("boom");
  expect(await emails()).toEqual([]);
  // The pool holds one connection in tests, so this would hang if it had not been released.
  await inTransaction((client) => client.query("insert into settings (owner_email) values ('d@e.f')"));
  expect(await emails()).toEqual(["d@e.f"]);
});

test("an error from the database rolls back everything before it", async () => {
  await expect(inTransaction(async (client) => {
    await client.query("insert into settings (owner_email) values ('a@b.c')");
    await client.query("insert into settings (owner_email) values ('a@b.c')");
  })).rejects.toThrow(/duplicate/);
  expect(await emails()).toEqual([]);
});
