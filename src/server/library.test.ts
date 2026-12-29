import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, test } from "vitest";
import { getPool } from "./db";
import { saveDetails } from "./films";
import { loadRanked, place, setPlace, type Place } from "./library";
import { emptyTables, film } from "./test-helpers";

const me = "owner@example.com";
const other = "other@example.com";
const sorted = (tap: Place["tap"]): Place => ({ state: "sorted", tap, skipped: false });
const duel = (owner: string, a: number, b: number, winner = "a") =>
  getPool().query("insert into duels (id, owner_email, film_a, film_b, winner) values ($1, $2, $3, $4, $5)", [randomUUID(), owner, a, b, winner]);
const duelCount = async () => (await getPool().query("select count(*)::int n from duels")).rows[0].n;

beforeEach(async () => {
  await emptyTables();
  for (const n of [1, 2, 3]) await saveDetails(film(n));
});
afterAll(() => getPool().end());

test("a film without a row is none", async () => {
  expect(await place(me, 1)).toEqual({ state: "none", tap: null, skipped: false });
});

test("a place is saved, changed and read back for that person only", async () => {
  await setPlace(me, 1, { state: "unsorted", tap: null, skipped: true });
  expect(await place(me, 1)).toEqual({ state: "unsorted", tap: null, skipped: true });
  await setPlace(me, 1, sorted("liked"));
  expect(await place(me, 1)).toEqual(sorted("liked"));
  expect((await place(other, 1)).state).toBe("none");
});

test("saying a film was not seen deletes its duels, only this person's", async () => {
  for (const n of [1, 2, 3]) await setPlace(me, n, sorted("liked"));
  await duel(me, 1, 2);
  await duel(me, 3, 1);
  await duel(me, 2, 3);
  await duel(other, 1, 2);
  await setPlace(me, 1, { state: "none", tap: null, skipped: false });
  expect((await getPool().query("select owner_email, film_a, film_b from duels order by seq")).rows).toEqual([
    { owner_email: me, film_a: 2, film_b: 3 },
    { owner_email: other, film_a: 1, film_b: 2 },
  ]);
});

test.each(["unsorted", "unranked", "watchlist", "hidden"] as const)("moving a film to %s keeps its duels", async (state) => {
  await setPlace(me, 1, sorted("loved"));
  await setPlace(me, 2, sorted("loved"));
  await duel(me, 1, 2);
  await setPlace(me, 1, { state, tap: state === "unranked" ? "loved" : null, skipped: false });
  expect(await duelCount()).toBe(1);
});

test("unranked keeps its tap and duels but leaves loadRanked, and sorted brings the same score back", async () => {
  await setPlace(me, 1, sorted("loved"));
  await setPlace(me, 2, sorted("loved"));
  await duel(me, 1, 2);
  const before = await loadRanked(me);
  expect(before.map((f) => f.id)).toEqual([1, 2]);
  expect(before[0].score).toBeGreaterThan(before[1].score);

  await setPlace(me, 1, { state: "unranked", tap: "loved", skipped: false });
  expect((await loadRanked(me)).map((f) => f.id)).toEqual([2]);
  expect(await place(me, 1)).toEqual({ state: "unranked", tap: "loved", skipped: false });
  expect(await duelCount()).toBe(1);

  await setPlace(me, 1, sorted("loved"));
  expect(await loadRanked(me)).toEqual(before);
});

test("loadRanked uses the duels in the order they happened and only this person's films and duels", async () => {
  await setPlace(me, 1, sorted("meh"));
  await setPlace(me, 2, sorted("loved"));
  await setPlace(me, 3, { state: "watchlist", tap: null, skipped: false });
  await setPlace(other, 3, sorted("loved"));
  await duel(me, 1, 2, "a");
  await duel(other, 3, 1, "a");
  const [first, second] = await loadRanked(me);
  expect([first.id, second.id]).toEqual([2, 1]);
  expect([first.duels, second.duels]).toEqual([1, 1]);
  expect((await loadRanked(other)).map((f) => f.id)).toEqual([3]);
});
