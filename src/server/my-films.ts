import { profile, type Facts } from "@/taste/profile";
import type { FilmTile, Tap } from "@/taste/types";
import { getPool } from "./db";
import { loadRanked } from "./library";

export type MyFilms = {
  ranking: (FilmTile & { tap: Tap; imdbId: string | null; imdbRating: number | null })[];
  /** Without the rating: these are not judged yet. */
  unsorted: (FilmTile & { skipped: boolean; imdbId: string | null })[];
  taste: string[];
};

/** Everything My films shows: the ranking, the sentences about the taste, and the films not sorted yet. The ranking is loaded once. */
export async function loadMyFilms(email: string): Promise<MyFilms> {
  const pool = getPool();
  const ranked = await loadRanked(email);
  const ids = ranked.map((f) => f.id);

  const films = await pool.query<FilmTile & { imdbId: string | null; imdbRating: number | null; genres: string[] }>(
    `select id, title, extract(year from release_date)::int as year, poster_path as "posterPath", imdb_id as "imdbId", imdb_rating as "imdbRating", genres
     from films where id = any($1)`,
    [ids],
  );
  const credits = await pool.query<{ film_id: number; name: string }>(
    "select d.film_id, r.name from directed d join directors r on r.id = d.director_id where d.film_id = any($1)",
    [ids],
  );
  const byId = new Map(films.rows.map((f) => [f.id, f]));
  const facts = new Map<number, Facts>(films.rows.map((f) => [f.id, { genres: f.genres, year: f.year, directors: [] }]));
  for (const c of credits.rows) facts.get(c.film_id)!.directors.push(c.name);

  const unsorted = await pool.query<FilmTile & { skipped: boolean; imdbId: string | null }>(
    `select f.id, f.title, extract(year from f.release_date)::int as year, f.poster_path as "posterPath", f.imdb_id as "imdbId", l.skipped
     from library l join films f on f.id = l.film_id
     where l.owner_email = $1 and l.state = 'unsorted'
     order by l.skipped desc, f.imdb_votes desc nulls last, f.id`,
    [email],
  );

  return {
    ranking: ranked.map((r) => {
      const f = byId.get(r.id)!;
      return { id: f.id, title: f.title, year: f.year, posterPath: f.posterPath, tap: r.tap, imdbId: f.imdbId, imdbRating: f.imdbRating };
    }),
    unsorted: unsorted.rows,
    taste: profile(ranked, facts),
  };
}
