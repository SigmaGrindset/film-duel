import { getPool, inTransaction } from "./db";
import { ImdbDown, readRatings } from "./imdb";
import type { FilmBrief, FilmDetails } from "./tmdb";

/**
 * Stores films seen in lists. A film that already has details is left alone, so a list never
 * overwrites what the full lookup found. Films without details get the newer title, date, overview, poster and TMDB numbers.
 * Rows go in id order, so saves running at the same time lock the same films in the same order.
 */
export async function saveBriefs(films: FilmBrief[]): Promise<void> {
  const unique = [...new Map(films.map((f) => [f.id, f])).values()].sort((a, b) => a.id - b.id);
  if (unique.length === 0) return;
  await getPool().query(
    `insert into films (id, title, release_date, original_language, adult, overview, poster_path, tmdb_rating, tmdb_votes)
     select * from unnest($1::int[], $2::text[], $3::date[], $4::text[], $5::boolean[], $6::text[], $7::text[], $8::numeric[], $9::int[])
     on conflict (id) do update set title = excluded.title, release_date = excluded.release_date, overview = excluded.overview,
       poster_path = excluded.poster_path, tmdb_rating = excluded.tmdb_rating, tmdb_votes = excluded.tmdb_votes, updated_at = now()
     where films.detailed_at is null`,
    [
      unique.map((f) => f.id), unique.map((f) => f.title), unique.map((f) => f.releaseDate), unique.map((f) => f.originalLanguage),
      unique.map((f) => f.adult), unique.map((f) => f.overview), unique.map((f) => f.posterPath),
      unique.map((f) => f.tmdbRating), unique.map((f) => f.tmdbVotes),
    ],
  );
}

/** Stores everything about a film and its directors. The directors' own `films_at` stays as it was. */
export async function saveDetails(film: FilmDetails): Promise<void> {
  await inTransaction(async (client) => {
    await client.query(
      `insert into films (id, imdb_id, title, release_date, runtime, genres, original_language, adult, overview, poster_path,
         tmdb_rating, tmdb_votes, detailed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
       on conflict (id) do update set imdb_id = excluded.imdb_id, title = excluded.title, release_date = excluded.release_date,
         runtime = excluded.runtime, genres = excluded.genres, original_language = excluded.original_language, adult = excluded.adult,
         overview = excluded.overview, poster_path = excluded.poster_path, tmdb_rating = excluded.tmdb_rating,
         tmdb_votes = excluded.tmdb_votes, detailed_at = now(), updated_at = now()`,
      [film.id, film.imdbId, film.title, film.releaseDate, film.runtime, film.genres, film.originalLanguage, film.adult,
        film.overview, film.posterPath, film.tmdbRating, film.tmdbVotes],
    );
    await client.query("delete from directed where film_id = $1", [film.id]);
    if (film.directors.length > 0) {
      // In id order, like saveBriefs, so two saves with the same directors cannot block each other.
      const directors = [...new Map(film.directors.map((d) => [d.id, d])).values()].sort((a, b) => a.id - b.id);
      await client.query(
        `insert into directors (id, name) select * from unnest($1::int[], $2::text[])
         on conflict (id) do update set name = excluded.name`,
        [directors.map((d) => d.id), directors.map((d) => d.name)],
      );
      await client.query("insert into directed (director_id, film_id) select unnest($1::int[]), $2 on conflict do nothing", [directors.map((d) => d.id), film.id]);
    }
  });
}

/** TMDB does not know this film: count its details as looked up, so it is not asked for again. Nothing else changes. */
export async function markDetailed(filmId: number): Promise<void> {
  await getPool().query("update films set detailed_at = now(), updated_at = now() where id = $1", [filmId]);
}

/** Replaces what TMDB recommends for a film and says when it was read. The recommended films must be saved first. */
export async function replaceRecommendations(filmId: number, recommended: number[]): Promise<void> {
  const ids = [...new Set(recommended)].sort((a, b) => a - b);
  await inTransaction(async (client) => {
    await client.query("delete from recommendations where from_film = $1", [filmId]);
    // Two visits at the same moment may store the same list.
    await client.query("insert into recommendations (from_film, to_film) select $1, unnest($2::int[]) on conflict do nothing", [filmId, ids]);
    await client.query("update films set recommended_at = now() where id = $1", [filmId]);
  });
}

/**
 * Replaces the films a director made and says when they were read. The films must be saved first.
 * A film with details keeps its link: its own list of directors may name this one even when the filmography does not.
 */
export async function replaceFilmography(directorId: number, filmIds: number[]): Promise<void> {
  const ids = [...new Set(filmIds)].sort((a, b) => a - b);
  await inTransaction(async (client) => {
    await client.query(
      "delete from directed where director_id = $1 and film_id in (select id from films where detailed_at is null)",
      [directorId],
    );
    await client.query(
      "insert into directed (director_id, film_id) select $1, unnest($2::int[]) on conflict do nothing",
      [directorId, ids],
    );
    await client.query("update directors set films_at = now() where id = $1", [directorId]);
  });
}

/**
 * Reads IMDb's ratings file and updates the films that have an IMDb ID: "new" only those never looked up, "all" every one.
 * A film missing from the file keeps its old rating. If the download fails nothing changes and this throws ImdbDown.
 */
export async function updateRatings(which: "new" | "all"): Promise<void> {
  const { rows } = await getPool().query<{ imdb_id: string }>(
    `select imdb_id from films where imdb_id is not null ${which === "new" ? "and rating_checked_at is null" : ""}`,
  );
  if (rows.length === 0) return;
  const ratings = await readRatings(new Set(rows.map((r) => r.imdb_id))).catch((error) => {
    throw new ImdbDown("IMDb's ratings could not be read", { cause: error });
  });
  const found = [...ratings];
  await getPool().query(
    `update films f set imdb_rating = coalesce(v.rating, f.imdb_rating), imdb_votes = coalesce(v.votes, f.imdb_votes),
       rating_checked_at = now(), updated_at = now()
     from unnest($1::text[]) as looked(imdb_id)
     left join unnest($2::text[], $3::numeric[], $4::int[]) as v(imdb_id, rating, votes) on v.imdb_id = looked.imdb_id
     where f.imdb_id = looked.imdb_id`,
    [rows.map((r) => r.imdb_id), found.map(([id]) => id), found.map(([, r]) => r.rating), found.map(([, r]) => r.votes)],
  );
}
