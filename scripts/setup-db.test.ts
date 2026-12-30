import { afterAll, beforeEach, expect, test } from "vitest";
import { getPool } from "@/server/db";
import { place, setPlace } from "@/server/library";
import { emptyTables } from "@/server/test-helpers";
import { fake } from "./fake-services";
import { setupDb } from "./setup-db";

const me = process.env.OWNER_EMAIL!;
const rows = async () => (await getPool().query("select film_id from library where owner_email=$1 order by film_id", [me])).rows;
const tmdbRequests = async () =>
  ((await (await fetch(`${new URL(process.env.TMDB_URL!).origin}/count`)).json()) as { count: number }).count;

beforeEach(async () => {
  await emptyTables();
  await fake({});
});
afterAll(() => getPool().end());

test("setup adds the films once and keeps answers", async () => {
  await setupDb(me);
  const [first] = await rows();
  await setPlace(me, first.film_id, { state: "sorted", tap: "loved", skipped: false });
  await setupDb(me);
  expect(await place(me, first.film_id)).toMatchObject({ state: "sorted", tap: "loved" });
  expect((await getPool().query("select count(*) n from library where owner_email=$1", [me])).rows[0].n).toBe(210);
});

test("new films are unsorted and already have their IMDb rating", async () => {
  expect(await setupDb(me)).toEqual({ notFound: [] });
  const { rows: found } = await getPool().query(
    "select count(*) filter (where state = 'unsorted') unsorted, count(*) filter (where f.imdb_rating is not null and f.rating_checked_at is not null) rated from library l join films f on f.id = l.film_id",
  );
  expect(found[0]).toEqual({ unsorted: 210, rated: 210 });
});

test("a second setup makes no TMDB requests", async () => {
  await setupDb(me);
  expect(await tmdbRequests()).toBeGreaterThan(400);
  await fake({});
  await setupDb(me);
  expect(await tmdbRequests()).toBe(0);
});

test("setup does not bring back a film marked as not seen", async () => {
  await setupDb(me);
  const [first] = await rows();
  await setPlace(me, first.film_id, { state: "none", tap: null, skipped: false });
  await setupDb(me);
  expect(await place(me, first.film_id)).toEqual({ state: "none", tap: null, skipped: false });
});

test("setup reports films TMDB can't find and adds the rest", async () => {
  await fake({ missing: ["tt0050083"] });
  expect(await setupDb(me)).toEqual({ notFound: ["12 Angry Men (1957)"] });
  expect(await rows()).toHaveLength(209);
});

test("a film TMDB could not find is looked up again on the next run", async () => {
  await fake({ missing: ["tt0050083"] });
  await setupDb(me);
  await fake({});
  expect(await setupDb(me)).toEqual({ notFound: [] });
  expect(await rows()).toHaveLength(210);
});

test("a first setup that fails halfway keeps its films, and the next run only fetches the rest", async () => {
  await fake({ downAfter: 100 });
  await expect(setupDb(me)).rejects.toThrow();
  const stored = (await getPool().query("select count(*)::int n from films")).rows[0].n as number;
  expect(stored).toBeGreaterThan(20);
  expect(stored).toBeLessThan(210);

  await fake({});
  expect(await setupDb(me)).toEqual({ notFound: [] });
  expect(await tmdbRequests()).toBeLessThanOrEqual(2 * (210 - stored));
  expect(await rows()).toHaveLength(210);
  const { rows: states } = await getPool().query("select distinct state from library where owner_email = $1", [me]);
  expect(states).toEqual([{ state: "unsorted" }]);
});
