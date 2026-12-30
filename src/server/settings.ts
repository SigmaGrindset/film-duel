import { DEFAULT_MIN_RATING } from "@/taste/suggest";
import type { FilmTile, Tap } from "@/taste/types";
import { getPool } from "./db";

export type Settings = { minRating: number | null; hidden: FilmTile[]; unranked: (FilmTile & { tap: Tap })[] };

/** The minimum IMDb rating for suggestions. No row means the usual 7, a stored null means off (null). The one place that reads it. */
export async function loadMinRating(email: string): Promise<number | null> {
  const { rows } = await getPool().query<{ min_rating: number | null }>("select min_rating from settings where owner_email = $1", [email]);
  return rows[0] ? rows[0].min_rating : DEFAULT_MIN_RATING;
}

/** Saves the minimum rating (null: off). Whether the owner is dueling is left as it is, and a first save leaves it off. */
export async function setMinRating(email: string, minRating: number | null): Promise<void> {
  await getPool().query(
    `insert into settings (owner_email, min_rating) values ($1, $2)
     on conflict (owner_email) do update set min_rating = excluded.min_rating`,
    [email, minRating],
  );
}

/** The minimum rating, and the films that were hidden or taken out of the ranking, each by title without regard to case, then id. */
export async function loadSettings(email: string): Promise<Settings> {
  const films = await getPool().query<FilmTile & { state: "hidden" | "unranked"; tap: Tap | null }>(
    `select f.id, f.title, extract(year from f.release_date)::int as year, f.poster_path as "posterPath", l.state, l.tap
     from library l join films f on f.id = l.film_id
     where l.owner_email = $1 and l.state in ('hidden', 'unranked')
     order by lower(f.title), f.id`,
    [email],
  );
  const tile = ({ id, title, year, posterPath }: FilmTile): FilmTile => ({ id, title, year, posterPath });
  return {
    minRating: await loadMinRating(email),
    hidden: films.rows.filter((f) => f.state === "hidden").map(tile),
    unranked: films.rows.filter((f) => f.state === "unranked").map((f) => ({ ...tile(f), tap: f.tap! })),
  };
}
