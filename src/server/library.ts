import { rank } from "@/taste/ranking";
import type { Duel, FilmTile, Ranked, SortState, Tap } from "@/taste/types";
import { getPool, inTransaction } from "./db";
import { saveDetails, updateRatings } from "./films";
import { ImdbDown } from "./imdb";
import { filmDetails } from "./tmdb";

export type Place = {
  state: "unsorted" | "sorted" | "unranked" | "watchlist" | "hidden" | "none";
  tap: Tap | null;
  skipped: boolean;
};

/** Where a film is for this person. "none" when there is no row. */
export async function place(email: string, filmId: number): Promise<Place> {
  const { rows } = await getPool().query<Place>(
    "select state, tap, skipped from library where owner_email = $1 and film_id = $2",
    [email, filmId],
  );
  return rows[0] ?? { state: "none", tap: null, skipped: false };
}

/**
 * Moves a film. Saying it was not seen (`none`) also deletes this person's duels with it.
 * A film that comes onto the watchlist is dated now, except with `undo`, which puts it back with the date it had.
 */
export async function setPlace(email: string, filmId: number, next: Place, options: { undo?: boolean } = {}): Promise<void> {
  await inTransaction(async (client) => {
    await client.query(
      `insert into library (owner_email, film_id, state, tap, skipped) values ($1, $2, $3, $4, $5)
       on conflict (owner_email, film_id) do update set state = excluded.state, tap = excluded.tap, skipped = excluded.skipped,
         added_at = case when excluded.state = 'watchlist' and library.state <> 'watchlist' and not $6 then now() else library.added_at end`,
      [email, filmId, next.state, next.tap, next.skipped, options.undo === true],
    );
    if (next.state === "none") {
      await client.query("delete from duels where owner_email = $1 and (film_a = $2 or film_b = $2)", [email, filmId]);
    }
  });
}

/**
 * Puts a film on the watchlist or among the seen films, for a film found by search or saved from elsewhere. A film that is
 * already seen is never changed, and one already on the watchlist stays there when asked to go there. The check and the change are
 * one statement, so two requests at the same moment cannot reset a seen film. Throws TmdbDown or TmdbNotFound (nothing is added)
 * when the film's details are missing and TMDB cannot give them.
 */
export async function addFilm(email: string, filmId: number, next: Place): Promise<"added" | "already"> {
  const pool = getPool();
  // Asked first so a film that cannot change does not cost a request to TMDB.
  const now = await place(email, filmId);
  if (now.state === "sorted" || now.state === "unranked" || now.state === "unsorted") return "already";
  if (now.state === "watchlist" && next.state === "watchlist") return "already";

  const stored = await pool.query("select detailed_at is not null as detailed from films where id = $1", [filmId]);
  if (!stored.rows[0]?.detailed) await saveDetails(await filmDetails(filmId));

  const { rowCount } = await pool.query(
    `insert into library (owner_email, film_id, state, tap, skipped) values ($1, $2, $3, $4, $5)
     on conflict (owner_email, film_id) do update set state = excluded.state, tap = excluded.tap, skipped = excluded.skipped,
       added_at = case when excluded.state = 'watchlist' then now() else library.added_at end
     where library.state in ('hidden', 'none') or (library.state = 'watchlist' and excluded.state <> 'watchlist')`,
    [email, filmId, next.state, next.tap, next.skipped],
  );
  if (rowCount === 0) return "already";

  const unrated = await pool.query("select 1 from films where id = $1 and imdb_id is not null and rating_checked_at is null", [filmId]);
  if (unrated.rowCount === 1) {
    // The film is added either way. Without the rating it only shows no IMDb number until the next download.
    await updateRatings("new").catch((error) => {
      if (!(error instanceof ImdbDown)) throw error;
    });
  }
  return "added";
}

/** Every sorted film with its tap, best first, after this person's duels in the order they happened. */
export async function loadRanked(email: string): Promise<Ranked[]> {
  const pool = getPool();
  const films = await pool.query<{ id: number; tap: Tap }>(
    "select film_id as id, tap from library where owner_email = $1 and state = 'sorted' and tap is not null",
    [email],
  );
  const duels = await pool.query<Duel>("select film_a as a, film_b as b, winner from duels where owner_email = $1 order by seq", [email]);
  return rank(films.rows, duels.rows);
}

/** The quick sort: unsorted films that were not skipped, best known first (no votes last, then lowest id), and the counts. */
export async function loadSort(email: string): Promise<SortState> {
  const pool = getPool();
  const queue = await pool.query<FilmTile>(
    `select f.id, f.title, extract(year from f.release_date)::int as year, f.poster_path as "posterPath"
     from library l join films f on f.id = l.film_id
     where l.owner_email = $1 and l.state = 'unsorted' and not l.skipped
     order by f.imdb_votes desc nulls last, f.id`,
    [email],
  );
  const counts = await pool.query<{ sorted: number; loved: number; unsorted: number }>(
    `select count(*) filter (where state = 'sorted') as sorted,
            count(*) filter (where state = 'sorted' and tap = 'loved') as loved,
            count(*) filter (where state = 'unsorted') as unsorted
     from library where owner_email = $1`,
    [email],
  );
  const settings = await pool.query<{ dueling: boolean }>("select dueling from settings where owner_email = $1", [email]);
  const { sorted, loved, unsorted } = counts.rows[0];
  return { queue: queue.rows, sorted, loved, total: sorted + unsorted, dueling: settings.rows[0]?.dueling ?? false };
}

/** Saves whether the owner has moved on to dueling. A first save leaves the minimum rating at its usual 7, a later one never changes it. */
export async function setDueling(email: string, dueling: boolean): Promise<void> {
  await getPool().query(
    `insert into settings (owner_email, dueling) values ($1, $2)
     on conflict (owner_email) do update set dueling = excluded.dueling`,
    [email, dueling],
  );
}
