import { createServer } from "node:http";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { fake } from "../../scripts/fake-services";
import { directorPointers, shortlist, suggest, type Candidate, type Pointer } from "@/taste/suggest";
import { getPool } from "./db";
import { saveBriefs, saveDetails } from "./films";
import { ImdbDown } from "./imdb";
import { loadRanked, setPlace, type Place } from "./library";
import { daily, doStep, fillIn } from "./refresh";
import { loadSuggestions, whatIsMissing } from "./suggestions";
import { emptyTables, film } from "./test-helpers";
import { TmdbDown } from "./tmdb";
import type { Tap } from "@/taste/types";
import type { FilmDetails } from "./tmdb";

const me = process.env.OWNER_EMAIL!;
const sorted = (tap: Tap): Place => ({ state: "sorted", tap, skipped: false });
const sql = async (text: string, params: unknown[] = []) => (await getPool().query(text, params)).rows;
const requests = async () => (await (await fetch(`${new URL(process.env.TMDB_URL!).origin}/count`)).json()).count as number;
const noMinimum = () => sql("insert into settings (owner_email, min_rating) values ($1, null) on conflict (owner_email) do update set min_rating = null", [me]);

/** Film 2 is the one whose recommendations hold the special films 9001 to 9004. Films 9, 18, 27 and 36 share one director. */
const LOVED = [2, 9, 18, 27, 36];
async function start(loved = LOVED, liked: number[] = [], meh: number[] = []) {
  await saveBriefs([...loved, ...liked, ...meh].map((n) => film(n)));
  for (const n of loved) await setPlace(me, n, sorted("loved"));
  for (const n of liked) await setPlace(me, n, sorted("liked"));
  for (const n of meh) await setPlace(me, n, sorted("meh"));
}

beforeEach(async () => {
  await emptyTables();
  await fake({});
});
afterAll(() => getPool().end());

describe("with fewer than 5 Loved films", () => {
  test("there is nothing to suggest, nothing is missing and nothing is fetched", async () => {
    await start(LOVED.slice(0, 4), [6, 7, 8, 10]);
    expect(await loadSuggestions(me)).toEqual({ cards: [], loved: 4, complete: true });
    expect(await whatIsMissing(me)).toBeNull();
    await fillIn(me);
    expect(await requests()).toBe(0);
  });
});

describe("filling in", () => {
  test("complete is false before and true after, and a second run asks TMDB for nothing", async () => {
    await start();
    expect(await loadSuggestions(me)).toMatchObject({ cards: [], loved: 5, complete: false });
    await fillIn(me);
    expect(await requests()).toBeGreaterThan(0);
    const after = await loadSuggestions(me);
    expect(after.complete).toBe(true);
    expect(after.cards.length).toBeGreaterThan(0);
    await fake({});
    await fillIn(me);
    expect(await requests()).toBe(0);
  });

  test("it says what is missing in order: details, recommendations, directors' films, the shortlist's details, ratings", async () => {
    await start();
    const kinds: string[] = [];
    for (let step = await whatIsMissing(me); step; step = await whatIsMissing(me)) {
      kinds.push(step.kind);
      if (step.kind === "details" && kinds.length === 1) expect(step.ids.sort((a, b) => a - b)).toEqual([2, 9, 18, 27, 36]);
      await doStep(step);
    }
    expect(kinds).toEqual(["details", "recommendations", "directors", "details", "ratings"]);
  });

  test("only Loved and Liked films are read: recommendations, directors' films and details", async () => {
    await start([2, 9, 18, 27, 36], [3], [4]);
    await fillIn(me);
    expect((await sql("select id from films where recommended_at is not null order by id")).map((r) => r.id)).toEqual([2, 3, 9, 18, 27, 36]);
    expect((await sql("select distinct from_film from recommendations order by 1")).map((r) => r.from_film)).toEqual([2, 3, 9, 18, 27, 36]);
    expect((await sql("select id from directors where films_at is not null order by id")).map((r) => r.id)).toEqual([500, 502, 503]);
    expect((await sql("select 1 from films where id = 4 and detailed_at is not null")).length).toBe(0);
  });

  test("details are read for the 200 films from the shortlist, however many candidates there are", async () => {
    const loved = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    await start(loved);
    // 100 more candidates than the fake's own films leave room for. Film 2's list is stored as fresh, so it is not read again.
    const extra = Array.from({ length: 100 }, (_, i) => 1001 + i);
    await saveBriefs(extra.map((n) => film(n)));
    await sql("insert into recommendations (from_film, to_film) select 2, unnest($1::int[])", [extra]);
    await sql("update films set recommended_at = now() where id = 2");
    await fillIn(me);
    const detailed = (await sql("select id from films where detailed_at is not null")).map((r) => r.id as number);
    expect(detailed.filter((id) => !loved.includes(id))).toHaveLength(200);
  });

  test("ratings are looked up for every film with an IMDb ID, once", async () => {
    await start();
    await fillIn(me);
    expect(await sql("select 1 from films where imdb_id is not null and rating_checked_at is null")).toEqual([]);
    expect(await sql("select imdb_rating from films where id = 2")).toEqual([{ imdb_rating: 5 + ((2 * 21) % 50) / 10 }]);
    // Nothing is missing now, so a broken ratings file is never even downloaded.
    await fake({ badRatings: true });
    await fillIn(me);
  });

  test("when only IMDb fails, what TMDB gave stays and the next run does only the ratings", async () => {
    await start();
    await fake({ badRatings: true });
    await expect(fillIn(me)).rejects.toThrow(ImdbDown);
    expect((await sql("select count(*)::int n from films where detailed_at is not null"))[0].n).toBeGreaterThan(5);
    expect((await sql("select count(*)::int n from recommendations"))[0].n).toBeGreaterThan(0);
    expect(await whatIsMissing(me)).toEqual({ kind: "ratings" });
    await noMinimum();
    const shown = await loadSuggestions(me);
    expect(shown.complete).toBe(false);
    expect(shown.cards.length).toBeGreaterThan(0);
    await fake({});
    await fillIn(me);
    expect(await requests()).toBe(0);
    expect((await loadSuggestions(me)).complete).toBe(true);
  });

  test("when TMDB is down from the start, it throws TmdbDown and nothing is stored", async () => {
    await start();
    await fake({ down: true });
    await expect(fillIn(me)).rejects.toThrow(TmdbDown);
    expect((await sql("select count(*)::int n from films where detailed_at is not null"))[0].n).toBe(0);
    expect((await loadSuggestions(me)).complete).toBe(false);
  });

  test("a run stopped halfway by TMDB going down keeps its progress and the next one continues", async () => {
    await start();
    await fillIn(me);
    const whole = await requests();
    await emptyTables();
    await start();
    await fake({ downAfter: 8 });
    await expect(fillIn(me)).rejects.toThrow(TmdbDown);
    expect((await sql("select id from films where detailed_at is not null order by id")).map((r) => r.id)).toEqual(LOVED.toSorted((a, b) => a - b));
    expect((await loadSuggestions(me)).complete).toBe(false);
    await fake({});
    await fillIn(me);
    expect(await requests()).toBeLessThanOrEqual(whole - LOVED.length);
    expect((await loadSuggestions(me)).complete).toBe(true);
  });

  test("a film or person TMDB does not know counts as looked up, so it never keeps complete false", async () => {
    await start();
    await fake({ missing: ["9", "30"] }); // 9 is a favourite, 30 is a candidate
    await fillIn(me);
    expect(await sql("select detailed_at is not null as done, recommended_at is not null as read from films where id = 9")).toEqual([{ done: true, read: true }]);
    expect(await sql("select detailed_at is not null as done, title from films where id = 30")).toEqual([{ done: true, title: "Film 30" }]);
    expect((await loadSuggestions(me)).complete).toBe(true);
    await fake({ missing: ["9", "30"] });
    await fillIn(me);
    expect(await requests()).toBe(0);
  });

  test("a refused token is not a missing film: it throws and the run stops", async () => {
    await start();
    const before = process.env.TMDB_URL;
    // The fake never refuses a token, so a small server stands in for TMDB.
    const server = createServer((_req, res) => res.writeHead(401).end("{}"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.TMDB_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/3`;
    try {
      const error = await fillIn(me).catch((e) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(TmdbDown);
      expect((await sql("select count(*)::int n from films where detailed_at is not null"))[0].n).toBe(0);
    } finally {
      process.env.TMDB_URL = before;
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("recommendations and directors' films older than 30 days are fetched again and replaced", async () => {
    await start();
    await fillIn(me);
    await saveBriefs([film(777)]);
    await sql("insert into recommendations (from_film, to_film) values (2, 777)");
    await sql("insert into directed (director_id, film_id) values (502, 777)");
    await sql("update films set recommended_at = now() - interval '31 days' where id = 2");
    await sql("update directors set films_at = now() - interval '31 days' where id = 502");
    expect((await loadSuggestions(me)).complete).toBe(false);
    await fake({});
    await fillIn(me);
    expect(await requests()).toBe(3); // two pages of recommendations and one filmography
    expect(await sql("select 1 from recommendations where to_film = 777")).toEqual([]);
    expect(await sql("select 1 from directed where film_id = 777")).toEqual([]);
    expect((await sql("select count(*)::int n from recommendations where from_film = 2"))[0].n).toBeGreaterThan(30);
    expect((await loadSuggestions(me)).complete).toBe(true);
  });

  test("data 29 days old is still fresh", async () => {
    await start();
    await fillIn(me);
    await sql("update films set recommended_at = now() - interval '29 days'");
    await sql("update directors set films_at = now() - interval '29 days'");
    expect((await loadSuggestions(me)).complete).toBe(true);
  });
});

describe("the cards", () => {
  test("they are the output of suggest on the stored data, in the same order, with the same matches", async () => {
    await start([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await fillIn(me);
    const { cards } = await loadSuggestions(me);

    const ranked = await loadRanked(me);
    const liked = ranked.filter((f) => f.tap !== "meh").map((f) => f.id);
    const pointers: Pointer[] = (await sql("select from_film as \"from\", to_film as \"to\", 1 as strength from recommendations")).map((r) => ({ ...r }));
    const directorsOf = new Map<number, number[]>();
    const filmsBy = new Map<number, number[]>();
    for (const r of await sql("select director_id, film_id from directed")) {
      if (liked.includes(r.film_id)) directorsOf.set(r.film_id, [...(directorsOf.get(r.film_id) ?? []), r.director_id]);
      filmsBy.set(r.director_id, [...(filmsBy.get(r.director_id) ?? []), r.film_id]);
    }
    pointers.push(...directorPointers(directorsOf, filmsBy));
    const rows = await sql(
      `select f.id, f.original_language, f.release_date, f.adult, f.runtime, f.imdb_rating, f.imdb_votes, f.tmdb_rating, f.tmdb_votes, f.detailed_at,
         coalesce((select array_agg(director_id) from directed where film_id = f.id), '{}') as directors
       from films f`,
    );
    const base = (r: (typeof rows)[number], full: boolean): Candidate => ({
      id: r.id, originalLanguage: r.original_language, releaseDate: r.release_date, adult: r.adult,
      runtime: full ? r.runtime : null, directors: full ? r.directors : [], imdbRating: full ? r.imdb_rating : null,
      imdbVotes: full ? r.imdb_votes : null, tmdbRating: r.tmdb_rating, tmdbVotes: r.tmdb_votes,
    });
    const exclude = new Set<number>(ranked.map((f) => f.id));
    const today = new Date().toISOString().slice(0, 10);
    const input = { ranked, pointers, exclude, today };
    const best = shortlist({ ...input, candidates: rows.map((r) => base(r, false)) }, 200);
    const expected = suggest({
      ...input, minRating: 7,
      candidates: rows.filter((r) => best.includes(r.id) && r.detailed_at).map((r) => base(r, true)),
    }).slice(0, 100);

    const titles = new Map((await sql("select id, title from films")).map((r) => [r.id, r.title as string]));
    expect(expected.length).toBeGreaterThan(20);
    expect(cards.map((c) => c.id)).toEqual(expected.map((s) => s.id));
    expect(cards.map((c) => c.matches)).toEqual(expected.map((s) => s.matches.map((id) => titles.get(id))));
    expect(cards.some((c) => c.matches.length > 1)).toBe(true);
  });

  test("a card has the title, year, poster, length, genres, IMDb rating and nothing from the story but the premise", async () => {
    await start();
    await fillIn(me);
    const { cards } = await loadSuggestions(me);
    expect(cards[0]).toEqual({
      id: expect.any(Number), title: expect.stringMatching(/^Film \d+$/), year: 2000, posterPath: expect.stringMatching(/^\/poster\d+\.jpg$/),
      runtime: expect.any(Number), genres: ["Drama"], imdbId: expect.stringMatching(/^tt\d{7}$/), imdbRating: expect.any(Number), premise: expect.stringMatching(/^The story of film \d+\.$/),
      matches: expect.any(Array),
    });
    expect(cards.map((c) => c.id)).not.toContain(9002); // Balkan
    expect(cards.map((c) => c.id)).not.toContain(9003); // not released
  });

  test("without a settings row films below 7.0 are left out, with the minimum off films without a rating show", async () => {
    await start();
    await fillIn(me);
    const normal = await loadSuggestions(me);
    expect(normal.cards.length).toBeGreaterThan(0);
    for (const c of normal.cards) expect(c.imdbRating).toBeGreaterThanOrEqual(7);
    await sql("insert into settings (owner_email, min_rating) values ($1, 8.5)", [me]);
    for (const c of (await loadSuggestions(me)).cards) expect(c.imdbRating).toBeGreaterThanOrEqual(8.5);
    await noMinimum();
    const all = await loadSuggestions(me);
    expect(all.cards.length).toBeGreaterThan(normal.cards.length);
    expect(all.cards.some((c) => (c.imdbRating as number) < 7)).toBe(true);
    expect(all.cards.find((c) => c.id === 9001)).toEqual({
      id: 9001, title: "Film 9001", year: 2000, posterPath: null, runtime: null, genres: ["Drama"], imdbId: null, imdbRating: null, premise: null, matches: ["Film 2"],
    });
  });

  test("a film with a hint in its first sentence has no premise", async () => {
    await start();
    await fillIn(me);
    await noMinimum(); // the fake's ratings file has no row for film 9004
    expect((await loadSuggestions(me)).cards.find((c) => c.id === 9004)).toMatchObject({ premise: null });
  });

  test("films with a place in the library other than none get no card, a film with place none can", async () => {
    await start();
    await fillIn(me);
    await noMinimum();
    const ids = (await loadSuggestions(me)).cards.map((c) => c.id);
    const states: Place["state"][] = ["unsorted", "sorted", "unranked", "watchlist", "hidden"];
    const tapped = (state: Place["state"]): Place => ({ state, tap: state === "sorted" || state === "unranked" ? "meh" : null, skipped: false });
    const mine = ids.slice(0, 6);
    for (const [i, state] of states.entries()) await setPlace(me, mine[i], tapped(state));
    await setPlace(me, mine[5], { state: "none", tap: null, skipped: false });
    const left = (await loadSuggestions(me)).cards.map((c) => c.id);
    for (const id of mine.slice(0, 5)) expect(left).not.toContain(id);
    expect(left).toContain(mine[5]);
  });

  test("films whose details are not known get no card", async () => {
    await start();
    await fillIn(me);
    await noMinimum();
    const before = (await loadSuggestions(me)).cards;
    await sql("update films set detailed_at = null where id = $1", [before[0].id]);
    const after = await loadSuggestions(me);
    expect(after.cards.map((c) => c.id)).not.toContain(before[0].id);
    expect(after.complete).toBe(false);
  });

  test("at most 100 cards", async () => {
    await start([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    await fillIn(me);
    await noMinimum();
    expect((await loadSuggestions(me)).cards).toHaveLength(100);
  });

  test("a meh film does not point anywhere, a Liked one points a little", async () => {
    await start([2, 9, 18, 27, 36], [], [1]);
    await fillIn(me);
    expect((await loadSuggestions(me)).complete).toBe(true);
    expect((await sql("select count(*)::int n from recommendations where from_film = 1"))[0].n).toBe(0);
  });
});

describe("the daily run", () => {
  const other = "b-owner@example.com";
  const first = "a-owner@example.com";
  const logged = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((call) => call.join(" ")).join("\n");
  /** Details stored long ago for films nobody needs, so only the parts under test touch them. */
  const stored = async (ids: number[], more: Partial<FilmDetails> = {}) => {
    for (const n of ids) await saveDetails(film(n, more));
  };
  const keep = (n: number, email = me) => setPlace(email, n, { state: "none", tap: null, skipped: false });
  const exists = async (table: "films" | "directors", id: number) => (await sql(`select 1 from ${table} where id = $1`, [id])).length === 1;
  const ageOf = (ids: number[], days: number) => sql("update films set detailed_at = now() - make_interval(days => $2) where id = any($1)", [ids, days]);

  test("every owner's suggestions are filled in", async () => {
    for (const [email, loved] of [[first, [150, 151, 152, 153, 162]], [other, [1, 2, 3, 4, 5]]] as const) {
      await saveBriefs(loved.map((n) => film(n)));
      for (const n of loved) await setPlace(email, n, sorted("loved"));
    }
    await daily();
    expect((await loadSuggestions(first)).complete).toBe(true);
    expect((await loadSuggestions(other)).complete).toBe(true);
  });

  test("one owner failing does not stop the next, and the run still fails, without the email in the log", async () => {
    for (const [email, loved] of [[first, [150, 151, 152, 153, 162]], [other, [1, 2, 3, 4, 5]]] as const) {
      await saveBriefs(loved.map((n) => film(n)));
      for (const n of loved) await setPlace(email, n, sorted("loved"));
    }
    // TMDB fails for the first owner's film 150 only.
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      new URL(String(input)).pathname.endsWith("/3/movie/150") ? Promise.reject(new TypeError("down")) : real(input, init));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(daily()).rejects.toThrow(/suggestions/);
      expect(logged(log)).toMatch(/suggestions/);
      expect(logged(log)).not.toContain("owner@example.com");
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }
    expect((await loadSuggestions(first)).complete).toBe(false);
    expect((await loadSuggestions(other)).complete).toBe(true);
  });

  test("films whose details are over 90 days old are fetched again, at most 200, oldest first", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => 3001 + i);
    await stored(ids, { title: "old" });
    await stored([3500], { title: "recent" });
    await sql("update films set detailed_at = now() - make_interval(days => 100 + id - 3001) where id between 3001 and 3250");
    await ageOf([3500], 89);
    for (const n of [...ids, 3500]) await keep(n);
    await daily();
    const stale = (await sql("select id from films where title = 'old' order by id")).map((r) => r.id);
    expect(stale).toEqual(ids.slice(0, 50)); // the 50 youngest of the old ones wait for tomorrow
    expect((await sql("select title from films where id = 3500"))[0].title).toBe("recent");
    expect(await requests()).toBe(200);
  });

  test("a film TMDB no longer knows keeps its data and counts as looked up", async () => {
    await stored([9999999], { title: "Gone" });
    await ageOf([9999999], 120);
    await keep(9999999);
    await daily();
    expect(await sql("select title, detailed_at > now() - interval '1 day' as fresh from films where id = 9999999")).toEqual([{ title: "Gone", fresh: true }]);
  });

  test("films nothing needs are deleted, and the directors left without a film", async () => {
    await stored([7001], { directors: [{ id: 802, name: "Alone" }] });
    await stored([7005], { directors: [{ id: 801, name: "Shared" }] });
    await keep(7005);
    await daily();
    expect(await exists("films", 7001)).toBe(false);
    expect(await exists("directors", 802)).toBe(false);
    expect(await exists("films", 7005)).toBe(true);
    expect(await exists("directors", 801)).toBe(true);
  });

  test.each([
    ["it is in a library with state none", async () => keep(7002)],
    ["it is in a library as watched", () => setPlace(me, 7002, sorted("meh"))],
    ["a film in a library recommends it", async () => {
      await saveDetails(film(7010));
      await keep(7010);
      await sql("insert into recommendations (from_film, to_film) values (7010, 7002)");
    }],
    ["a director of a film in a library made it", async () => {
      await saveDetails(film(7011, { directors: [{ id: 801, name: "Shared" }] }));
      await keep(7011);
      await sql("insert into directed (director_id, film_id) values (801, 7002)");
    }],
    ["its premise is hidden", async () => { await sql("insert into hidden_premises (owner_email, film_id) values ($1, 7002)", [me]); }],
  ])("a film is kept when %s", async (_reason, arrange) => {
    await stored([7002]);
    await arrange();
    await daily();
    expect(await exists("films", 7002)).toBe(true);
  });

  test("the ratings come first, before anything from TMDB", async () => {
    await start();
    await stored([5]);
    await keep(5);
    const real = globalThis.fetch;
    const urls: string[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      urls.push(new URL(String(input)).pathname);
      return real(input, init);
    });
    try {
      await daily();
    } finally {
      spy.mockRestore();
    }
    expect(urls[0]).toBe(new URL(process.env.IMDB_RATINGS_URL!).pathname);
    expect(urls.some((u) => u.startsWith("/3/"))).toBe(true);
  });

  test("every rating is updated, also of films looked up before", async () => {
    await stored([5]);
    await keep(5);
    await sql("update films set imdb_rating = 1.0, imdb_votes = 1, rating_checked_at = now() - interval '5 days' where id = 5");
    await daily();
    expect(await sql("select imdb_rating, imdb_votes from films where id = 5")).toEqual([{ imdb_rating: 5.5, imdb_votes: 10005 }]);
  });

  test("with TMDB down the ratings are still updated, nothing is lost and the run fails naming TMDB's parts", async () => {
    await start();
    await stored([5]);
    await stored([7003], { directors: [{ id: 803, name: "Nobody" }] });
    await keep(5);
    await ageOf([5], 100);
    await sql("update films set imdb_rating = 1.0 where id = 5");
    await fake({ down: true });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const error = await daily().catch((e) => e);
      expect(error.message).toMatch(/suggestions/);
      expect(error.message).toMatch(/details/);
      expect(error.message).not.toMatch(/ratings|cleaning/);
    } finally {
      log.mockRestore();
    }
    expect((await sql("select imdb_rating from films where id = 5"))[0].imdb_rating).toBe(5.5);
    expect(await exists("films", 7003)).toBe(false); // the cleaning still ran
    expect((await sql("select count(*)::int n from library"))[0].n).toBe(6);
  });

  test("with the IMDb file broken old ratings stay and everything from TMDB is done", async () => {
    await start();
    await stored([5]);
    await stored([7003], { directors: [{ id: 803, name: "Nobody" }] });
    await keep(5);
    await ageOf([5], 100);
    await sql("update films set imdb_rating = 1.0, title = 'old' where id = 5");
    await fake({ badRatings: true });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(daily()).rejects.toThrow(/ratings/);
    } finally {
      log.mockRestore();
    }
    expect(await sql("select imdb_rating, title from films where id = 5")).toEqual([{ imdb_rating: 1, title: "Film 5" }]);
    expect(await whatIsMissing(me)).toEqual({ kind: "ratings" }); // all the rest was stored
    expect(await exists("films", 7003)).toBe(false);
  });

  test("a second run right after the first changes nothing and does not fail", async () => {
    await start();
    await stored([5]);
    await stored([7003], { directors: [{ id: 803, name: "Nobody" }] });
    await keep(5);
    await ageOf([5], 100);
    await daily();
    const snapshot = async () => ({
      films: await sql("select id, title, imdb_rating, imdb_votes, detailed_at, recommended_at from films order by id"),
      directors: await sql("select id, films_at from directors order by id"),
      links: await sql("select 'r' k, from_film a, to_film b from recommendations union all select 'd', director_id, film_id from directed order by 1, 2, 3"),
      library: await sql("select * from library order by owner_email, film_id"),
    });
    const before = await snapshot();
    await fake({});
    await daily();
    expect(await snapshot()).toEqual(before);
    expect(await requests()).toBe(0);
  });
});
