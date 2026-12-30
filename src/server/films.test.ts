import { afterAll, beforeEach, expect, test } from "vitest";
import { fake } from "../../scripts/fake-services";
import { getPool } from "./db";
import { ImdbDown } from "./imdb";
import { markDetailed, replaceFilmography, replaceRecommendations, saveBriefs, saveDetails, updateRatings } from "./films";
import { emptyTables, film } from "./test-helpers";

const one = async (sql: string, params: unknown[] = []) => (await getPool().query(sql, params)).rows[0];

beforeEach(async () => {
  await emptyTables();
  await fake({});
});
afterAll(() => getPool().end());

test("briefs are saved in one go, and a newer brief updates a film with no details", async () => {
  await saveBriefs([film(1), film(2), film(2, { title: "Film 2 again" })]);
  expect((await getPool().query("select id from films order by id")).rows).toEqual([{ id: 1 }, { id: 2 }]);
  await saveBriefs([film(1, { title: "New title", overview: "New", releaseDate: "2001-02-03", posterPath: null, tmdbRating: 6.5, tmdbVotes: 5 })]);
  expect(await one("select title, overview, release_date, poster_path, tmdb_rating, tmdb_votes from films where id = 1")).toEqual({
    title: "New title", overview: "New", release_date: "2001-02-03", poster_path: null, tmdb_rating: 6.5, tmdb_votes: 5,
  });
});

test("a brief never overwrites a film that has details", async () => {
  await saveDetails(film(1));
  await saveBriefs([film(1, { title: "From a list", overview: "Other", tmdbVotes: 1 })]);
  expect(await one("select title, overview, tmdb_votes from films where id = 1")).toEqual({
    title: "Film 1", overview: "The story of film 1.", tmdb_votes: 1001,
  });
});

test("details are saved with their directors, and a changed list of directors replaces the old one", async () => {
  await saveDetails(film(1, { genres: ["Drama", "Crime"], directors: [{ id: 501, name: "A" }, { id: 502, name: "B" }] }));
  expect(await one("select imdb_id, runtime, genres, detailed_at is not null as done from films where id = 1")).toEqual({
    imdb_id: "tt0000001", runtime: 100, genres: ["Drama", "Crime"], done: true,
  });
  await getPool().query("update directors set films_at = now() where id = 501");
  await saveDetails(film(1, { directors: [{ id: 501, name: "A renamed" }] }));
  expect((await getPool().query("select director_id from directed where film_id = 1")).rows).toEqual([{ director_id: 501 }]);
  expect(await one("select name, films_at is not null as read from directors where id = 501")).toEqual({ name: "A renamed", read: true });
});

test("new ratings are looked up for films never checked, and all of them on request", async () => {
  await saveDetails(film(1));
  await saveDetails(film(2));
  await updateRatings("new");
  expect(await one("select imdb_rating, imdb_votes, rating_checked_at is not null checked from films where id = 1")).toEqual({
    imdb_rating: 7.1, imdb_votes: 10001, checked: true,
  });
  await getPool().query("update films set imdb_rating = 1.0 where id in (1, 2)");
  await getPool().query("update films set rating_checked_at = null where id = 2");
  await updateRatings("new");
  expect((await getPool().query("select id, imdb_rating from films order by id")).rows).toEqual([{ id: 1, imdb_rating: 1 }, { id: 2, imdb_rating: 9.2 }]);
  await updateRatings("all");
  expect((await getPool().query("select imdb_rating from films order by id")).rows).toEqual([{ imdb_rating: 7.1 }, { imdb_rating: 9.2 }]);
});

test("a missing rating in the file keeps the old rating", async () => {
  await saveDetails(film(777777));
  await getPool().query("update films set imdb_rating = 8.1, imdb_votes = 99 where id = 777777");
  await updateRatings("all");
  expect(await one("select imdb_rating, imdb_votes, rating_checked_at is not null checked from films")).toEqual({ imdb_rating: 8.1, imdb_votes: 99, checked: true });
});

test("a failed download changes nothing and throws", async () => {
  await saveDetails(film(1));
  await fake({ badRatings: true });
  await expect(updateRatings("all")).rejects.toThrow(ImdbDown);
  expect(await one("select imdb_rating, rating_checked_at from films")).toEqual({ imdb_rating: null, rating_checked_at: null });
});

test("nothing is downloaded when there is nothing to look up", async () => {
  await fake({ badRatings: true });
  await updateRatings("all");
  await saveDetails(film(1, { imdbId: null }));
  await updateRatings("new");
});

test("the plain pool gives numbers as numbers, dates as text and empty values as null", async () => {
  await saveDetails(film(1, { releaseDate: "2001-02-03", tmdbRating: 6.5 }));
  await saveDetails(film(2));
  await getPool().query("update films set imdb_rating = 8.1 where id = 1");
  const { rows } = await getPool().query("select id, release_date, tmdb_rating, imdb_rating from films order by id");
  expect(rows[0]).toEqual({ id: 1, release_date: "2001-02-03", tmdb_rating: 6.5, imdb_rating: 8.1 });
  expect(rows[1].imdb_rating).toBeNull();
  await getPool().query("insert into settings (owner_email, min_rating) values ('a@b.c', 7.5)");
  expect((await one("select min_rating from settings")).min_rating).toBe(7.5);
  await getPool().query("insert into duels (id, owner_email, film_a, film_b, winner) values (gen_random_uuid(), 'a@b.c', 1, 2, 'a')");
  expect(typeof (await one("select seq from duels")).seq).toBe("number");
  expect((await one("select count(*) n from films")).n).toBe(2);
});

const ids = async (sql: string) => (await getPool().query(sql)).rows.map((r) => Object.values(r)[0]);

// Rows are written in the order they are given, so two saves that touch the same films always lock them in the same order.
test("briefs and directors are written in id order, whatever order they come in", async () => {
  await saveBriefs([film(3), film(1), film(2)]);
  expect(await ids("select id from films order by ctid")).toEqual([1, 2, 3]);
  await saveDetails(film(4, { directors: [{ id: 603, name: "C" }, { id: 601, name: "A" }, { id: 602, name: "B" }] }));
  expect(await ids("select id from directors order by ctid")).toEqual([601, 602, 603]);
  expect(await ids("select director_id from directed order by ctid")).toEqual([601, 602, 603]);
});

test("a list of recommendations replaces the old one and says when it was read", async () => {
  await saveBriefs([film(1), film(2), film(3)]);
  await replaceRecommendations(1, [3, 2]);
  expect(await ids("select to_film from recommendations where from_film = 1 order by to_film")).toEqual([2, 3]);
  expect(await one("select recommended_at is not null as read from films where id = 1")).toEqual({ read: true });
  expect(await one("select recommended_at is null as unread from films where id = 2")).toEqual({ unread: true });
  await replaceRecommendations(1, [2]);
  expect(await ids("select to_film from recommendations where from_film = 1")).toEqual([2]);
  await replaceRecommendations(1, []);
  expect(await ids("select to_film from recommendations where from_film = 1")).toEqual([]);
});

test("another visit storing the same list at the same moment is no error", async () => {
  await saveBriefs([film(1), film(2), film(3)]);
  // The test database does one thing at a time, so a trigger stands in for the other visit: its films land right after the old list is deleted.
  await getPool().query(`create function other_visit() returns trigger language plpgsql as
    $$ begin insert into recommendations (from_film, to_film) values (1, 2); return null; end $$`);
  await getPool().query("create trigger other_visit after delete on recommendations for each statement execute function other_visit()");
  try {
    await replaceRecommendations(1, [2, 3]);
  } finally {
    await getPool().query("drop function other_visit cascade");
  }
  expect(await ids("select to_film from recommendations where from_film = 1 order by to_film")).toEqual([2, 3]);
});

test("a failed replacement keeps the old list", async () => {
  await saveBriefs([film(1), film(2)]);
  await replaceRecommendations(1, [2]);
  await expect(replaceRecommendations(1, [2, 999])).rejects.toThrow();
  expect(await ids("select to_film from recommendations where from_film = 1")).toEqual([2]);
});

test("a filmography replaces the old one, but never drops a film whose own details name the director", async () => {
  await saveDetails(film(1, { directors: [{ id: 501, name: "A" }] }));
  await saveBriefs([film(2), film(3)]);
  await replaceFilmography(501, [2, 3]);
  expect(await ids("select film_id from directed where director_id = 501 order by film_id")).toEqual([1, 2, 3]);
  expect(await one("select films_at is not null as read from directors where id = 501")).toEqual({ read: true });
  await replaceFilmography(501, [3]);
  expect(await ids("select film_id from directed where director_id = 501 order by film_id")).toEqual([1, 3]);
  await replaceFilmography(501, []);
  expect(await ids("select film_id from directed where director_id = 501 order by film_id")).toEqual([1]);
});

test("marking a film as looked up sets its time and changes nothing else", async () => {
  await saveBriefs([film(1)]);
  await markDetailed(1);
  expect(await one("select detailed_at is not null as done, title, imdb_id from films where id = 1")).toEqual({ done: true, title: "Film 1", imdb_id: null });
});
