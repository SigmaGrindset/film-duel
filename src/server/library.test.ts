import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { getPool } from "./db";
import { saveBriefs, saveDetails } from "./films";
import { fake } from "../../scripts/fake-services";
import { addFilm, loadRanked, place, setPlace, type Place } from "./library";
import { TmdbDown, TmdbNotFound } from "./tmdb";
import { emptyTables, film } from "./test-helpers";

const me = "owner@example.com";
const other = "other@example.com";
const sorted = (tap: Place["tap"]): Place => ({ state: "sorted", tap, skipped: false });
const duel = (owner: string, a: number, b: number, winner = "a") =>
  getPool().query("insert into duels (id, owner_email, film_a, film_b, winner) values ($1, $2, $3, $4, $5)", [randomUUID(), owner, a, b, winner]);
const duelCount = async () => (await getPool().query("select count(*) n from duels")).rows[0].n;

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

describe("adding a film", () => {
  const watchlist: Place = { state: "watchlist", tap: null, skipped: false };
  const unsorted: Place = { state: "unsorted", tap: null, skipped: false };
  const tmdbCount = async () => (await (await fetch(`${new URL(process.env.TMDB_URL!).origin}/count`)).json()).count as number;
  const addedAt = async (id = 1) => (await getPool().query("select added_at from library where film_id = $1", [id])).rows[0].added_at as Date;
  const longAgo = (id = 1) => getPool().query("update library set added_at = '2020-01-01' where film_id = $1", [id]);

  beforeEach(() => fake({}));

  test("adding a seen film does not reset its answer, whatever it is added as", async () => {
    for (const state of ["sorted", "unranked", "unsorted"] as const) {
      const tap = state === "unsorted" ? null : "loved";
      await setPlace(me, 1, { state, tap, skipped: false });
      for (const next of [watchlist, unsorted, sorted("meh")]) {
        expect(await addFilm(me, 1, next)).toBe("already");
        expect(await place(me, 1)).toEqual({ state, tap, skipped: false });
      }
    }
  });

  test("a film on the watchlist stays when added to it again, and can be added as seen", async () => {
    await setPlace(me, 1, watchlist);
    await longAgo();
    expect(await addFilm(me, 1, watchlist)).toBe("already");
    expect(await addedAt()).toEqual(new Date("2020-01-01"));
    expect(await addFilm(me, 1, sorted("loved"))).toBe("added");
    expect(await place(me, 1)).toEqual(sorted("loved"));
    await setPlace(me, 2, watchlist);
    expect(await addFilm(me, 2, unsorted)).toBe("added");
    expect((await place(me, 2)).state).toBe("unsorted");
  });

  test.each(["hidden", "none"] as const)("a film that is %s can be added again", async (state) => {
    await setPlace(me, 1, { state, tap: null, skipped: false });
    expect(await addFilm(me, 1, watchlist)).toBe("added");
    expect(await place(me, 1)).toEqual(watchlist);
    await setPlace(me, 2, { state, tap: null, skipped: false });
    expect(await addFilm(me, 2, sorted("liked"))).toBe("added");
    expect(await place(me, 2)).toEqual(sorted("liked"));
  });

  test("a film with no row is added, and another person's answer does not count", async () => {
    await setPlace(other, 1, sorted("loved"));
    expect(await addFilm(me, 1, watchlist)).toBe("added");
    expect(await place(other, 1)).toEqual(sorted("loved"));
  });

  test("a searched Balkan film that is not stored yet can be added, with its details", async () => {
    expect(await addFilm(me, 9002, watchlist)).toBe("added");
    expect(await place(me, 9002)).toEqual(watchlist);
    expect((await getPool().query("select detailed_at, original_language from films where id = 9002")).rows[0]).toMatchObject({ original_language: "hr" });
    expect((await getPool().query("select detailed_at from films where id = 9002")).rows[0].detailed_at).not.toBeNull();
  });

  test("a film known only from a list gets its details when added", async () => {
    await saveBriefs([film(7)]);
    expect(await addFilm(me, 7, watchlist)).toBe("added");
    expect((await getPool().query("select detailed_at, runtime from films where id = 7")).rows[0].detailed_at).not.toBeNull();
  });

  test("a new film has its rating straight away", async () => {
    expect(await addFilm(me, 4, sorted("loved"))).toBe("added");
    expect((await getPool().query("select imdb_rating, rating_checked_at from films where id = 4")).rows[0].imdb_rating).not.toBeNull();
  });

  test("a film whose rating was looked up is not looked up again", async () => {
    await getPool().query("update films set imdb_rating = 9.9, rating_checked_at = now() where id = 1");
    expect(await addFilm(me, 1, watchlist)).toBe("added");
    expect((await getPool().query("select imdb_rating from films where id = 1")).rows[0].imdb_rating).toBe(9.9);
  });

  test("when the ratings download fails the film is still added", async () => {
    await fake({ badRatings: true });
    expect(await addFilm(me, 5, watchlist)).toBe("added");
    expect(await place(me, 5)).toEqual(watchlist);
    expect((await getPool().query("select imdb_rating from films where id = 5")).rows[0].imdb_rating).toBeNull();
  });

  test("with TMDB down nothing is added", async () => {
    await fake({ down: true });
    await expect(addFilm(me, 6, watchlist)).rejects.toBeInstanceOf(TmdbDown);
    expect(await place(me, 6)).toEqual({ state: "none", tap: null, skipped: false });
    expect((await getPool().query("select 1 from films where id = 6")).rowCount).toBe(0);
  });

  test("a film TMDB does not know throws TmdbNotFound and adds nothing", async () => {
    await expect(addFilm(me, 9999999, watchlist)).rejects.toBeInstanceOf(TmdbNotFound);
    expect((await getPool().query("select 1 from library")).rowCount).toBe(0);
  });

  test("already makes no TMDB request, even for a film without details", async () => {
    await saveBriefs([film(8)]);
    await setPlace(me, 8, sorted("loved"));
    await setPlace(me, 1, watchlist);
    await fake({});
    expect(await addFilm(me, 8, watchlist)).toBe("already");
    expect(await addFilm(me, 1, watchlist)).toBe("already");
    expect(await tmdbCount()).toBe(0);
  });

  test("a watchlist add and a Loved answer at the same moment never lose the Loved answer", async () => {
    for (let i = 0; i < 15; i++) {
      await getPool().query("delete from library");
      const adds = [() => addFilm(me, 1, watchlist), () => addFilm(me, 1, sorted("loved"))];
      const [first, second] = await Promise.all(i % 2 === 0 ? adds.map((a) => a()) : adds.reverse().map((a) => a()));
      expect(i % 2 === 0 ? second : first).toBe("added");
      expect(await place(me, 1)).toEqual(sorted("loved"));
    }
  });

  test("two adds to the watchlist at the same moment: one adds, one is already", async () => {
    const results = await Promise.all([addFilm(me, 1, watchlist), addFilm(me, 1, watchlist)]);
    expect(results.sort()).toEqual(["added", "already"]);
  });

  describe("the date a film was added to the watchlist", () => {
    test("a film that moves to the watchlist gets today's date, through addFilm and through setPlace", async () => {
      for (const from of ["hidden", "none", "unsorted"] as const) {
        await setPlace(me, 1, { state: from, tap: null, skipped: false });
        await longAgo();
        await setPlace(me, 1, watchlist);
        expect(Date.now() - (await addedAt()).getTime(), from).toBeLessThan(60_000);
      }
      await setPlace(me, 1, sorted("liked"));
      await longAgo();
      await setPlace(me, 1, watchlist);
      expect(Date.now() - (await addedAt()).getTime()).toBeLessThan(60_000);
      await setPlace(me, 2, { state: "hidden", tap: null, skipped: false });
      await longAgo(2);
      await addFilm(me, 2, watchlist);
      expect(Date.now() - (await addedAt(2)).getTime()).toBeLessThan(60_000);
    });

    test("a film already on the watchlist keeps its date when saved there again", async () => {
      await setPlace(me, 1, watchlist);
      await longAgo();
      await setPlace(me, 1, watchlist);
      expect(await addedAt()).toEqual(new Date("2020-01-01"));
    });

    test("an undo keeps the old date, so the film goes back where it was in the list", async () => {
      await setPlace(me, 1, watchlist);
      await longAgo();
      await setPlace(me, 1, { state: "hidden", tap: null, skipped: false });
      await setPlace(me, 1, watchlist, { undo: true });
      expect(await addedAt()).toEqual(new Date("2020-01-01"));
      await setPlace(me, 1, sorted("loved"));
      await setPlace(me, 1, watchlist, { undo: true });
      expect(await addedAt()).toEqual(new Date("2020-01-01"));
    });

    test("leaving the watchlist keeps the date, and a first save of a new row is dated now", async () => {
      await setPlace(me, 1, watchlist);
      await longAgo();
      await setPlace(me, 1, sorted("loved"));
      expect(await addedAt()).toEqual(new Date("2020-01-01"));
      await setPlace(me, 2, watchlist, { undo: true });
      expect(Date.now() - (await addedAt(2)).getTime()).toBeLessThan(60_000);
    });
  });
});
